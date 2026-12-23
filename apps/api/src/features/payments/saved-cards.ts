import { z } from 'zod';

import { BrowserInfo, OrderId as OrderIdSchema, ReturnUrl, type SavedCardPayment } from '@comandes/contract';
import type { Cents, CustomerId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import type { CardStart } from '../../integrations/redsys/cards.ts';
import { RedsysApiError } from '../../integrations/redsys/client.ts';
import { markOpened, newRedsysOrder } from '../../integrations/redsys/refs.ts';
import {
  type CommandContext,
  defineCommand,
  defineQuery,
  type PrepareContext,
  type QueryContext,
} from '../../room/framework.ts';
import { customerByTokenHash, requireCustomer } from '../../room/handlers/customers.ts';
import { lifecycleHooks } from '../../room/handlers/event.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc } from '../orders/store.ts';
import { redsysGateway } from './gateway.ts';
import { forgetCard, type SavedCardDoc, savedCardOf, storedCard } from './kept-cards.ts';
import { customersOrder, onlineAmount, supersedePending } from './online.ts';
import { applyOutcome, attemptDescription, attemptExpiry, attemptPayment, orderPageUrl, redirectView } from './page.ts';
import { REDSYS, type RedsysAttempt, requireRedsys, startRedsysAttempt } from './redsys.ts';

/**
 * Kept cards (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards): a customer who pays by card on Redsys's
 * page may ask to keep it (`saveCard`). Redsys's notification of that payment brings a reference and what it says of
 * the card, kept here for the customer (`saved_cards`), and their later payments at the event are one tap:
 * `POST …/saved-card-payment` pays over REST with the reference (`integrations/redsys/cards.ts`). When the customer's
 * bank wants its check, they go to Redsys's page with the reference, which shows no card form.
 *
 * Kept per customer, so per phone and event, and forgotten when the event closes (or when the customer says so, or the
 * card expires, or the bank no longer knows it). The reference is kept as it is: only our terminal's key can use it.
 * No card number ever reaches comandes.
 */

const NOTIFICATIONS_PATH = '/v1/redsys/notifications';

/** The card as the customer sees it: never the reference. */
function cardView(card: SavedCardDoc | undefined) {
  if (card === undefined) return { card: null };
  return {
    card: {
      ...(card.brand === undefined ? {} : { brand: card.brand }),
      ...(card.last4 === undefined ? {} : { last4: card.last4 }),
      expiry: card.expiry,
    },
  };
}

// Closing the event forgets them all. Their references at Redsys lapse with the cards: our key alone can use them.
lifecycleHooks.beforeClose.push((ctx) => {
  ctx.sql.exec('DELETE FROM saved_cards');
});

function customerOf(ctx: Pick<QueryContext, 'caller' | 'sql'>) {
  if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
  const customer = customerByTokenHash(ctx.sql, ctx.caller.tokenHash);
  if (customer === undefined) throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
  return customer;
}

/** `GET /events/{eventId}/customers/me/saved-card`. */
export const getSavedCard = defineQuery({
  input: z.object({}),
  access: { callers: ['customer'] },
  run(ctx) {
    return cardView(savedCardOf(ctx.sql, customerOf(ctx).id, Date.parse(ctx.now)));
  },
});

/**
 * `DELETE /events/{eventId}/customers/me/saved-card`: forgotten here, and dropped at Redsys when it answers (best
 * effort: a reference Redsys still holds can't be used without our key).
 */
export const forgetSavedCard = defineCommand({
  input: z.object({}),
  access: { callers: ['customer'] },
  async prepare(ctx) {
    const customer = customerOf({ caller: ctx.caller, sql: ctx.room.sql });
    const card = storedCard(ctx.room.sql, customer.id);
    if (card === undefined) return { savedAt: undefined };
    try {
      await redsysGateway(ctx.env, ctx.config)?.dropCard(newRedsysOrder(), card.reference);
    } catch (error) {
      console.warn('Redsys didn’t drop a kept card’s reference; forgotten here anyway', { error });
    }
    return { savedAt: card.savedAt };
  },
  run(ctx) {
    const customer = requireCustomer(ctx);
    forgetCard(ctx, customer.id, ctx.prepared.savedAt);
    return undefined;
  },
});

// Paying with it -----------------------------------------------------------------------------------------------------

type PayView = z.output<typeof SavedCardPayment>;

interface PayPrepared {
  readonly amountCents: Cents;
  readonly result:
    | { readonly kind: 'paid'; readonly attempt: RedsysAttempt; readonly authCode?: string }
    | { readonly kind: 'pending'; readonly attempt: RedsysAttempt }
    | { readonly kind: 'confirm'; readonly attempt: RedsysAttempt }
    | { readonly kind: 'refused'; readonly forget: boolean; readonly savedAt: string };
}

/** Orders with a payment by kept card on its way, per room: a second tap meanwhile is refused, never charged. */
const inFlight = new WeakMap<RoomState, Set<string>>();

function flying(room: RoomState): Set<string> {
  let set = inFlight.get(room);
  if (set === undefined) {
    set = new Set();
    inFlight.set(room, set);
  }
  return set;
}

const Browser = BrowserInfo.extend({
  /** The request's own, added by the Worker. */
  acceptHeader: z.string().max(2048),
  userAgent: z.string().max(2048),
});

async function preparePay(
  ctx: PrepareContext,
  doc: OrderDoc,
  customerId: CustomerId,
  input: { readonly browser: z.output<typeof Browser>; readonly returnUrl: string },
): Promise<PayPrepared> {
  const amountCents = onlineAmount(ctx.room, doc, 'payment.savedCard');
  const gateway = await requireRedsys(ctx);
  if (ctx.config.redsys?.savedCards !== true) throw new ApiProblem('featureDisabled', { feature: 'savedCards' });
  const nowMs = Date.parse(ctx.now);
  const card = savedCardOf(ctx.room.sql, customerId, nowMs);
  if (card === undefined) throw new ApiProblem('notFound', {}, 'No card kept.');
  const base = {
    orderId: doc.id,
    amountCents,
    returnUrl: input.returnUrl,
    description: attemptDescription(ctx.room, doc.number),
    expiresAt: attemptExpiry(doc, nowMs),
  };
  const busy = flying(ctx.room);
  if (busy.has(doc.id)) throw new ApiProblem('conflict', {}, 'This order is being paid with the kept card already.');
  busy.add(doc.id);
  try {
    // The REST try: its row lets the notification and the query find it. comandes' page never posts it.
    const rest = await startRedsysAttempt(ctx, gateway, { ...base, paymentId: newId('payment') });
    await markOpened(ctx.env.DB, rest.ref, ctx.now);
    const { acceptHeader, userAgent, javaEnabled, ...screen } = input.browser;
    let start: CardStart | 'unclear';
    try {
      start = await gateway.cardPayment({
        order: rest.order,
        amountCents,
        reference: card.reference,
        cofTxnid: card.cofTxnid,
        description: base.description,
        merchantData: rest.paymentId,
        merchantUrl: `${ctx.config.publicOrigin}${NOTIFICATIONS_PATH}`,
        notificationUrl: `${ctx.config.publicOrigin}/v1/redsys/return/${rest.ref}/ko`,
        browser: { ...screen, acceptHeader, userAgent, javaEnabled: javaEnabled ?? false },
      });
    } catch (error) {
      // Only Redsys's own clear refusal means nothing was paid. Any other error is recorded as a try that waits for
      // Redsys's word (its notification, or the room's polling): thrown, the app's own retry would charge again.
      if (error instanceof RedsysApiError && !error.unclear) throw error;
      console.warn('A kept card’s payment may have gone through: waiting for Redsys’s word', { error });
      start = 'unclear';
    }
    if (start === 'unclear') return { amountCents, result: { kind: 'pending', attempt: rest } };
    switch (start.kind) {
      case 'paid':
        return {
          amountCents,
          result: {
            kind: 'paid',
            attempt: rest,
            ...(start.authCode === undefined ? {} : { authCode: start.authCode }),
          },
        };
      case 'confirm': {
        // The bank's check, on Redsys's page with the reference: a new try, since the REST one used its number.
        const page = await startRedsysAttempt(ctx, gateway, {
          ...base,
          paymentId: newId('payment'),
          card: { kind: 'use', savedAt: card.savedAt },
        });
        console.info('A kept card needs the bank’s check: Redsys’s page', { why: start.why });
        return { amountCents, result: { kind: 'confirm', attempt: page } };
      }
      case 'refused':
        console.warn('Redsys refused a kept card', { code: start.code, forget: start.forget });
        return { amountCents, result: { kind: 'refused', forget: start.forget, savedAt: card.savedAt } };
    }
  } finally {
    busy.delete(doc.id);
  }
}

function runPay(ctx: CommandContext<PayPrepared>, doc: OrderDoc, customerId: CustomerId): PayView {
  const { result, amountCents } = ctx.prepared;
  if (result.kind === 'refused') {
    if (result.forget) forgetCard(ctx, customerId, result.savedAt);
    return { outcome: 'refused', forgotten: result.forget };
  }
  // Money taken, or maybe taken, is recorded whatever happened to the order meanwhile: the order's rules settle it
  // (beyond what it owes goes back as `overpaid`). The bank's page is the customer's next step, so only while the
  // order still owes the same.
  if (result.kind === 'confirm' && onlineAmount(ctx.room, doc, 'payment.savedCard') !== amountCents) {
    throw new ApiProblem('conflict', {}, 'What the order owes changed meanwhile. Try again.');
  }
  const { payments, superseded } = supersedePending(doc);
  const payment = attemptPayment(ctx, doc, result.attempt, false);
  const after = { ...doc, payments: [...payments, payment] };
  commitOrder(ctx, {
    before: doc,
    after,
    types: superseded ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: 'payment.savedCard',
  });
  switch (result.kind) {
    case 'confirm':
      return { outcome: 'confirm', redirect: redirectView(payment) };
    case 'pending':
      return { outcome: 'pending', paymentId: payment.id, amountCents: payment.amountCents, currency: 'eur' };
    case 'paid': {
      const outcome = {
        response: 'OK' as const,
        amountCents: payment.amountCents,
        currency: 'EUR',
        ...(result.authCode === undefined ? {} : { authCode: result.authCode }),
      };
      applyOutcome(ctx, REDSYS, after, payment, outcome, { payMethod: '3' }, 'return');
      return { outcome: 'paid', paymentId: payment.id, amountCents: payment.amountCents, currency: 'eur' };
    }
  }
}

/** `POST /events/{eventId}/orders/{orderId}/saved-card-payment`, by the order's own customer. */
export const paySavedCard = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    browser: Browser,
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: ReturnUrl.exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    const customer = customerOf({ caller: ctx.caller, sql: ctx.room.sql });
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return preparePay(ctx, doc, customer.id, { browser: input.browser, returnUrl });
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return runPay(ctx, doc, customer.id);
  },
});
