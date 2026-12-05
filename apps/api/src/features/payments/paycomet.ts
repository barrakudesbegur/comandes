import { z } from 'zod';

import { OrderId as OrderIdSchema, PaymentId as PaymentIdSchema, type PaymentRedirect } from '@comandes/contract';
import { type Cents, cents, formatEur, type OrderId, type PaymentId } from '@comandes/domain';

import { newId, sha256Hex } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { toPaycometProblem } from '../../integrations/paycomet/client.ts';
import { outcomeOf, type PaycometPayments } from '../../integrations/paycomet/payments.ts';
import { deleteRef, insertRef, newRef } from '../../integrations/paycomet/refs.ts';
import { type AlarmHost, type AlarmTask, alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand, type PrepareContext } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import type { RoomCaller } from '../../room/types.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, orders, type PaymentDoc, putOrder, type RefundDoc } from '../orders/store.ts';
import { ms, opt } from '../orders/util.ts';
import { paycometGateway, stripeOnlineAvailable } from './gateway.ts';
import { commitSucceededPayment } from './settle.ts';

/**
 * Paying on PAYCOMET's page (ADR 0015), in the room:
 * - which provider a request for PAYCOMET gets (`requirePaycomet`): the event's must be PAYCOMET and PAYCOMET must be
 *   set up; otherwise `paymentProviderChanged` sends the app to Stripe, or `featureDisabled` when Stripe is off too;
 * - an attempt (`startAttempt`, in a command's `prepare`): a fresh reference in D1, then PAYCOMET's page for it. If
 *   PAYCOMET can't make one, nothing is created and Stripe takes it (`paymentProviderChanged`, `unavailable`), or
 *   `paymentProviderUnavailable` when Stripe is off;
 * - what PAYCOMET says (`payments.paycometUpdated`, as the system): its notification, the customer's return, and the
 *   alarm's polling (`paycometPolls`: about 30 s, 2, 5, 15 and 30 min after the attempt, for one that never hears).
 *
 * PAYCOMET can't cancel a page it made. A new try supersedes the old one here only. A success always counts, even
 * for a try superseded or an order expired: the racing-payments rule (`commitSucceededPayment`) refunds whatever goes
 * beyond what the order owes, as `overpaid` (all of it for an expired or cancelled order, which owes nothing).
 */

/** How long a new attempt's page is handed out, unless its order expires first. */
export const PAYCOMET_ATTEMPT_TTL_MS = 15 * 60 * 1000;
/** A page about to expire isn't handed out again: a new one is made. */
export const REUSE_MARGIN_MS = 2 * 60 * 1000;
/** When the alarm asks PAYCOMET about an attempt it hasn't heard of, after the attempt was made. */
export const PAYCOMET_POLL_DELAYS_MS: readonly number[] = [30_000, 2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];

export interface PaycometAttempt {
  readonly paymentId: PaymentId;
  readonly ref: string;
  readonly url: string;
  readonly amountCents: Cents;
  readonly returnHash: string;
}

export type RedirectView = z.output<typeof PaymentRedirect>;

function providerChanged(reason: 'switched' | 'unavailable'): ApiProblem {
  return new ApiProblem('paymentProviderChanged', { provider: 'stripe', reason });
}

/**
 * The PAYCOMET calls for a request that asked for PAYCOMET, or the problem that sends it elsewhere. A request for
 * Stripe never comes here: it's taken while Stripe is set up, whatever the event's provider.
 */
export function requirePaycomet(ctx: Pick<PrepareContext, 'room' | 'env' | 'config'>): PaycometPayments {
  const fallback = (reason: 'switched' | 'unavailable'): ApiProblem =>
    stripeOnlineAvailable(ctx.config)
      ? providerChanged(reason)
      : new ApiProblem('featureDisabled', { feature: 'onlinePayments' });
  if ((ctx.room.event.onlinePaymentProvider ?? 'stripe') !== 'paycomet') throw fallback('switched');
  const gateway = paycometGateway(ctx.env, ctx.config);
  if (gateway === undefined) throw fallback('unavailable');
  return gateway;
}

function callerIp(caller: RoomCaller): string {
  switch (caller.kind) {
    case 'customer':
    case 'client':
      return caller.ip;
    case 'pay':
      return caller.ip ?? '127.0.0.1';
    case 'member':
    case 'secret':
    case 'system':
      return '127.0.0.1';
  }
}

/** Where comandes' customer app shows an order: the default return from PAYCOMET's page. */
export function orderPageUrl(publicOrigin: string, slug: string, orderId: OrderId): string {
  return `${publicOrigin}/${slug}/comanda/${orderId}`;
}

/** What PAYCOMET's page and panel show for an attempt. */
export function attemptDescription(room: RoomState, number: number | undefined): string {
  return `${room.event.name} · comanda${number === undefined ? '' : ` ${String(number)}`}`;
}

/**
 * Makes an attempt: its reference in D1 first (so its notification always finds the event), then PAYCOMET's page.
 * A refusal deletes the reference and becomes the fallback (see the module comment).
 */
export async function startAttempt(
  ctx: PrepareContext,
  gateway: PaycometPayments,
  input: {
    readonly orderId: OrderId;
    readonly paymentId: PaymentId;
    readonly amountCents: Cents;
    readonly returnUrl: string;
    readonly description: string;
  },
): Promise<PaycometAttempt> {
  const ref = newRef();
  const returnHash = await sha256Hex(input.returnUrl);
  await insertRef(ctx.env.DB, ctx.config.sessionPepper, {
    ref,
    eventId: ctx.room.eventId,
    orderId: input.orderId,
    paymentId: input.paymentId,
    amountCents: input.amountCents,
    returnUrl: input.returnUrl,
    createdAt: ctx.now,
  });
  try {
    const form = await gateway.createForm({
      ref,
      amountCents: input.amountCents,
      description: input.description,
      // The event, as the customer remembers it, on their bank statement (25 plain characters).
      merchantDescriptor: ctx.room.event.name,
      originalIp: callerIp(ctx.caller),
      returnUrl: `${ctx.config.publicOrigin}/v1/paycomet/return/${ref}`,
    });
    return { paymentId: input.paymentId, ref, url: form.url, amountCents: input.amountCents, returnHash };
  } catch (error) {
    await deleteRef(ctx.env.DB, ref).catch((cleanup: unknown) => {
      console.warn('A PAYCOMET reference PAYCOMET refused couldn’t be deleted', { ref, cleanup });
    });
    const problem = toPaycometProblem(error);
    if (problem.code === 'amountTooLow') throw problem;
    throw stripeOnlineAvailable(ctx.config) ? providerChanged('unavailable') : problem;
  }
}

/** Until when an attempt's page is handed out: about 15 minutes, never past its order's expiry. */
export function attemptExpiry(doc: Pick<OrderDoc, 'status' | 'expiresAt'>, nowMs: number): string {
  const ttl = nowMs + PAYCOMET_ATTEMPT_TTL_MS;
  const order = doc.status === 'awaitingPayment' && doc.expiresAt !== undefined ? ms(doc.expiresAt) : undefined;
  return new Date(order === undefined ? ttl : Math.min(ttl, order)).toISOString();
}

/** The pending payment a new attempt records. */
export function attemptPayment(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  attempt: PaycometAttempt,
  viaPayLink: boolean,
): PaymentDoc {
  return {
    id: attempt.paymentId,
    orderId: doc.id,
    method: 'customerPhone',
    provider: 'paycomet',
    amountCents: attempt.amountCents,
    status: 'pending',
    createdAt: ctx.now,
    paycometOrder: attempt.ref,
    redirectUrl: attempt.url,
    expiresAt: attemptExpiry(doc, ctx.nowMs),
    returnHash: attempt.returnHash,
    ...(viaPayLink ? { viaPayLink: true } : {}),
  };
}

/** `PaymentRedirect`, for an attempt that has its page. */
export function redirectView(payment: PaymentDoc): RedirectView {
  if (payment.redirectUrl === undefined || payment.expiresAt === undefined) {
    throw new Error(`Payment ${payment.id} has no PAYCOMET page`);
  }
  return {
    provider: 'paycomet',
    paymentId: payment.id,
    url: payment.redirectUrl,
    amountCents: payment.amountCents,
    currency: 'eur',
    expiresAt: payment.expiresAt,
  };
}

/** A pending PAYCOMET attempt to hand out again: same amount and return place, not expiring, nobody came back from it. */
export function reusableAttempt(
  doc: OrderDoc,
  amountCents: Cents,
  returnHash: string,
  nowMs: number,
): PaymentDoc | undefined {
  return doc.payments.find(
    (payment) =>
      payment.method === 'customerPhone' &&
      payment.provider === 'paycomet' &&
      payment.status === 'pending' &&
      payment.amountCents === amountCents &&
      payment.redirectUrl !== undefined &&
      payment.expiresAt !== undefined &&
      ms(payment.expiresAt) - nowMs > REUSE_MARGIN_MS &&
      payment.returned === undefined &&
      payment.returnHash === returnHash,
  );
}

// What PAYCOMET says -------------------------------------------------------------------------------------------------

const Where = {
  orderId: OrderIdSchema,
  paymentId: PaymentIdSchema,
  /** The reference: it must be the payment's own, so nothing else can name our payment. */
  paycometOrder: z.string().min(1).max(20),
};

const Outcome = z.object({
  response: z.enum(['OK', 'KO']),
  amountCents: z.int().min(0).exactOptional(),
  /** ISO 4217 as PAYCOMET sends it (`EUR`). */
  currency: z.string().max(10).exactOptional(),
  authCode: z.string().max(64).exactOptional(),
  failureReason: z.string().max(500).exactOptional(),
});
type Outcome = z.output<typeof Outcome>;

function withPayment(doc: OrderDoc, payment: PaymentDoc): OrderDoc {
  return { ...doc, payments: doc.payments.map((candidate) => (candidate.id === payment.id ? payment : candidate)) };
}

function withRefund(doc: OrderDoc, refund: RefundDoc): OrderDoc {
  return { ...doc, refunds: doc.refunds.map((candidate) => (candidate.id === refund.id ? refund : candidate)) };
}

/**
 * Applies a final state to an attempt, with `extra` (bookkeeping: `returned`, `polls`) written either way. `OK` always
 * wins (a card refused, then another paid on the same page), and pays even a cancelled attempt; `KO` only fails one
 * still pending. Returns whether the payment's state changed; a success for another amount throws `conflict`.
 */
function applyOutcome(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  payment: PaymentDoc,
  outcome: Outcome | undefined,
  extra: Partial<Pick<PaymentDoc, 'returned' | 'polls'>>,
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
        `PAYCOMET ${payment.paycometOrder ?? ''} was paid ${String(outcome.amountCents ?? '?')} ${currency}, not the ` +
        `payment's ${String(payment.amountCents)} EUR.`;
      if (source === 'notification') throw new ApiProblem('conflict', {}, message);
      console.error(message);
      return bookkeeping();
    }
    const { failureReason: _failureReason, ...rest } = payment;
    const succeeded: PaymentDoc = {
      ...rest,
      ...extra,
      status: 'succeeded',
      succeededAt: ctx.now,
      ...opt('authCode', outcome.authCode ?? payment.authCode),
    };
    commitSucceededPayment(
      ctx,
      doc,
      withPayment(doc, succeeded),
      payment.id,
      ['payment.updated'],
      'payment.paycomet.succeeded',
    );
    return true;
  }
  if (payment.status !== 'pending') return bookkeeping();
  const failed: PaymentDoc = {
    ...payment,
    ...extra,
    status: 'failed',
    failureReason: outcome.failureReason ?? 'PAYCOMET refused the payment',
  };
  commitOrder(ctx, {
    before: doc,
    after: withPayment(doc, failed),
    types: ['payment.updated'],
    action: 'payment.paycomet.failed',
  });
  return true;
}

/**
 * A refund PAYCOMET notified (TransactionType 2): the first of ours for this payment and amount it hasn't matched yet
 * (pending: it went through; done: noted), or else one made in PAYCOMET's panel, recorded so the money adds up.
 */
function applyRefund(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  payment: PaymentDoc,
  input: { readonly response: 'OK' | 'KO'; readonly amountCents: number },
): boolean {
  if (input.response !== 'OK' || input.amountCents <= 0) return false;
  const ours = doc.refunds.find(
    (refund) =>
      refund.paymentId === payment.id &&
      refund.route === 'paycomet' &&
      refund.amountCents === input.amountCents &&
      refund.status !== 'failed' &&
      refund.paycometNotified !== true,
  );
  if (ours !== undefined) {
    if (ours.status === 'succeeded') {
      putOrder(ctx.room, withRefund(doc, { ...ours, paycometNotified: true }));
      return false;
    }
    const { retryAt: _retryAt, ...rest } = ours;
    const done: RefundDoc = { ...rest, status: 'succeeded', succeededAt: ctx.now, paycometNotified: true };
    commitOrder(ctx, {
      before: doc,
      after: withRefund(doc, done),
      types: ['refund.updated'],
      action: 'refund.paycomet',
    });
    return true;
  }
  const recorded: RefundDoc = {
    id: newId('refund'),
    orderId: doc.id,
    paymentId: payment.id,
    method: payment.method,
    route: 'paycomet',
    amountCents: cents(input.amountCents),
    status: 'succeeded',
    lineIds: [],
    reason: 'other',
    note: 'Fet al panell de PAYCOMET',
    createdAt: ctx.now,
    succeededAt: ctx.now,
    paycometNotified: true,
  };
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, refunds: [...doc.refunds, recorded] },
    types: ['refund.created'],
    action: 'refund.paycometPanel',
  });
  return true;
}

/** How many of the poll times have passed for an attempt made at `createdAt`. */
function pollsDue(createdAt: string, nowMs: number): number {
  const age = nowMs - ms(createdAt);
  return PAYCOMET_POLL_DELAYS_MS.filter((delay) => delay <= age).length;
}

export const paycometUpdated = defineCommand({
  input: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('authorization'), ...Where, ...Outcome.shape }),
    z.object({ kind: z.literal('refund'), ...Where, response: z.enum(['OK', 'KO']), amountCents: z.int().min(0) }),
    z.object({
      kind: z.literal('chargeback'),
      ...Where,
      amountCents: z.int().min(0),
      /** PAYCOMET's `BankDateTime`, as it sent it. */
      at: z.string().max(40).exactOptional(),
    }),
    /** The customer came back from the page; with `/info`'s answer when it was final. */
    z.object({ kind: z.literal('returned'), ...Where, result: z.enum(['ok', 'ko']), outcome: Outcome.exactOptional() }),
    /** The alarm asked `/info`; with its answer when it was final. */
    z.object({ kind: z.literal('polled'), ...Where, outcome: Outcome.exactOptional() }),
  ]),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    const payment = doc?.payments.find(
      (candidate) => candidate.id === input.paymentId && candidate.paycometOrder === input.paycometOrder,
    );
    if (doc === undefined || payment === undefined) throw new ApiProblem('notFound');
    switch (input.kind) {
      case 'authorization': {
        const { kind: _kind, orderId: _orderId, paymentId: _paymentId, paycometOrder: _ref, ...outcome } = input;
        return { changed: applyOutcome(ctx, doc, payment, outcome, {}, 'notification') };
      }
      case 'returned': {
        const extra = payment.status === 'pending' && payment.returned === undefined ? { returned: input.result } : {};
        return { changed: applyOutcome(ctx, doc, payment, input.outcome, extra, 'return') };
      }
      case 'polled': {
        const polls = Math.max((payment.polls ?? 0) + 1, pollsDue(payment.createdAt, ctx.nowMs));
        return { changed: applyOutcome(ctx, doc, payment, input.outcome, { polls }, 'poll') };
      }
      case 'refund':
        return { changed: applyRefund(ctx, doc, payment, input) };
      case 'chargeback': {
        const at = input.at ?? ctx.now;
        if (payment.chargebacks?.some((chargeback) => chargeback.at === at) === true) return { changed: false };
        console.warn('PAYCOMET chargeback', {
          eventId: ctx.room.eventId,
          orderId: doc.id,
          paymentId: payment.id,
          amountCents: input.amountCents,
        });
        const after = withPayment(doc, {
          ...payment,
          chargebacks: [...(payment.chargebacks ?? []), { amountCents: input.amountCents, at }],
        });
        commitOrder(ctx, {
          before: doc,
          after,
          types: ['payment.updated'],
          action: 'payment.paycomet.chargeback',
          reason:
            `Retrocessió (chargeback) de ${formatEur(cents(input.amountCents))} al banc: ` +
            'revisa-la al panell de PAYCOMET.',
        });
        return { changed: true };
      }
    }
  },
});

// Polling -----------------------------------------------------------------------------------------------------------

interface Poll {
  readonly order: OrderDoc;
  readonly payment: PaymentDoc;
  readonly ref: string;
  readonly dueAt: number;
}

/**
 * The attempts to ask about: PAYCOMET's, not yet succeeded here, with poll times left. A cancelled one may still be
 * paid on its page, and so may a failed one: a card refused, then another paid on the same page, whose notification
 * may be lost (an `OK` wins over a `KO`). One poll catches up every time already passed.
 */
function polls(room: RoomState): Poll[] {
  const found: Poll[] = [];
  for (const order of orders(room).values()) {
    for (const payment of order.payments) {
      if (payment.provider !== 'paycomet' || payment.paycometOrder === undefined) continue;
      if (payment.status === 'succeeded') continue;
      const delay = PAYCOMET_POLL_DELAYS_MS[payment.polls ?? 0];
      if (delay === undefined) continue;
      found.push({ order, payment, ref: payment.paycometOrder, dueAt: ms(payment.createdAt) + delay });
    }
  }
  return found;
}

/** When each attempt was last asked about, in memory, so a poll whose result can't be written never spins. */
const lastPolled = new WeakMap<RoomState, Map<PaymentId, number>>();
const MIN_REPOLL_MS = 5_000;

function dueAt(room: RoomState, poll: Poll): number {
  const tried = lastPolled.get(room)?.get(poll.payment.id);
  return tried === undefined ? poll.dueAt : Math.max(poll.dueAt, tried + MIN_REPOLL_MS);
}

async function runPoll(host: AlarmHost, poll: Poll): Promise<void> {
  const gateway = paycometGateway(host.env, host.config);
  let outcome: Outcome | undefined;
  if (gateway !== undefined) {
    try {
      const status = await gateway.info(poll.ref);
      outcome = outcomeOf(status);
    } catch (error) {
      console.warn('PAYCOMET /info failed while polling', { ref: poll.ref, error });
    }
  }
  await host.system('payments.paycometUpdated', {
    kind: 'polled',
    orderId: poll.order.id,
    paymentId: poll.payment.id,
    paycometOrder: poll.ref,
    ...(outcome === undefined ? {} : { outcome }),
  });
}

const paycometPollsTask: AlarmTask = {
  name: 'paycometPolls',
  nextAt(host) {
    let next: number | undefined;
    for (const poll of polls(host.room)) {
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
    for (const poll of polls(host.room)) {
      if (dueAt(host.room, poll) > nowMs) continue;
      tried.set(poll.payment.id, nowMs);
      await runPoll(host, poll);
    }
  },
};
alarmTasks.paycometPolls = paycometPollsTask;
