import { z } from 'zod';

import { OrderId as OrderIdSchema, ReturnUrl, type SavedCardPayment } from '@comandes/contract';
import type { CustomerId } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import { newRedsysOrder } from '../../integrations/redsys/refs.ts';
import { defineCommand, defineQuery, type PrepareContext, type QueryContext } from '../../room/framework.ts';
import { customerByTokenHash, requireCustomer } from '../../room/handlers/customers.ts';
import { lifecycleHooks } from '../../room/handlers/event.ts';
import { findOrder } from '../orders/store.ts';
import {
  ChargeInput,
  type Charged,
  chargeOnce,
  onRedsysPage,
  prepareStart,
  recordStart,
  settleCharge,
} from './charge.ts';
import { redsysGateway } from './gateway.ts';
import { forgetCard, type SavedCardDoc, savedCardOf, storedCard } from './kept-cards.ts';
import { customersOrder, onlineAmount } from './online.ts';
import { orderPageUrl } from './page.ts';
import { requireRedsys } from './redsys.ts';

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

/** The customer's card, or the problem that says there's none to pay with. */
function requireCard(ctx: PrepareContext, customerId: CustomerId): SavedCardDoc {
  if (ctx.config.redsys?.savedCards !== true) throw new ApiProblem('featureDisabled', { feature: 'savedCards' });
  const card = savedCardOf(ctx.room.sql, customerId, Date.parse(ctx.now));
  if (card === undefined) throw new ApiProblem('notFound', {}, 'No card kept.');
  return card;
}

/**
 * `POST /events/{eventId}/orders/{orderId}/saved-card-payment`, by the order's own customer, in two commands
 * (`charge.ts`): this one records the payment, and `payments.chargeSavedCard` asks Redsys.
 */
export const startSavedCard = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: ReturnUrl.exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  async prepare(ctx, input) {
    const customer = customerOf({ caller: ctx.caller, sql: ctx.room.sql });
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const amountCents = onlineAmount(ctx.room, doc, 'payment.savedCard');
    const gateway = await requireRedsys(ctx);
    requireCard(ctx, customer.id);
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return prepareStart(ctx, gateway, doc, { amountCents, returnUrl });
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return recordStart(ctx, doc, { action: 'payment.savedCard', viaPayLink: false, typedCard: false });
  },
});

type PayView = z.output<typeof SavedCardPayment>;

export const chargeSavedCard = defineCommand({
  input: ChargeInput,
  access: { callers: ['customer'] },
  idempotent: true,
  async prepare(ctx, input) {
    const customer = customerOf({ caller: ctx.caller, sql: ctx.room.sql });
    const card = requireCard(ctx, customer.id);
    let forget = false;
    const charged = await chargeOnce(ctx, input, async (charge): Promise<Charged> => {
      const start = await charge.gateway.cardPayment({
        ...charge.base,
        reference: card.reference,
        cofTxnid: card.cofTxnid,
        notificationUrl: `${ctx.config.publicOrigin}/v1/redsys/return/${charge.found.ref}/ko`,
      });
      switch (start.kind) {
        case 'paid':
          return start;
        case 'confirm':
          // The bank's check, on Redsys's page with the reference: a new try, since the REST one used its number.
          console.info('A kept card needs the bank’s check: Redsys’s page', { why: start.why });
          return onRedsysPage(ctx, charge, { kind: 'use', savedAt: card.savedAt });
        case 'refused':
          console.warn('Redsys refused a kept card', { code: start.code, forget: start.forget });
          forget = start.forget;
          return start;
      }
    });
    return { charged, forget, savedAt: card.savedAt };
  },
  run(ctx, input): PayView {
    const customer = requireCustomer(ctx);
    const { charged, forget, savedAt } = ctx.prepared;
    if (forget) forgetCard(ctx, customer.id, savedAt);
    const view = settleCharge(ctx, input, charged);
    return view.outcome === 'refused' ? { outcome: 'refused', forgotten: forget } : view;
  },
});
