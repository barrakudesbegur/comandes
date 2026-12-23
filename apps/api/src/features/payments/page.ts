import { z } from 'zod';

import { OrderId as OrderIdSchema, PaymentId as PaymentIdSchema, type PaymentRedirect } from '@comandes/contract';
import { type Cents, cents, type OrderId, type PageProvider, type PaymentId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import type { AlarmHost, AlarmTask } from '../../room/alarms.ts';
import type { CommandContext, PrepareContext } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { type OrderDoc, orders, type PaymentDoc, putOrder, type RefundDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { eventProvider, stripeOnlineAvailable } from './gateway.ts';
import { HOLD_MS, withoutCharge } from './lock.ts';
import { commitSucceededPayment } from './settle.ts';
import { cardFormPaused } from './typed-card-limits.ts';

/**
 * Paying on a bank's page (ADR 0015, 0017): the rules PAYCOMET (`./paycomet.ts`) and Redsys (`./redsys.ts`) share.
 * - Which provider a request for a bank's page gets (`requirePageProvider`): the event's must be that one, and it
 *   must be set up; otherwise `paymentProviderChanged` sends the app to Stripe, or `featureDisabled` with Stripe off.
 * - A try is a pending `customerPhone` payment with the bank's own number for it (`paycometOrder`, `redsysOrder`), the
 *   page to send the customer to, and an expiry (`attemptPayment`, `redirectView`).
 * - What the bank says (`applyOutcome`, `applyRefund`): an OK always wins (a card refused, then another paid on the
 *   same page), and pays even a try superseded or an order expired: the racing-payments rule
 *   (`commitSucceededPayment`) refunds whatever goes beyond what the order owes, as `overpaid`. A KO fails only a try
 *   still pending.
 * - Polling (`pollTask`): the bank is asked about each try it hasn't notified, at about 30 s, 2, 5, 15 and 30 min.
 */

/** How long a new try's page is handed out, unless its order expires first. */
export const ATTEMPT_TTL_MS = 15 * 60 * 1000;
/** When the alarm asks the bank about a try it hasn't heard of, after the try was made. */
export const POLL_DELAYS_MS: readonly number[] = [30_000, 2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];

/**
 * The same for a Bizum request to pay (docs/plan-bizum-rtp.md): the customer is on our page waiting, and approves in
 * seconds, so the first minutes are asked often, in case the notification doesn't come (it never reaches a laptop).
 * The poll at 4½ minutes is the last one inside Bizum's 4 minutes and some slack: a request still unanswered then has
 * lapsed (`BIZUM_LAPSED_MS`).
 */
export const BIZUM_POLL_DELAYS_MS: readonly number[] = [
  6_000,
  12_000,
  20_000,
  30_000,
  45_000,
  60_000,
  90_000,
  2 * 60_000,
  3 * 60_000,
  4.5 * 60_000,
  15 * 60_000,
  30 * 60_000,
];

/** When a Bizum request nobody answered counts as lapsed: Bizum's 4 minutes, and 30 seconds for the answer to land. */
export const BIZUM_LAPSED_MS = 4.5 * 60_000;

/**
 * The same for a card Redsys was asked to charge and hasn't answered for (`charging.ts`), from when it was asked. The
 * third is the first one past `CHARGING_MS`, when a charge Redsys knows nothing of has failed; the last is `HOLD_MS`.
 */
export const CHARGE_POLL_DELAYS_MS: readonly number[] = [
  20_000,
  45_000,
  80_000,
  2 * 60_000,
  3 * 60_000,
  4 * 60_000,
  HOLD_MS,
];

type Polled = Pick<PaymentDoc, 'bizumRequest' | 'createdAt' | 'chargingAt'>;

/** A try's poll times, and what they count from. */
export function pollTimesOf(payment: Polled): { readonly from: number; readonly delays: readonly number[] } {
  if (payment.chargingAt !== undefined) return { from: ms(payment.chargingAt), delays: CHARGE_POLL_DELAYS_MS };
  return {
    from: ms(payment.createdAt),
    delays: payment.bizumRequest === true ? BIZUM_POLL_DELAYS_MS : POLL_DELAYS_MS,
  };
}

/** What a bank brings to the shared rules. */
export interface PageSpec {
  readonly provider: PageProvider;
  /** Its name in logs and messages. */
  readonly label: string;
  /** Where a payment keeps the bank's own number for the try. */
  readonly orderField: 'paycometOrder' | 'redsysOrder';
  /** Where a refund records that the bank's notification of it was matched. */
  readonly notifiedField: 'paycometNotified' | 'redsysNotified';
  /** The note on a refund made in the bank's own panel. */
  readonly panelNote: string;
}

/** A new try, made in a command's `prepare`. */
export interface PageAttempt {
  readonly provider: PageProvider;
  readonly paymentId: PaymentId;
  /** The bank's own number for the try. */
  readonly order: string;
  /** The page to send the customer to. */
  readonly url: string;
  readonly amountCents: Cents;
  readonly returnHash: string;
}

export type RedirectView = z.output<typeof PaymentRedirect>;

/** The bank's own number for a try. */
export function pageOrderOf(spec: Pick<PageSpec, 'orderField'>, payment: PaymentDoc): string | undefined {
  return payment[spec.orderField];
}

export function providerChanged(reason: 'switched' | 'unavailable'): ApiProblem {
  return new ApiProblem('paymentProviderChanged', { provider: 'stripe', reason });
}

/** The problem for a request that must pay elsewhere: with Stripe if it's on, else nothing online. */
export function pageFallback(config: PrepareContext['config'], reason: 'switched' | 'unavailable'): ApiProblem {
  return stripeOnlineAvailable(config)
    ? providerChanged(reason)
    : new ApiProblem('featureDisabled', { feature: 'onlinePayments' });
}

/**
 * The bank's calls for a request that asked for its page, or the problem that sends it elsewhere. A request for
 * Stripe never comes here: it's taken while Stripe is set up, whatever the event's provider.
 */
export function requirePageProvider<G>(
  ctx: Pick<PrepareContext, 'room' | 'config'>,
  requested: PageProvider,
  gateway: G | undefined,
): G {
  if (eventProvider(ctx.room.event, ctx.config) !== requested) throw pageFallback(ctx.config, 'switched');
  if (gateway === undefined) throw pageFallback(ctx.config, 'unavailable');
  return gateway;
}

/** Where comandes' customer app shows an order: the default return from a bank's page. */
export function orderPageUrl(publicOrigin: string, slug: string, orderId: OrderId): string {
  return `${publicOrigin}/${slug}/comanda/${orderId}`;
}

/** What a bank's page and panel show for a try. */
export function attemptDescription(room: RoomState, number: number | undefined): string {
  return `${room.event.name} · comanda${number === undefined ? '' : ` ${String(number)}`}`;
}

/** Until when a try's page is handed out: about 15 minutes, never past its order's expiry. */
export function attemptExpiry(doc: Pick<OrderDoc, 'status' | 'expiresAt'>, nowMs: number): string {
  const ttl = nowMs + ATTEMPT_TTL_MS;
  const order = doc.status === 'awaitingPayment' && doc.expiresAt !== undefined ? ms(doc.expiresAt) : undefined;
  return new Date(order === undefined ? ttl : Math.min(ttl, order)).toISOString();
}

/** The pending payment a new try records. */
export function attemptPayment(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  attempt: PageAttempt,
  viaPayLink: boolean,
): PaymentDoc {
  return {
    id: attempt.paymentId,
    orderId: doc.id,
    method: 'customerPhone',
    provider: attempt.provider,
    amountCents: attempt.amountCents,
    status: 'pending',
    createdAt: ctx.now,
    ...(attempt.provider === 'paycomet' ? { paycometOrder: attempt.order } : { redsysOrder: attempt.order }),
    redirectUrl: attempt.url,
    expiresAt: attemptExpiry(doc, ctx.nowMs),
    returnHash: attempt.returnHash,
    ...(viaPayLink ? { viaPayLink: true } : {}),
  };
}

/** `PaymentRedirect`, for a try that has its page. */
export function redirectView(payment: PaymentDoc): RedirectView {
  const { provider } = payment;
  if (
    (provider !== 'paycomet' && provider !== 'redsys') ||
    payment.redirectUrl === undefined ||
    payment.expiresAt === undefined
  ) {
    throw new Error(`Payment ${payment.id} has no bank page`);
  }
  return {
    provider,
    paymentId: payment.id,
    url: payment.redirectUrl,
    amountCents: payment.amountCents,
    currency: 'eur',
    expiresAt: payment.expiresAt,
  };
}

// What the bank says -------------------------------------------------------------------------------------------------

/** The ids every message from a bank's side names: the try must be the payment's own. */
export const Where = { orderId: OrderIdSchema, paymentId: PaymentIdSchema };

/** A final state, from a notification, a return or a poll. */
export const Outcome = z.object({
  response: z.enum(['OK', 'KO']),
  amountCents: z.int().min(0).exactOptional(),
  /** ISO 4217, alphabetic (`EUR`): each bank's adapter turns its own into it. */
  currency: z.string().max(10).exactOptional(),
  authCode: z.string().max(64).exactOptional(),
  failureReason: z.string().max(500).exactOptional(),
  /** With `KO`: the bank refused nothing, it just never got it (or nobody answered in time). */
  lapsed: z.boolean().exactOptional(),
});
export type Outcome = z.output<typeof Outcome>;

export function withPayment(doc: OrderDoc, payment: PaymentDoc): OrderDoc {
  return { ...doc, payments: doc.payments.map((candidate) => (candidate.id === payment.id ? payment : candidate)) };
}

/**
 * Writes a change of a payment that its customer sees (`Payment.confirming` coming or going). It's a change of the order
 * like any other, with a new version: the apps keep the copy they have of a version they know.
 */
export function changePayment(
  ctx: CommandContext<unknown>,
  before: OrderDoc,
  payment: PaymentDoc,
  action: string,
): void {
  commitOrder(ctx, { before, after: withPayment(before, payment), types: ['payment.updated'], action });
}

export function withRefund(doc: OrderDoc, refund: RefundDoc): OrderDoc {
  return { ...doc, refunds: doc.refunds.map((candidate) => (candidate.id === refund.id ? refund : candidate)) };
}

/**
 * Applies a final state to a try, with `extra` (bookkeeping: `returned`, `polls`) written either way. `OK` always wins
 * and pays even a cancelled try; `KO` only fails one still pending. Returns whether the payment's state changed; a
 * success for another amount throws `conflict` when a notification says it (a return or a poll only logs it).
 */
export function applyOutcome(
  ctx: CommandContext<unknown>,
  spec: PageSpec,
  doc: OrderDoc,
  payment: PaymentDoc,
  outcome: Outcome | undefined,
  extra: Partial<Pick<PaymentDoc, 'returned' | 'polls' | 'payMethod'>>,
  source: 'notification' | 'return' | 'poll',
): boolean {
  const bookkeeping = (): boolean => {
    const next = { ...payment, ...extra };
    if (JSON.stringify(next) !== JSON.stringify(payment)) putOrder(ctx.room, withPayment(doc, next));
    return false;
  };
  if (outcome === undefined) return bookkeeping();
  if (outcome.response === 'OK') {
    if (payment.status === 'succeeded') return bookkeeping();
    const currency = (outcome.currency ?? 'EUR').toUpperCase();
    if (outcome.amountCents === undefined || outcome.amountCents !== payment.amountCents || currency !== 'EUR') {
      const message =
        `${spec.label} ${pageOrderOf(spec, payment) ?? ''} was paid ${String(outcome.amountCents ?? '?')} ` +
        `${currency}, not the payment's ${String(payment.amountCents)} EUR.`;
      if (source === 'notification') throw new ApiProblem('conflict', {}, message);
      console.error(message);
      return bookkeeping();
    }
    const { failureReason: _failureReason, ...rest } = withoutCharge(payment);
    const authCode = outcome.authCode ?? payment.authCode;
    const succeeded: PaymentDoc = {
      ...rest,
      ...extra,
      status: 'succeeded',
      succeededAt: ctx.now,
      ...(authCode === undefined ? {} : { authCode }),
    };
    commitSucceededPayment(
      ctx,
      doc,
      withPayment(doc, succeeded),
      payment.id,
      ['payment.updated'],
      `payment.${spec.provider}.succeeded`,
    );
    return true;
  }
  if (payment.status !== 'pending') return bookkeeping();
  const failed: PaymentDoc = {
    ...withoutCharge(payment),
    ...extra,
    status: 'failed',
    failureReason: outcome.failureReason ?? `${spec.label} refused the payment`,
    ...(payment.typedCard === true && outcome.lapsed !== true ? { refusedAt: ctx.now } : {}),
  };
  const pausedBefore = cardFormPaused(ctx.room, ctx.nowMs);
  commitOrder(ctx, {
    before: doc,
    after: withPayment(doc, failed),
    types: ['payment.updated'],
    action: `payment.${spec.provider}.failed`,
  });
  if (failed.refusedAt !== undefined && !pausedBefore && cardFormPaused(ctx.room, ctx.nowMs)) {
    console.warn('Too many typed cards refused at this event: Redsys’s page takes them for now', {
      eventId: ctx.room.eventId,
    });
  }
  return true;
}

/**
 * A refund the bank notified: the first of ours for this payment and amount it hasn't matched yet (pending: it went
 * through; done: noted), or else one made in the bank's panel, recorded so the money adds up.
 */
export function applyRefund(
  ctx: CommandContext<unknown>,
  spec: PageSpec,
  doc: OrderDoc,
  payment: PaymentDoc,
  input: { readonly response: 'OK' | 'KO'; readonly amountCents: number },
): boolean {
  if (input.response !== 'OK' || input.amountCents <= 0) return false;
  const ours = doc.refunds.find(
    (refund) =>
      refund.paymentId === payment.id &&
      refund.route === spec.provider &&
      refund.amountCents === input.amountCents &&
      refund.status !== 'failed' &&
      refund[spec.notifiedField] !== true,
  );
  if (ours !== undefined) {
    if (ours.status === 'succeeded') {
      putOrder(ctx.room, withRefund(doc, { ...ours, [spec.notifiedField]: true }));
      return false;
    }
    const { retryAt: _retryAt, ...rest } = ours;
    const done: RefundDoc = { ...rest, status: 'succeeded', succeededAt: ctx.now, [spec.notifiedField]: true };
    commitOrder(ctx, {
      before: doc,
      after: withRefund(doc, done),
      types: ['refund.updated'],
      action: `refund.${spec.provider}`,
    });
    return true;
  }
  const recorded: RefundDoc = {
    id: newId('refund'),
    orderId: doc.id,
    paymentId: payment.id,
    method: payment.method,
    route: spec.provider,
    amountCents: cents(input.amountCents),
    status: 'succeeded',
    lineIds: [],
    reason: 'other',
    note: spec.panelNote,
    createdAt: ctx.now,
    succeededAt: ctx.now,
    [spec.notifiedField]: true,
  };
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, refunds: [...doc.refunds, recorded] },
    types: ['refund.created'],
    action: `refund.${spec.provider}Panel`,
  });
  return true;
}

/** How many of the poll times have passed for a try. */
export function pollsDue(payment: Polled, nowMs: number): number {
  const { from, delays } = pollTimesOf(payment);
  return delays.filter((delay) => delay <= nowMs - from).length;
}

/** The `returned` bookkeeping: the first return from a pending try. */
export function returnedExtra(payment: PaymentDoc, result: 'ok' | 'ko'): Partial<Pick<PaymentDoc, 'returned'>> {
  return payment.status === 'pending' && payment.returned === undefined ? { returned: result } : {};
}

/** The `polls` bookkeeping: one more, or as many as have passed. */
export function polledExtra(payment: PaymentDoc, nowMs: number): Pick<PaymentDoc, 'polls'> {
  return { polls: Math.max((payment.polls ?? 0) + 1, pollsDue(payment, nowMs)) };
}

// Polling -----------------------------------------------------------------------------------------------------------

interface Poll {
  readonly order: OrderDoc;
  readonly payment: PaymentDoc;
  readonly ref: string;
  readonly dueAt: number;
}

/**
 * The tries to ask about: the bank's, not yet succeeded here, with poll times left. A cancelled one may still be paid
 * on its page, and so may a failed one: a card refused, then another paid on the same page, whose notification may be
 * lost (an `OK` wins over a `KO`). One poll catches up every time already passed.
 */
function polls(spec: PageSpec, room: RoomState): Poll[] {
  const found: Poll[] = [];
  for (const order of orders(room).values()) {
    for (const payment of order.payments) {
      const ref = pageOrderOf(spec, payment);
      if (payment.provider !== spec.provider || ref === undefined) continue;
      if (payment.status === 'succeeded') continue;
      const { from, delays } = pollTimesOf(payment);
      const delay = delays[payment.polls ?? 0];
      if (delay === undefined) continue;
      found.push({ order, payment, ref, dueAt: from + delay });
    }
  }
  return found;
}

const MIN_REPOLL_MS = 5_000;

/**
 * The alarm task that polls a bank: `ask` returns the try's final state, or `undefined` while it's unfinished or the
 * bank couldn't say; either way the room hears of it (`kind: 'polled'`), so the poll count moves on. When each try was
 * last asked about is kept in memory, so a poll whose result can't be written never spins.
 */
export function pollTask(
  spec: PageSpec,
  name: string,
  command: string,
  ask: (
    host: AlarmHost,
    ref: string,
    poll: { readonly payment: PaymentDoc; readonly nowMs: number },
  ) => Promise<Outcome | undefined>,
): AlarmTask {
  const lastPolled = new WeakMap<RoomState, Map<PaymentId, number>>();
  const dueAt = (room: RoomState, poll: Poll): number => {
    const tried = lastPolled.get(room)?.get(poll.payment.id);
    return tried === undefined ? poll.dueAt : Math.max(poll.dueAt, tried + MIN_REPOLL_MS);
  };
  return {
    name,
    nextAt(host) {
      let next: number | undefined;
      for (const poll of polls(spec, host.room)) {
        const at = dueAt(host.room, poll);
        if (next === undefined || at < next) next = at;
      }
      return next;
    },
    async run(host, nowMs) {
      let tried = lastPolled.get(host.room);
      if (tried === undefined) {
        tried = new Map();
        lastPolled.set(host.room, tried);
      }
      for (const poll of polls(spec, host.room)) {
        if (dueAt(host.room, poll) > nowMs) continue;
        tried.set(poll.payment.id, nowMs);
        const outcome = await ask(host, poll.ref, { payment: poll.payment, nowMs });
        await host.system(command, {
          kind: 'polled',
          orderId: poll.order.id,
          paymentId: poll.payment.id,
          [spec.orderField]: poll.ref,
          ...(outcome === undefined ? {} : { outcome }),
        });
      }
    },
  };
}

/** The payment a bank's message names, which must carry that try's number. */
export function findAttempt(
  spec: PageSpec,
  doc: OrderDoc | undefined,
  paymentId: PaymentId,
  ref: string,
): { readonly doc: OrderDoc; readonly payment: PaymentDoc } {
  const payment = doc?.payments.find((candidate) => candidate.id === paymentId && pageOrderOf(spec, candidate) === ref);
  if (doc === undefined || payment === undefined) throw new ApiProblem('notFound');
  return { doc, payment };
}
