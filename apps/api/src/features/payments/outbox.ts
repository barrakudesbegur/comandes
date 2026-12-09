import { z } from 'zod';

import { OrderId as OrderIdSchema, PaymentId as PaymentIdSchema, RefundId as RefundIdSchema } from '@comandes/contract';
import type { PaymentId, RefundId } from '@comandes/domain';

import { toApiProblem } from '../../http/problem.ts';
import { PAYCOMET_ERRORS, PaycometApiError } from '../../integrations/paycomet/client.ts';
import type { PaycometStatus } from '../../integrations/paycomet/payments.ts';
import { REDSYS_CODES, RedsysApiError } from '../../integrations/redsys/client.ts';
import { type AlarmHost, type AlarmTask, alarmTasks } from '../../room/alarms.ts';
import { defineCommand } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, orders, type PaymentDoc, putOrder, type RefundDoc } from '../orders/store.ts';
import { paycometGateway, paymentsGateway, redsysGateway } from './gateway.ts';
import { OUTBOX_RETRY_DELAYS_MS } from './outbox-delays.ts';
import { applyStripeRefund } from './stripe.ts';

/**
 * The payments outbox (the `payments` alarm slot): the Stripe calls a command decided on but couldn't make inside
 * its transaction, carried out right after it commits.
 * - Stripe refunds, recorded `pending` without a Stripe id: `refund` with our `ref_` id as the idempotency key.
 * - PaymentIntents to cancel (an order cancelled or expired, a Tap to Pay abandoned): `cancelIntent`.
 * - PAYCOMET refunds (ADR 0015), recorded `pending`: PAYCOMET's `refund`, with the payment's authorization code.
 *   PAYCOMET has no idempotency key, so the room records that a refund is being tried (`paycometTried`) before the
 *   first call, and from then on asks `/info` whether it already went through before any other: a result that never
 *   landed (an eviction, a failed write) can't make it refund twice. A refund PAYCOMET refuses for good is marked
 *   failed at once.
 * - Redsys refunds (ADR 0017), recorded `pending`: Redsys's REST refund (type 3) on the payment's order number. Redsys
 *   has no idempotency key either, and refunds a repeat again after about 10 seconds, so it's PAYCOMET's rule with
 *   Redsys's query service (`redsysTried`, then `Monitor` before any other try). If the query is off after an unclear
 *   try, the refund is marked failed with a note to check Redsys's portal: never refunded blind.
 * Each outcome comes back as a system command (`payments.outboxResult`), so it's written and announced like any
 * other change. A failure is retried with backoff; after the last try the refund is marked failed (its money is
 * still owed back, and shows as such) and the cancel is dropped (a payment that still succeeds is refunded as
 * `overpaid`). Nothing about the outbox has a row of its own: what's due comes from the orders.
 */

interface RefundJob {
  readonly kind: 'refund';
  readonly order: OrderDoc;
  readonly refund: RefundDoc;
  readonly payment: PaymentDoc | undefined;
  readonly dueAt: number;
}

interface CancelJob {
  readonly kind: 'cancel';
  readonly order: OrderDoc;
  readonly payment: PaymentDoc;
  readonly dueAt: number;
}

interface PaycometRefundJob {
  readonly kind: 'paycometRefund';
  readonly order: OrderDoc;
  readonly refund: RefundDoc;
  readonly payment: PaymentDoc | undefined;
  readonly dueAt: number;
}

interface RedsysRefundJob {
  readonly kind: 'redsysRefund';
  readonly order: OrderDoc;
  readonly refund: RefundDoc;
  readonly payment: PaymentDoc | undefined;
  readonly dueAt: number;
}

type BankRefundJob = PaycometRefundJob | RedsysRefundJob;
type Job = RefundJob | CancelJob | BankRefundJob;

function jobs(room: RoomState, nowMs: number): Job[] {
  const found: Job[] = [];
  for (const order of orders(room).values()) {
    for (const refund of order.refunds) {
      if (refund.status !== 'pending') continue;
      const payment = order.payments.find((candidate) => candidate.id === refund.paymentId);
      if (refund.route === 'paycomet') {
        found.push({ kind: 'paycometRefund', order, refund, payment, dueAt: refund.retryAt ?? nowMs });
        continue;
      }
      if (refund.route === 'redsys') {
        found.push({ kind: 'redsysRefund', order, refund, payment, dueAt: refund.retryAt ?? nowMs });
        continue;
      }
      if (refund.route !== 'stripe' || refund.stripeRefundId !== undefined) continue;
      found.push({ kind: 'refund', order, refund, payment, dueAt: refund.retryAt ?? nowMs });
    }
    for (const payment of order.payments) {
      if (payment.stripeCancel !== 'pending' || payment.stripePaymentIntentId === undefined) continue;
      found.push({ kind: 'cancel', order, payment, dueAt: payment.retryAt ?? nowMs });
    }
  }
  return found;
}

function message(error: unknown): string {
  return toApiProblem(error)?.message ?? (error instanceof Error ? error.message : 'Stripe call failed');
}

/**
 * Whether the bank already made this refund: it lists more refunds of this amount than the order has done of it
 * through that bank. Only after a try whose outcome wasn't clear.
 */
export function alreadyRefunded(order: OrderDoc, refund: RefundDoc, refundedCents: readonly number[]): boolean {
  const atBank = refundedCents.filter((amount) => amount === refund.amountCents).length;
  const done = order.refunds.filter(
    (candidate) =>
      candidate.id !== refund.id &&
      candidate.paymentId === refund.paymentId &&
      candidate.route === refund.route &&
      candidate.status === 'succeeded' &&
      candidate.amountCents === refund.amountCents,
  ).length;
  return atBank > done;
}

/** The refund as the room has it now (an earlier job of this run may have changed its order), if still pending. */
function pendingNow(room: RoomState, job: BankRefundJob): { order: OrderDoc; refund: RefundDoc } | undefined {
  const order = findOrder(room, job.order.id);
  const refund = order?.refunds.find((candidate) => candidate.id === job.refund.id);
  return order === undefined || refund?.status !== 'pending' ? undefined : { order, refund };
}

async function runPaycometRefund(host: AlarmHost, job: PaycometRefundJob): Promise<void> {
  // Not the run's snapshot: two refunds of one amount on one payment must each be counted against PAYCOMET's.
  const now = pendingNow(host.room, job);
  if (now === undefined) return;
  const { order, refund } = now;
  const payment = order.payments.find((candidate) => candidate.id === refund.paymentId);
  const retry = (error: string, final = false) =>
    host.system('payments.outboxResult', {
      kind: 'refundRetry',
      orderId: order.id,
      refundId: refund.id,
      error,
      ...(final ? { final: true } : {}),
    });
  const done = () =>
    host.system('payments.outboxResult', { kind: 'paycometRefund', orderId: order.id, refundId: refund.id });
  const gateway = paycometGateway(host.env, host.config);
  if (gateway === undefined) return retry('PAYCOMET is off');
  const ref = payment?.paycometOrder;
  if (ref === undefined) return retry('The payment has no PAYCOMET reference', true);
  let authCode = payment?.authCode;
  const tried = refund.paycometTried === true || (refund.attempts ?? 0) > 0;
  if (authCode === undefined || tried) {
    let status: PaycometStatus;
    try {
      status = await gateway.info(ref);
    } catch (error) {
      return retry(`PAYCOMET couldn’t say whether it was refunded: ${message(error)}`);
    }
    if (tried && alreadyRefunded(order, refund, status.refundedCents)) return done();
    authCode ??= status.authCode;
  }
  if (authCode === undefined) return retry('PAYCOMET has no authorization code for the payment');
  if (!tried) {
    await host.system('payments.outboxResult', { kind: 'paycometRefundTried', orderId: order.id, refundId: refund.id });
    // Only once that's written: whatever happens to this call's result, the next try asks PAYCOMET first.
    if (pendingNow(host.room, job)?.refund.paycometTried !== true) return;
  }
  try {
    await gateway.refund({ ref, amountCents: refund.amountCents, authCode });
  } catch (error) {
    const refused = error instanceof PaycometApiError && error.is(PAYCOMET_ERRORS.refundRefused);
    return retry(`PAYCOMET refused the refund: ${message(error)}`, refused);
  }
  return done();
}

async function runRedsysRefund(host: AlarmHost, job: RedsysRefundJob): Promise<void> {
  // Not the run's snapshot: two refunds of one amount on one payment must each be counted against Redsys's.
  const now = pendingNow(host.room, job);
  if (now === undefined) return;
  const { order, refund } = now;
  const payment = order.payments.find((candidate) => candidate.id === refund.paymentId);
  const retry = (error: string, final = false) =>
    host.system('payments.outboxResult', {
      kind: 'refundRetry',
      orderId: order.id,
      refundId: refund.id,
      error,
      ...(final ? { final: true } : {}),
    });
  const done = () =>
    host.system('payments.outboxResult', { kind: 'redsysRefund', orderId: order.id, refundId: refund.id });
  const gateway = redsysGateway(host.env, host.config);
  if (gateway === undefined) return retry('Redsys is off');
  const redsysOrder = payment?.redsysOrder;
  if (redsysOrder === undefined) return retry('The payment has no Redsys order number', true);
  const tried = refund.redsysTried === true || (refund.attempts ?? 0) > 0;
  if (tried) {
    let refundedCents: readonly number[];
    try {
      refundedCents = (await gateway.status(redsysOrder)).refundedCents;
    } catch (error) {
      if (error instanceof RedsysApiError && error.code === REDSYS_CODES.queryOff) {
        return retry(
          'Redsys’s query service is off, so whether it was refunded can’t be told: comprova-ho al portal de Redsys ' +
            'abans de tornar-ho a fer.',
          true,
        );
      }
      return retry(`Redsys couldn’t say whether it was refunded: ${message(error)}`);
    }
    if (alreadyRefunded(order, refund, refundedCents)) return done();
  } else {
    await host.system('payments.outboxResult', { kind: 'redsysRefundTried', orderId: order.id, refundId: refund.id });
    // Only once that's written: whatever happens to this call's result, the next try asks Redsys first.
    if (pendingNow(host.room, job)?.refund.redsysTried !== true) return;
  }
  try {
    await gateway.refund({ order: redsysOrder, amountCents: refund.amountCents });
  } catch (error) {
    const refused =
      error instanceof RedsysApiError &&
      error.code !== undefined &&
      REDSYS_CODES.refundRefused.some((code) => code === error.code);
    return retry(`Redsys refused the refund: ${message(error)}`, refused);
  }
  return done();
}

async function runJob(host: AlarmHost, job: Job): Promise<void> {
  if (job.kind === 'paycometRefund') {
    await runPaycometRefund(host, job);
    return;
  }
  if (job.kind === 'redsysRefund') {
    await runRedsysRefund(host, job);
    return;
  }
  const gateway = paymentsGateway(host.env, host.config);
  if (job.kind === 'refund') {
    const paymentIntentId = job.payment?.stripePaymentIntentId;
    if (gateway === undefined || paymentIntentId === undefined) {
      await host.system('payments.outboxResult', {
        kind: 'refundRetry',
        orderId: job.order.id,
        refundId: job.refund.id,
        error: gateway === undefined ? 'Stripe is off' : 'The payment has no PaymentIntent',
        final: paymentIntentId === undefined,
      });
      return;
    }
    try {
      const result = await gateway.refund({
        eventId: host.room.eventId,
        orderId: job.order.id,
        refundId: job.refund.id,
        paymentIntentId,
        amountCents: job.refund.amountCents,
        reason: job.refund.reason,
        idempotencyKey: job.refund.id,
      });
      await host.system('payments.outboxResult', {
        kind: 'refund',
        orderId: job.order.id,
        refundId: job.refund.id,
        stripeRefundId: result.id,
        status: result.status,
        ...(result.failureReason === undefined ? {} : { failureReason: result.failureReason }),
      });
    } catch (error) {
      await host.system('payments.outboxResult', {
        kind: 'refundRetry',
        orderId: job.order.id,
        refundId: job.refund.id,
        error: message(error),
      });
    }
    return;
  }
  const paymentIntentId = job.payment.stripePaymentIntentId;
  if (gateway === undefined || paymentIntentId === undefined) {
    await host.system('payments.outboxResult', {
      kind: 'cancelRetry',
      orderId: job.order.id,
      paymentId: job.payment.id,
      error: 'Stripe is off',
    });
    return;
  }
  try {
    const outcome = await gateway.cancelIntent(paymentIntentId, `${job.payment.id}:cancel`);
    await host.system('payments.outboxResult', {
      kind: 'cancel',
      orderId: job.order.id,
      paymentId: job.payment.id,
      outcome,
    });
  } catch (error) {
    await host.system('payments.outboxResult', {
      kind: 'cancelRetry',
      orderId: job.order.id,
      paymentId: job.payment.id,
      error: message(error),
    });
  }
}

/**
 * When each job was last tried, in memory: if recording an outcome ever failed, the job would stay due and the alarm
 * would spin. A job is tried at most every few seconds whatever the rows say (a lost entry only delays a retry).
 */
const lastTried = new WeakMap<RoomState, Map<string, number>>();
const MIN_RETRY_MS = 5_000;

function jobKey(job: Job): string {
  return job.kind === 'cancel' ? `${job.payment.id}:cancel` : job.refund.id;
}

function dueAt(room: RoomState, job: Job): number {
  const tried = lastTried.get(room)?.get(jobKey(job));
  return tried === undefined ? job.dueAt : Math.max(job.dueAt, tried + MIN_RETRY_MS);
}

const paymentsTask: AlarmTask = {
  name: 'payments',
  nextAt(host, nowMs) {
    let next: number | undefined;
    for (const job of jobs(host.room, nowMs)) {
      const at = dueAt(host.room, job);
      if (next === undefined || at < next) next = at;
    }
    return next;
  },
  async run(host, nowMs) {
    let tried = lastTried.get(host.room);
    if (tried === undefined) {
      tried = new Map();
      lastTried.set(host.room, tried);
    }
    for (const job of jobs(host.room, nowMs)) {
      if (dueAt(host.room, job) > nowMs) continue;
      tried.set(jobKey(job), nowMs);
      await runJob(host, job);
    }
  },
};
alarmTasks.payments = paymentsTask;

function retryAt(nowMs: number, attempts: number): number | undefined {
  const delay = OUTBOX_RETRY_DELAYS_MS[attempts - 1];
  return delay === undefined ? undefined : nowMs + delay;
}

function replaceRefund(doc: OrderDoc, refund: RefundDoc): OrderDoc {
  return { ...doc, refunds: doc.refunds.map((candidate) => (candidate.id === refund.id ? refund : candidate)) };
}

function replacePayment(doc: OrderDoc, payment: PaymentDoc): OrderDoc {
  return { ...doc, payments: doc.payments.map((candidate) => (candidate.id === payment.id ? payment : candidate)) };
}

/** The outbox's results, written as the system. Stale ones (the webhook got there first) change nothing. */
export const outboxResult = defineCommand({
  input: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('refund'),
      orderId: OrderIdSchema,
      refundId: RefundIdSchema,
      stripeRefundId: z.string().min(1),
      status: z.enum(['pending', 'succeeded', 'failed', 'canceled', 'requires_action']),
      failureReason: z.string().exactOptional(),
    }),
    z.object({
      kind: z.literal('refundRetry'),
      orderId: OrderIdSchema,
      refundId: RefundIdSchema,
      error: z.string(),
      final: z.boolean().exactOptional(),
    }),
    z.object({
      kind: z.literal('cancel'),
      orderId: OrderIdSchema,
      paymentId: PaymentIdSchema,
      outcome: z.enum(['canceled', 'alreadySucceeded', 'gone']),
    }),
    z.object({ kind: z.literal('cancelRetry'), orderId: OrderIdSchema, paymentId: PaymentIdSchema, error: z.string() }),
    /** A PAYCOMET refund went through (its answer, or `/info` after an unclear try). */
    z.object({ kind: z.literal('paycometRefund'), orderId: OrderIdSchema, refundId: RefundIdSchema }),
    /** A PAYCOMET refund is about to be asked for, for the first time. */
    z.object({ kind: z.literal('paycometRefundTried'), orderId: OrderIdSchema, refundId: RefundIdSchema }),
    /** A Redsys refund went through (its `0900`, or the query after an unclear try). */
    z.object({ kind: z.literal('redsysRefund'), orderId: OrderIdSchema, refundId: RefundIdSchema }),
    /** A Redsys refund is about to be asked for, for the first time. */
    z.object({ kind: z.literal('redsysRefundTried'), orderId: OrderIdSchema, refundId: RefundIdSchema }),
  ]),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    if (doc === undefined) return { changed: false };
    switch (input.kind) {
      case 'refund':
      case 'refundRetry': {
        const refund = refundById(doc, input.refundId);
        if (refund?.status !== 'pending' || refund.stripeRefundId !== undefined) return { changed: false };
        if (input.kind === 'refund') {
          const status =
            input.status === 'succeeded'
              ? 'succeeded'
              : input.status === 'failed' || input.status === 'canceled'
                ? 'failed'
                : 'pending';
          applyStripeRefund(
            ctx,
            doc,
            refund,
            {
              stripeRefundId: input.stripeRefundId,
              status,
              ...(input.failureReason === undefined ? {} : { failureReason: input.failureReason }),
            },
            'refund.stripe',
          );
          return { changed: true };
        }
        const attempts = (refund.attempts ?? 0) + 1;
        const next = input.final === true ? undefined : retryAt(ctx.nowMs, attempts);
        if (next === undefined) {
          const { retryAt: _retryAt, ...rest } = refund;
          const failed: RefundDoc = { ...rest, status: 'failed', attempts, failureReason: input.error };
          commitOrder(ctx, {
            before: doc,
            after: replaceRefund(doc, failed),
            types: ['refund.updated'],
            action: `refund.${refund.route}.failed`,
          });
          return { changed: true };
        }
        putOrder(ctx.room, replaceRefund(doc, { ...refund, attempts, retryAt: next }));
        return { changed: true };
      }
      case 'paycometRefundTried': {
        const refund = refundById(doc, input.refundId);
        if (refund?.status !== 'pending' || refund.paycometTried === true) return { changed: false };
        putOrder(ctx.room, replaceRefund(doc, { ...refund, paycometTried: true }));
        return { changed: true };
      }
      case 'paycometRefund': {
        const refund = refundById(doc, input.refundId);
        if (refund?.status !== 'pending') return { changed: false };
        applyStripeRefund(ctx, doc, refund, { status: 'succeeded' }, 'refund.paycomet');
        return { changed: true };
      }
      case 'redsysRefundTried': {
        const refund = refundById(doc, input.refundId);
        if (refund?.status !== 'pending' || refund.redsysTried === true) return { changed: false };
        putOrder(ctx.room, replaceRefund(doc, { ...refund, redsysTried: true }));
        return { changed: true };
      }
      case 'redsysRefund': {
        const refund = refundById(doc, input.refundId);
        if (refund?.status !== 'pending') return { changed: false };
        applyStripeRefund(ctx, doc, refund, { status: 'succeeded' }, 'refund.redsys');
        return { changed: true };
      }
      case 'cancel':
      case 'cancelRetry': {
        const payment = paymentById(doc, input.paymentId);
        if (payment?.stripeCancel !== 'pending') return { changed: false };
        if (input.kind === 'cancel') {
          const { retryAt: _retryAt, ...rest } = payment;
          putOrder(ctx.room, replacePayment(doc, { ...rest, stripeCancel: 'done' }));
          return { changed: true };
        }
        const attempts = (payment.attempts ?? 0) + 1;
        const next = retryAt(ctx.nowMs, attempts);
        const { retryAt: _retryAt, ...rest } = payment;
        putOrder(
          ctx.room,
          replacePayment(
            doc,
            next === undefined ? { ...rest, attempts, stripeCancel: 'done' } : { ...rest, attempts, retryAt: next },
          ),
        );
        return { changed: true };
      }
    }
  },
});

function refundById(doc: OrderDoc, id: RefundId): RefundDoc | undefined {
  return doc.refunds.find((refund) => refund.id === id);
}

function paymentById(doc: OrderDoc, id: PaymentId): PaymentDoc | undefined {
  return doc.payments.find((payment) => payment.id === id);
}
