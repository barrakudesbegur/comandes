import { z } from 'zod';

import { OrderId as OrderIdSchema, PaymentId as PaymentIdSchema, RefundId as RefundIdSchema } from '@comandes/contract';
import type { PaymentId, RefundId } from '@comandes/domain';

import { toApiProblem } from '../../http/problem.ts';
import { type AlarmHost, type AlarmTask, alarmTasks } from '../../room/alarms.ts';
import { defineCommand } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, orders, type PaymentDoc, putOrder, type RefundDoc } from '../orders/store.ts';
import { paymentsGateway } from './gateway.ts';
import { applyStripeRefund } from './stripe.ts';

/**
 * The payments outbox (the `payments` alarm slot): the Stripe calls a command decided on but couldn't make inside
 * its transaction, carried out right after it commits.
 * - Stripe refunds, recorded `pending` without a Stripe id: `refund` with our `ref_` id as the idempotency key.
 * - PaymentIntents to cancel (an order cancelled or expired, a Tap to Pay abandoned): `cancelIntent`.
 * Each outcome comes back as a system command (`payments.outboxResult`), so it's written and announced like any
 * other change. A failure is retried with backoff; after the last try the refund is marked failed (its money is
 * still owed back, and shows as such) and the cancel is dropped (a payment that still succeeds is refunded as
 * `overpaid`). Nothing about the outbox has a row of its own: what's due comes from the orders.
 */

/** Delays after each failed attempt; after the last one it gives up. */
export const OUTBOX_RETRY_DELAYS_MS: readonly number[] = [
  5_000,
  30_000,
  2 * 60_000,
  10 * 60_000,
  30 * 60_000,
  60 * 60_000,
  2 * 60 * 60_000,
  4 * 60 * 60_000,
];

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

type Job = RefundJob | CancelJob;

function jobs(room: RoomState, nowMs: number): Job[] {
  const found: Job[] = [];
  for (const order of orders(room).values()) {
    for (const refund of order.refunds) {
      if (refund.route !== 'stripe' || refund.status !== 'pending' || refund.stripeRefundId !== undefined) continue;
      const payment = order.payments.find((candidate) => candidate.id === refund.paymentId);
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

async function runJob(host: AlarmHost, job: Job): Promise<void> {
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
  return job.kind === 'refund' ? job.refund.id : `${job.payment.id}:cancel`;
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
            action: 'refund.stripe.failed',
          });
          return { changed: true };
        }
        putOrder(ctx.room, replaceRefund(doc, { ...refund, attempts, retryAt: next }));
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
