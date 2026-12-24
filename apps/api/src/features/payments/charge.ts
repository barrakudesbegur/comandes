import { z } from 'zod';

import { BrowserInfo, type CardFormPayment, OrderId as OrderIdSchema, PaymentId } from '@comandes/contract';
import type { Cents } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import type { CardBrowser } from '../../integrations/redsys/cards.ts';
import { RedsysApiError } from '../../integrations/redsys/client.ts';
import type { RedsysPayments } from '../../integrations/redsys/payments.ts';
import { type CardIntent, findByRedsysOrder, markOpened, type RedsysRef } from '../../integrations/redsys/refs.ts';
import { type CommandContext, defineCommand, type PrepareContext } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, type PaymentDoc, putOrder } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { owes, stillToPay } from './charging.ts';
import type { KeptCard } from './kept-cards.ts';
import { isUnresolved, withoutCharge } from './lock.ts';
import { customersOrder, onlineAmount, payLinkOrder, supersedePending } from './online.ts';
import {
  applyOutcome,
  attemptDescription,
  attemptExpiry,
  attemptPayment,
  redirectView,
  withPayment,
  changePayment,
} from './page.ts';
import { keepPaidCard, REDSYS, type RedsysAttempt, requireRedsys, startRedsysAttempt } from './redsys.ts';

/**
 * Charging a card over Redsys's REST service, for the two that pay without its page: one typed on our own page
 * (`card-form.ts`, ADR 0021) and one the customer kept (`saved-cards.ts`, ADR 0020). It's always two commands, so a
 * charge is never lost and never made twice:
 * 1. **start** records the payment as pending, being charged, with its try in D1. Nothing has been asked of Redsys.
 * 2. **charge** asks Redsys, once per try whatever is retried (`markOpened`), and settles the payment with its answer.
 *
 * If the room, the Worker or the phone goes in between, or the answer is lost, the payment is there, unresolved
 * (`charging.ts`): Redsys's notification or the alarm's query settles it, and nothing else charges meanwhile. If the
 * charge fails before Redsys is asked, `payments.releaseCharge` says so at once.
 */

const NOTIFICATIONS_PATH = '/v1/redsys/notifications';

// Starting -----------------------------------------------------------------------------------------------------------

/** Makes the try, after the caller's own checks. */
export async function prepareStart(
  ctx: PrepareContext,
  gateway: RedsysPayments,
  doc: OrderDoc,
  input: {
    readonly amountCents: Cents;
    readonly returnUrl: string;
    readonly redsysOrder?: string;
    readonly card?: CardIntent;
  },
): Promise<RedsysAttempt> {
  return startRedsysAttempt(ctx, gateway, {
    orderId: doc.id,
    paymentId: newId('payment'),
    description: attemptDescription(ctx.room, doc.number),
    expiresAt: attemptExpiry(doc, Date.parse(ctx.now)),
    ...input,
  });
}

/** Records the payment, pending and being charged. What it charges is what the order owes now. */
export function recordStart(
  ctx: CommandContext<RedsysAttempt>,
  doc: OrderDoc,
  options: { readonly action: string; readonly viaPayLink: boolean; readonly typedCard: boolean },
) {
  const attempt = ctx.prepared;
  if (onlineAmount(ctx, doc, options.action) !== attempt.amountCents) throw new ApiProblem('amountChanged');
  const { payments, superseded } = supersedePending(doc, ctx.nowMs);
  const payment: PaymentDoc = {
    ...attemptPayment(ctx, doc, attempt, options.viaPayLink),
    chargingAt: ctx.now,
    ...(options.typedCard ? { typedCard: true } : {}),
  };
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, payments: [...payments, payment] },
    types: superseded ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: options.action,
  });
  return { orderId: doc.id, paymentId: payment.id };
}

// Charging -----------------------------------------------------------------------------------------------------------

/** What a start says, for its charge. */
const Started = z.object({ orderId: OrderIdSchema, paymentId: PaymentId });
export type Started = z.output<typeof Started>;

export const ChargeInput = Started.extend({
  browser: BrowserInfo.extend({
    /** The request's own, added by the Worker. */
    acceptHeader: z.string().max(2048),
    userAgent: z.string().max(2048),
  }),
});
type ChargeInput = z.output<typeof ChargeInput>;

type Caller = PrepareContext['caller'];
type TriedPayment = PaymentDoc & { readonly redsysOrder: string };

/** The order and payment this caller started. */
export function theirPayment(
  room: RoomState,
  caller: Caller,
  input: Started,
  nowMs: number,
): { readonly doc: OrderDoc; readonly payment: TriedPayment } {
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

/** What became of asking Redsys. */
export type Charged =
  | { readonly kind: 'paid'; readonly amountCents: Cents; readonly authCode?: string; readonly card?: KeptCard }
  /** The customer's bank wants its check, which waits in D1 (`keepCheck`): our own page takes them there. */
  | { readonly kind: 'check' }
  /** Only Redsys's page can take it: a new try. */
  | { readonly kind: 'page'; readonly page: RedsysAttempt }
  | { readonly kind: 'refused'; readonly code: string }
  /** Nothing was charged, and it's nobody's refusal: what had to follow couldn't be written. */
  | { readonly kind: 'failed' }
  /** Redsys may have done it (its answer was lost), or this try was charged before: its word will come. */
  | { readonly kind: 'unclear' };

export interface Charge {
  readonly gateway: RedsysPayments;
  readonly doc: OrderDoc;
  readonly payment: TriedPayment;
  readonly found: RedsysRef;
  /** What both calls to Redsys say of the payment. */
  readonly base: {
    readonly order: string;
    readonly amountCents: Cents;
    readonly description: string;
    readonly merchantData: string;
    readonly merchantUrl: string;
    readonly browser: CardBrowser;
  };
}

/**
 * Asks Redsys to charge the payment, once: `ask` makes the call. Before it, the payment must still be the order's to pay
 * (`amountChanged`, and nothing is charged). A call that throws may have taken the money, whatever it threw, unless it's
 * Redsys's own clear refusal.
 */
export async function chargeOnce(
  ctx: PrepareContext,
  input: ChargeInput,
  ask: (charge: Charge) => Promise<Charged>,
): Promise<Charged> {
  const nowMs = Date.parse(ctx.now);
  const known = theirPayment(ctx.room, ctx.caller, input, nowMs);
  // Redsys's notification paid it, and then the phone asked again because it never got our answer: the order says so.
  if (known.payment.status === 'succeeded') return { kind: 'unclear' };
  if (known.payment.status === 'failed') {
    // The bank refused it meanwhile (its notification said so), or it was let go before it was charged: start again.
    const code = /^Redsys: (.+)$/u.exec(known.payment.failureReason ?? '')?.[1];
    if (code !== undefined) return { kind: 'refused', code };
    throw new ApiProblem('validation', {
      issues: [
        { path: ['headers', 'idempotency-key'], message: 'Let go before it was charged: start another payment' },
      ],
    });
  }
  const gateway = await requireRedsys(ctx);
  const found = await findByRedsysOrder(ctx.env.DB, ctx.config.sessionPepper, known.payment.redsysOrder);
  if (found?.paymentId !== known.payment.id) throw new ApiProblem('notFound');
  // Read again after waiting: a member may have taken the money meanwhile.
  const { doc, payment } = theirPayment(ctx.room, ctx.caller, input, nowMs);
  if (!stillToPay(doc, payment)) throw new ApiProblem('amountChanged');
  // Once per try, before any call: a retry after a lost answer waits for Redsys's word instead of charging again.
  if (!(await markOpened(ctx.env.DB, found.ref, ctx.now))) return { kind: 'unclear' };
  // Redsys has it from now: the payment may have been recorded a while ago, by a request that got no further.
  if (!askedNow(ctx.room, input)) return { kind: 'failed' };
  const { acceptHeader, userAgent, javaEnabled, ...screen } = input.browser;
  const base = {
    order: payment.redsysOrder,
    amountCents: payment.amountCents,
    description: found.description,
    merchantData: payment.id,
    merchantUrl: `${ctx.config.publicOrigin}${NOTIFICATIONS_PATH}`,
    browser: { ...screen, acceptHeader, userAgent, javaEnabled: javaEnabled ?? false },
  };
  try {
    return await ask({ gateway, doc, payment, found, base });
  } catch (error) {
    // Only Redsys's own clear refusal means nothing was paid.
    if (error instanceof RedsysApiError && !error.unclear) return { kind: 'refused', code: error.code ?? 'SIS' };
    console.warn('A card’s charge may have gone through: waiting for Redsys’s word', { ref: found.ref, error });
    return { kind: 'unclear' };
  }
}

/**
 * Counts the charge from now, when Redsys is asked. Bookkeeping, that no customer sees: not a change of the order. `false`
 * if the payment was settled, or let go, just now: then nobody may charge it.
 */
function askedNow(room: RoomState, input: Started): boolean {
  const doc = findOrder(room, input.orderId);
  const payment = doc?.payments.find((one) => one.id === input.paymentId);
  if (doc === undefined || payment === undefined || !isUnresolved(payment)) return false;
  putOrder(room, withPayment(doc, { ...payment, chargingAt: new Date().toISOString(), polls: 0 }));
  return true;
}

/** Redsys's page for a card it can't charge this way, as a new try. Nothing was charged, whatever happens here. */
export async function onRedsysPage(ctx: PrepareContext, charge: Charge, card?: CardIntent): Promise<Charged> {
  try {
    const page = await prepareStart(ctx, charge.gateway, charge.doc, {
      amountCents: charge.payment.amountCents,
      returnUrl: charge.found.returnUrl,
      ...(card === undefined ? {} : { card }),
    });
    return { kind: 'page', page };
  } catch (error) {
    console.error('Couldn’t start Redsys’s page for a card that needs it', { ref: charge.found.ref, error });
    return { kind: 'failed' };
  }
}

type View = z.output<typeof CardFormPayment>;

/** Settles the payment with what Redsys said, and says it to the customer. */
export function settleCharge(ctx: CommandContext<unknown>, input: Started, charged: Charged): View {
  const { doc, payment } = theirPayment(ctx.room, ctx.caller, input, ctx.nowMs);
  const outcome = { paymentId: payment.id, amountCents: payment.amountCents, currency: 'eur' as const };
  const nothingTaken = (extra: { readonly lapsed?: true; readonly failureReason: string }): View => {
    applyOutcome(ctx, REDSYS, doc, payment, { response: 'KO', ...extra }, {}, 'return');
    return { outcome: 'refused' };
  };
  switch (charged.kind) {
    case 'paid': {
      // Taken: recorded whatever happened to the order meanwhile. Its rules give back what it doesn't owe (`overpaid`).
      const { amountCents, authCode } = charged;
      const paid = {
        response: 'OK' as const,
        amountCents,
        currency: 'EUR',
        ...(authCode === undefined ? {} : { authCode }),
      };
      applyOutcome(ctx, REDSYS, doc, payment, paid, { payMethod: '3' }, 'return');
      keepPaidCard(ctx, doc, payment.id, charged.card);
      return { outcome: 'paid', ...outcome };
    }
    case 'check': {
      // Marked even if the order expired while Redsys answered: the alarm clears what the check kept.
      const checking = { ...withoutCharge(payment), checking: true, polls: 0 };
      changePayment(ctx, doc, checking, 'payment.check');
      return payment.status === 'pending'
        ? { outcome: 'confirm', redirect: redirectView(checking) }
        : { outcome: 'refused' };
    }
    case 'page': {
      // Redsys may notify its refusal (`0195`: the bank wants its check) before it answers us. The payment has failed by
      // then, and the customer still goes on to Redsys's page, while the order owes the same.
      const goesOn = payment.status === 'pending' || payment.status === 'failed';
      if (!goesOn || !owes(doc, payment.amountCents)) {
        return nothingTaken({ lapsed: true, failureReason: 'La comanda ja no ho devia' });
      }
      // The bank asked for its check: it refused no card.
      const { refusedAt: _refusedAt, ...tried } = withoutCharge(payment);
      const { payments } = supersedePending(withPayment(doc, tried), ctx.nowMs);
      const next = attemptPayment(ctx, doc, charged.page, payment.viaPayLink === true);
      commitOrder(ctx, {
        before: doc,
        after: { ...doc, payments: [...payments, next] },
        types: ['payment.updated', 'payment.created'],
        action: 'payment.redsysPage',
      });
      return { outcome: 'confirm', redirect: redirectView(next) };
    }
    case 'unclear':
      return { outcome: 'pending', ...outcome };
    case 'refused':
      return nothingTaken({ failureReason: `Redsys: ${charged.code}` });
    case 'failed':
      return nothingTaken({ lapsed: true, failureReason: 'No s’ha arribat a cobrar' });
  }
}

/**
 * The charge failed before Redsys was asked (Redsys's key refused, D1 or the room unreachable): the payment fails at once,
 * so the customer may pay again. Taking the try's one charge first (`markOpened`) says whether it was asked: if it was,
 * nothing changes here, and Redsys's word settles it.
 */
export const releaseCharge = defineCommand({
  input: Started,
  access: { callers: [] },
  async prepare(ctx, input) {
    const payment = findOrder(ctx.room, input.orderId)?.payments.find((one) => one.id === input.paymentId);
    if (payment?.redsysOrder === undefined || !isUnresolved(payment)) return { asked: true };
    const found = await findByRedsysOrder(ctx.env.DB, ctx.config.sessionPepper, payment.redsysOrder);
    return { asked: found === undefined || !(await markOpened(ctx.env.DB, found.ref, ctx.now)) };
  },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    const payment = doc?.payments.find((one) => one.id === input.paymentId);
    if (ctx.prepared.asked || doc === undefined || payment === undefined) return { released: false };
    const nothing = { response: 'KO' as const, lapsed: true, failureReason: 'No s’ha arribat a cobrar' };
    return { released: applyOutcome(ctx, REDSYS, doc, payment, nothing, {}, 'return') };
  },
});

// The bank's check --------------------------------------------------------------------------------------------------

/**
 * The customer came back from their bank's check of a typed card (`integrations/redsys/check.ts`). In one step it says
 * where the payment stands and, when there's an answer to end it with (`answered`), marks it as being charged, so the
 * one who gets `charge` is the only one who ends it:
 * - `charge`: the order still owes it, in time: end it now;
 * - `confirming`: somebody is ending it already (a reload of the bank's last page);
 * - `paid`;
 * - `over`: superseded, too late, paid another way, or nothing to end it with. Nothing is charged.
 */
export const checkAnswered = defineCommand({
  input: Started.extend({ redsysOrder: z.string().min(4).max(12), answered: z.boolean() }),
  access: { callers: [] },
  run(ctx, input): { readonly state: 'charge' | 'confirming' | 'paid' | 'over' } {
    const doc = findOrder(ctx.room, input.orderId);
    const payment = doc?.payments.find((one) => one.id === input.paymentId && one.redsysOrder === input.redsysOrder);
    if (doc === undefined || payment === undefined) return { state: 'over' };
    if (payment.status === 'succeeded') return { state: 'paid' };
    if (isUnresolved(payment)) return { state: 'confirming' };
    const inTime = payment.expiresAt !== undefined && ms(payment.expiresAt) > ctx.nowMs;
    if (!input.answered || payment.checking !== true || !inTime || !stillToPay(doc, payment)) return { state: 'over' };
    changePayment(ctx, doc, { ...payment, chargingAt: ctx.now, polls: 0 }, 'payment.checkAnswered');
    return { state: 'charge' };
  },
});

/** A check nobody finished in time: its payment fails, and its mark goes (the alarm clears what D1 kept for it). */
export const checkExpired = defineCommand({
  input: Started,
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    const payment = doc?.payments.find((one) => one.id === input.paymentId);
    if (doc === undefined || payment?.checking !== true || isUnresolved(payment)) return { changed: false };
    if (payment.expiresAt !== undefined && ms(payment.expiresAt) > ctx.nowMs) return { changed: false };
    if (payment.status !== 'pending') {
      putOrder(ctx.room, withPayment(doc, withoutCharge(payment)));
      return { changed: true };
    }
    const late = { response: 'KO' as const, lapsed: true, failureReason: 'La comprovació del banc no s’ha acabat' };
    return { changed: applyOutcome(ctx, REDSYS, doc, payment, late, {}, 'return') };
  },
});
