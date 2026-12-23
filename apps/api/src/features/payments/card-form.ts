import { z } from 'zod';

import {
  BrowserInfo,
  type CardForm,
  type CardFormPayment,
  OrderId as OrderIdSchema,
  PaymentId,
  ReturnUrl,
} from '@comandes/contract';
import type { Cents, EventId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { seal, unseal } from '../../auth/sealed.ts';
import type { Config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import type { FormStart } from '../../integrations/redsys/cards.ts';
import { RedsysApiError } from '../../integrations/redsys/client.ts';
import { keptCardOf, RedsysResult } from '../../integrations/redsys/notification.ts';
import {
  findByRedsysOrder,
  forgetExpiredChecks,
  keepCheck,
  markOpened,
  newRedsysOrder,
  REDSYS_ORDER_PATTERN,
} from '../../integrations/redsys/refs.ts';
import { type CommandContext, defineCommand, type PrepareContext } from '../../room/framework.ts';
import { requireCustomer } from '../../room/handlers/customers.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { decisionMoney, findOrder, type OrderDoc, type PaymentDoc, putOrder } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { KeptCard } from './kept-cards.ts';
import { customersOrder, extendPayLink, onlineAmount, payLinkOrder, supersedePending } from './online.ts';
import {
  applyOutcome,
  attemptDescription,
  attemptExpiry,
  attemptPayment,
  orderPageUrl,
  redirectView,
  withPayment,
} from './page.ts';
import { keepPaidCard, REDSYS, type RedsysAttempt, requireRedsys, startRedsysAttempt } from './redsys.ts';

/**
 * A card typed on our own page (Redsys's inSite, ADR 0021): the page shows Redsys's frame, which hands it an operation id
 * for the card, and comandes pays with that over REST (`integrations/redsys/cards.ts` › `payWithForm`).
 *
 * The frame needs Redsys's order number before there's an order to pay (it shows in the cart), so `newCardForm` hands one
 * out, sealed with its event: only our own numbers come back, each good for one payment (`redsys_refs.redsys_order` is
 * UNIQUE).
 *
 * Paying is two commands, so a charge is never lost: `payments.startCardForm` first records the payment as pending, with
 * its try in D1, and only then `payments.chargeCardForm` asks Redsys. If the room or the phone goes in between, Redsys's
 * notification or the alarm's polling finds the payment and settles it. The charge itself runs once per try
 * (`markOpened`), whatever is retried.
 *
 * The customer's bank may want its check. Redsys's page would ask for the card again, so comandes runs it: its page
 * (`/v1/redsys/pay/{ref}`) posts the customer to their bank, the bank posts its answer to `/v1/redsys/check/{ref}`
 * (`integrations/redsys/check.ts`), and that ends the payment.
 */

const NOTIFICATIONS_PATH = '/v1/redsys/notifications';

/**
 * How long a charge on its way keeps another from starting on the order: Redsys's two calls at their longest (15 s and
 * 45 s), and some slack. After that it counts as lost, and polling says what became of it.
 */
export const CHARGING_MS = 75_000;

/**
 * After this many refused tries on an order, only Redsys's page takes a card for it. A form that answers yes or no at once
 * is what someone with a list of stolen numbers looks for, and few people miss five times.
 */
export const MAX_REFUSED_TRIES = 5;

const formPurpose = (eventId: EventId): string => `card-form:${eventId}`;

/** `POST /events/{eventId}/card-form`. Nothing is stored: the number is only taken when it pays. */
export async function newCardForm(config: Config, eventId: EventId): Promise<z.output<typeof CardForm>> {
  const { redsys } = config;
  if (redsys?.cardForm !== true) throw new ApiProblem('featureDisabled', { feature: 'cardForm' });
  const order = newRedsysOrder();
  return {
    frameUrl: redsys.hosts.cardForm,
    merchantCode: redsys.merchantCode,
    // As it's sent everywhere else, without leading zeros: the frame takes `1` for terminal 001.
    terminal: String(Number(redsys.terminal)),
    order,
    form: await seal(config.sessionPepper, formPurpose(eventId), order),
  };
}

async function orderOfForm(config: Config, eventId: EventId, form: string): Promise<string> {
  const order = await unseal(config.sessionPepper, formPurpose(eventId), form);
  if (order === undefined || !REDSYS_ORDER_PATTERN.test(order)) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['body', 'form'], message: 'Not a card form of this event' }],
    });
  }
  return order;
}

/** The card payment on its way to Redsys right now, if there's one. */
function charging(doc: OrderDoc, nowMs: number): PaymentDoc | undefined {
  return doc.payments.find(
    (payment) =>
      payment.status === 'pending' && payment.charging === true && nowMs - ms(payment.createdAt) < CHARGING_MS,
  );
}

function refuseWhileCharging(doc: OrderDoc, nowMs: number): void {
  if (charging(doc, nowMs) !== undefined) {
    throw new ApiProblem('conflict', {}, 'This order is being paid with a card already.');
  }
}

// Starting: the payment, before any money ---------------------------------------------------------------------------

interface StartInput {
  readonly form: string;
  readonly returnUrl: string;
  readonly saveCard: boolean;
}

async function prepareStart(ctx: PrepareContext, doc: OrderDoc, input: StartInput): Promise<RedsysAttempt> {
  const amountCents = onlineAmount(ctx.room, doc, 'payment.cardForm');
  const gateway = await requireRedsys(ctx);
  if (ctx.config.redsys?.cardForm !== true) throw new ApiProblem('featureDisabled', { feature: 'cardForm' });
  const refused = doc.payments.filter((payment) => payment.provider === REDSYS.provider && payment.status === 'failed');
  if (refused.length >= MAX_REFUSED_TRIES) throw new ApiProblem('featureDisabled', { feature: 'cardForm' });
  const nowMs = Date.parse(ctx.now);
  refuseWhileCharging(doc, nowMs);
  const redsysOrder = await orderOfForm(ctx.config, ctx.room.eventId, input.form);
  await forgetExpiredChecks(ctx.env.DB, ctx.now).catch((error: unknown) => {
    console.warn('Couldn’t clear the checks of expired card payments', { error });
  });
  return startRedsysAttempt(ctx, gateway, {
    orderId: doc.id,
    paymentId: newId('payment'),
    amountCents,
    returnUrl: input.returnUrl,
    description: attemptDescription(ctx.room, doc.number),
    expiresAt: attemptExpiry(doc, nowMs),
    redsysOrder,
    ...(input.saveCard && ctx.config.redsys.savedCards ? { card: { kind: 'save' } } : {}),
  });
}

/** Records the payment, pending and charging. What it charges is what the order owes now. */
function runStart(ctx: CommandContext<RedsysAttempt>, doc: OrderDoc, viaPayLink: boolean) {
  const attempt = ctx.prepared;
  if (onlineAmount(ctx.room, doc, 'payment.cardForm') !== attempt.amountCents) {
    throw new ApiProblem('conflict', {}, 'What the order owes changed meanwhile. Try again.');
  }
  refuseWhileCharging(doc, ctx.nowMs);
  const { payments, superseded } = supersedePending(doc);
  const payment: PaymentDoc = { ...attemptPayment(ctx, doc, attempt, viaPayLink), charging: true };
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, payments: [...payments, payment] },
    types: superseded ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: 'payment.cardForm',
  });
  return { orderId: doc.id, paymentId: payment.id };
}

export const startCardForm = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    form: z.string(),
    saveCard: z.boolean(),
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: ReturnUrl.exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return prepareStart(ctx, doc, { form: input.form, saveCard: input.saveCard, returnUrl });
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return runStart(ctx, doc, false);
  },
});

/** The same for a member's pay QR: back to the pay page, and the card is never kept. */
export const payLinkStartCardForm = defineCommand({
  input: z.object({
    form: z.string(),
    /** The pay page of this pay token, made by the Worker (it alone has the token). */
    returnUrl: z.url({ protocol: /^https?$/u }).max(2000),
  }),
  access: { callers: ['pay'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now));
    return prepareStart(ctx, doc, { ...input, saveCard: false });
  },
  run(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, ctx.nowMs);
    const started = runStart(ctx, doc, true);
    // The customer may come back from their bank's screen after the token's time.
    extendPayLink(ctx, ctx.caller.tokenHash, attemptExpiry(doc, ctx.nowMs));
    return started;
  },
});

// Charging ----------------------------------------------------------------------------------------------------------

interface Charged {
  readonly amountCents: Cents;
  /** The customer asked to keep the card. */
  readonly saveCard?: boolean;
  readonly result:
    | FormStart
    /** Redsys may have done it (its answer was lost), or this try was charged before: its word will come. */
    | { readonly kind: 'unclear' };
  /** Redsys's own page, for a card that can't be paid from here. */
  readonly page?: RedsysAttempt;
}

const Browser = BrowserInfo.extend({
  /** The request's own, added by the Worker. */
  acceptHeader: z.string().max(2048),
  userAgent: z.string().max(2048),
});

const ChargeInput = z.object({
  orderId: OrderIdSchema,
  paymentId: PaymentId,
  operationId: z.string().max(64),
  browser: Browser,
});

/** The order and payment this caller started. */
function theirPayment(
  room: RoomState,
  caller: PrepareContext['caller'],
  input: Pick<z.output<typeof ChargeInput>, 'orderId' | 'paymentId'>,
  nowMs: number,
): { readonly doc: OrderDoc; readonly payment: PaymentDoc & { readonly redsysOrder: string } } {
  const doc =
    caller.kind === 'customer'
      ? customersOrder(room, caller.tokenHash, input.orderId)
      : caller.kind === 'pay'
        ? payLinkOrder(room, caller.tokenHash, nowMs).doc
        : undefined;
  const payment = doc?.payments.find((candidate) => candidate.id === input.paymentId);
  if (doc?.id !== input.orderId || payment?.redsysOrder === undefined) throw new ApiProblem('notFound');
  return { doc, payment: { ...payment, redsysOrder: payment.redsysOrder } };
}

async function prepareCharge(ctx: PrepareContext, input: z.output<typeof ChargeInput>): Promise<Charged> {
  const nowMs = Date.parse(ctx.now);
  const { doc, payment } = theirPayment(ctx.room, ctx.caller, input, nowMs);
  const { amountCents } = payment;
  const gateway = await requireRedsys(ctx);
  const found = await findByRedsysOrder(ctx.env.DB, ctx.config.sessionPepper, payment.redsysOrder);
  if (found?.paymentId !== payment.id) throw new ApiProblem('notFound');
  // Redsys's notification paid it, and then the phone asked again because it never got our answer: the order says so.
  if (payment.status === 'succeeded') return { amountCents, result: { kind: 'unclear' } };
  // Superseded, or its order expired, since it was recorded: nothing is charged.
  if (payment.status !== 'pending') return { amountCents, result: { kind: 'refused', code: 'superseded' } };
  // Once per try, before any call: a retry after a lost answer waits for Redsys's word instead of charging again.
  if (!(await markOpened(ctx.env.DB, found.ref, ctx.now))) return { amountCents, result: { kind: 'unclear' } };
  const { acceptHeader, userAgent, javaEnabled, ...screen } = input.browser;
  let result: FormStart;
  try {
    result = await gateway.formPayment({
      order: payment.redsysOrder,
      amountCents,
      operationId: input.operationId,
      saveCard: found.card?.kind === 'save',
      description: found.description,
      merchantData: payment.id,
      merchantUrl: `${ctx.config.publicOrigin}${NOTIFICATIONS_PATH}`,
      notificationUrl: `${ctx.config.publicOrigin}/v1/redsys/check/${found.ref}`,
      browser: { ...screen, acceptHeader, userAgent, javaEnabled: javaEnabled ?? false },
    });
  } catch (error) {
    if (!(error instanceof RedsysApiError) || !error.unclear) throw error;
    console.warn('A typed card’s payment may have gone through: waiting for Redsys’s word', { error });
    return { amountCents, result: { kind: 'unclear' } };
  }
  switch (result.kind) {
    case 'check':
      await keepCheck(ctx.env.DB, ctx.config.sessionPepper, found.ref, {
        ...result.check,
        operationId: input.operationId,
      });
      return { amountCents, result };
    case 'bankPage': {
      console.info('A typed card has to go to Redsys’s page', { why: result.why });
      const page = await startRedsysAttempt(ctx, gateway, {
        orderId: doc.id,
        paymentId: newId('payment'),
        amountCents,
        returnUrl: found.returnUrl,
        description: found.description,
        expiresAt: attemptExpiry(doc, nowMs),
        ...(found.card === undefined ? {} : { card: found.card }),
      });
      return { amountCents, result, page };
    }
    case 'refused':
      console.warn('Redsys refused a typed card', { code: result.code });
      return { amountCents, result };
    case 'paid':
      return { amountCents, result, saveCard: found.card?.kind === 'save' };
  }
}

function owes(doc: OrderDoc, amountCents: Cents): boolean {
  return doc.status !== 'cancelled' && doc.status !== 'expired' && decisionMoney(doc).balanceCents === amountCents;
}

/** The card Redsys kept, from its answer to a payment that asked for it. */
export function keptCardIn(fields: Readonly<Record<string, string>>): KeptCard | undefined {
  const parsed = RedsysResult.safeParse(fields);
  return parsed.success ? KeptCard.safeParse(keptCardOf(parsed.data)).data : undefined;
}

type PayView = z.output<typeof CardFormPayment>;

export const chargeCardForm = defineCommand({
  input: ChargeInput,
  access: { callers: ['customer', 'pay'] },
  idempotent: true,
  prepare: prepareCharge,
  run(ctx, input): PayView {
    if (ctx.caller.kind === 'customer') requireCustomer(ctx);
    const { result, page, amountCents } = ctx.prepared;
    const { doc, payment } = theirPayment(ctx.room, ctx.caller, input, ctx.nowMs);
    const { charging: _charging, ...settled } = payment;
    const outcome = { paymentId: payment.id, amountCents, currency: 'eur' as const };
    switch (result.kind) {
      case 'paid': {
        // Taken: recorded whatever happened to the order meanwhile. Its rules give back what it doesn't owe (`overpaid`).
        const paid = {
          response: 'OK' as const,
          amountCents: result.amountCents,
          currency: 'EUR',
          ...(result.authCode === undefined ? {} : { authCode: result.authCode }),
        };
        applyOutcome(ctx, REDSYS, doc, settled, paid, { payMethod: '3' }, 'return');
        // Only a payment that asked to keep the card keeps it. Redsys's notification says it too.
        if (ctx.prepared.saveCard === true) keepPaidCard(ctx, doc, payment.id, keptCardIn(result.fields));
        return { outcome: 'paid', ...outcome };
      }
      case 'check':
        // Superseded, or expired, while Redsys answered: nothing was charged, and nothing will be.
        if (payment.status !== 'pending') return { outcome: 'refused' };
        putOrder(ctx.room, withPayment(doc, settled));
        return { outcome: 'confirm', redirect: redirectView(settled) };
      case 'bankPage': {
        // Redsys may notify its refusal (`0195`: the bank wants its check) before it answers us. The payment has failed by
        // then, and the customer still goes on to Redsys's page, while the order owes the same.
        const goesOn = payment.status === 'pending' || payment.status === 'failed';
        if (page === undefined || !goesOn || !owes(doc, amountCents)) return { outcome: 'refused' };
        const { payments } = supersedePending(withPayment(doc, settled));
        const next = attemptPayment(ctx, doc, page, payment.viaPayLink === true);
        commitOrder(ctx, {
          before: doc,
          after: { ...doc, payments: [...payments, next] },
          types: ['payment.updated', 'payment.created'],
          action: 'payment.cardForm',
        });
        return { outcome: 'confirm', redirect: redirectView(next) };
      }
      case 'unclear':
        // Still charging, as far as anyone knows: no other payment starts until `CHARGING_MS` is over.
        return { outcome: 'pending', ...outcome };
      case 'refused':
        applyOutcome(
          ctx,
          REDSYS,
          doc,
          settled,
          { response: 'KO', failureReason: `Redsys: ${result.code}` },
          {},
          'return',
        );
        return { outcome: 'refused' };
    }
  },
});
