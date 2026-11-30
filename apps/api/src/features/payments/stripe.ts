import { z } from 'zod';

import {
  OrderId as OrderIdSchema,
  PaymentId as PaymentIdSchema,
  RefundId as RefundIdSchema,
  Timestamp,
  UnmatchedPayment,
} from '@comandes/contract';
import { checkNewPayment, cents } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import { targetOrder } from '../orders/commands.ts';
import { commitOrder } from '../orders/emit.ts';
import {
  decisionMoney,
  findOrder,
  type OrderDoc,
  orderByIntent,
  orderByRefund,
  orders,
  orderView,
  type PaymentDoc,
  putOrder,
  type RefundDoc,
} from '../orders/store.ts';
import { opt } from '../orders/util.ts';
import { payableOrder } from './commands.ts';
import { commitSucceededPayment } from './settle.ts';

/**
 * What Stripe tells us, through W3's webhook route (`integrations/stripe`), which calls these room commands as the
 * system with the Stripe event id as the Idempotency-Key. Stripe delivers at least once and out of order, so each
 * one is a no-op when the state is already there:
 * - `payments.stripeIntentUpdated`: a PaymentIntent of ours succeeded, failed or was cancelled;
 * - `payments.stripeRefundUpdated`: a refund's status (ours, or one made in Stripe's dashboard);
 * - `payments.terminalAppPayment`: a card payment taken in Stripe's own Terminal app: matched to an open order by the
 *   number typed in its note, or kept as an unmatched payment for a manager to attach.
 */

/**
 * The payment this PaymentIntent is: only the intent comandes created and recorded. The Stripe account is shared
 * with quina, so an intent's metadata proves nothing: another key on the account could name our order and payment.
 */
function paymentOf(doc: OrderDoc, paymentId: string | undefined, paymentIntentId: string): PaymentDoc | undefined {
  return doc.payments.find(
    (payment) =>
      payment.stripePaymentIntentId === paymentIntentId && (paymentId === undefined || payment.id === paymentId),
  );
}

function withPayment(doc: OrderDoc, payment: PaymentDoc): OrderDoc {
  return { ...doc, payments: doc.payments.map((candidate) => (candidate.id === payment.id ? payment : candidate)) };
}

const INTENT_STATUSES = [
  'succeeded',
  'failed',
  'canceled',
  'processing',
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
  'requires_capture',
] as const;

export const stripeIntentUpdated = defineCommand({
  input: z.object({
    paymentIntentId: z.string().min(1),
    orderId: OrderIdSchema.exactOptional(),
    paymentId: PaymentIdSchema.exactOptional(),
    status: z.enum(INTENT_STATUSES),
    amountCents: z.int().min(0),
    /** ISO 4217, lowercase as Stripe sends it. */
    currency: z.string().exactOptional(),
    failureReason: z.string().max(500).exactOptional(),
  }),
  access: { callers: [] },
  run(ctx, input) {
    const doc =
      orderByIntent(ctx.room, input.paymentIntentId) ??
      (input.orderId === undefined ? undefined : findOrder(ctx.room, input.orderId));
    if (doc === undefined) throw new ApiProblem('notFound');
    const payment = paymentOf(doc, input.paymentId, input.paymentIntentId);
    if (payment === undefined) throw new ApiProblem('notFound');
    const action = `payment.stripe.${input.status}`;
    switch (input.status) {
      case 'succeeded': {
        if (payment.status === 'succeeded') return { changed: false };
        // Exactly what we asked for, in euros: anything else isn't this payment (the webhook logs the refusal).
        if (input.amountCents !== payment.amountCents || (input.currency ?? 'eur') !== 'eur') {
          throw new ApiProblem(
            'conflict',
            {},
            `PaymentIntent ${input.paymentIntentId} received ${String(input.amountCents)} ${input.currency ?? ''}, ` +
              `not the payment's ${String(payment.amountCents)} eur.`,
          );
        }
        const { stripeCancel: _stripeCancel, failureReason: _failureReason, ...rest } = payment;
        const succeeded: PaymentDoc = { ...rest, status: 'succeeded', succeededAt: ctx.now };
        commitSucceededPayment(ctx, doc, withPayment(doc, succeeded), payment.id, ['payment.updated'], action);
        return { changed: true };
      }
      case 'failed':
      case 'requires_payment_method': {
        if (payment.status !== 'pending') return { changed: false };
        if (input.status === 'requires_payment_method' && input.failureReason === undefined) return { changed: false };
        const failed: PaymentDoc = { ...payment, status: 'failed', ...opt('failureReason', input.failureReason) };
        commitOrder(ctx, { before: doc, after: withPayment(doc, failed), types: ['payment.updated'], action });
        return { changed: true };
      }
      case 'canceled': {
        if (payment.status === 'succeeded') return { changed: false };
        if (payment.status === 'cancelled') {
          if (payment.stripeCancel === 'pending') {
            putOrder(ctx.room, withPayment(doc, { ...payment, stripeCancel: 'done' }));
          }
          return { changed: false };
        }
        const cancelled: PaymentDoc = {
          ...payment,
          status: 'cancelled',
          ...(payment.stripeCancel === undefined ? {} : { stripeCancel: 'done' as const }),
        };
        commitOrder(ctx, { before: doc, after: withPayment(doc, cancelled), types: ['payment.updated'], action });
        return { changed: true };
      }
      case 'processing':
      case 'requires_confirmation':
      case 'requires_action':
      case 'requires_capture':
        return { changed: false };
    }
  },
});

const REFUND_STATUSES = ['pending', 'succeeded', 'failed', 'canceled', 'requires_action'] as const;

function refundStatus(status: (typeof REFUND_STATUSES)[number]): RefundDoc['status'] {
  switch (status) {
    case 'pending':
    case 'requires_action':
      return 'pending';
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'canceled':
      return 'failed';
  }
}

/** Updates a refund to what Stripe says, writing the order only if something changed. */
export function applyStripeRefund(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  refund: RefundDoc,
  update: { readonly stripeRefundId?: string; readonly status: RefundDoc['status']; readonly failureReason?: string },
  action: string,
): boolean {
  const sameStatus = refund.status === update.status;
  const stripeRefundId = update.stripeRefundId ?? refund.stripeRefundId;
  if (sameStatus && refund.stripeRefundId === stripeRefundId) return false;
  const { retryAt: _retryAt, ...rest } = refund;
  const next: RefundDoc = {
    ...rest,
    status: update.status,
    ...opt('stripeRefundId', stripeRefundId),
    ...(update.status === 'succeeded' ? { succeededAt: refund.succeededAt ?? ctx.now } : {}),
    ...(update.status === 'failed' ? opt('failureReason', update.failureReason ?? 'Stripe refused the refund') : {}),
  };
  const after: OrderDoc = {
    ...doc,
    refunds: doc.refunds.map((candidate) => (candidate.id === refund.id ? next : candidate)),
  };
  if (sameStatus) putOrder(ctx.room, after);
  else commitOrder(ctx, { before: doc, after, types: ['refund.updated'], action });
  return true;
}

export const stripeRefundUpdated = defineCommand({
  input: z.object({
    stripeRefundId: z.string().min(1),
    paymentIntentId: z.string().min(1),
    refundId: RefundIdSchema.exactOptional(),
    status: z.enum(REFUND_STATUSES),
    amountCents: z.int().min(1),
    failureReason: z.string().max(500).exactOptional(),
  }),
  access: { callers: [] },
  run(ctx, input) {
    const doc =
      (input.refundId === undefined ? undefined : orderByRefund(ctx.room, input.refundId)) ??
      orderByRefund(ctx.room, input.stripeRefundId) ??
      orderByIntent(ctx.room, input.paymentIntentId);
    if (doc === undefined) throw new ApiProblem('notFound');
    const status = refundStatus(input.status);
    const refund = doc.refunds.find(
      (candidate) => candidate.id === input.refundId || candidate.stripeRefundId === input.stripeRefundId,
    );
    if (refund !== undefined) {
      const changed = applyStripeRefund(
        ctx,
        doc,
        refund,
        { stripeRefundId: input.stripeRefundId, status, ...opt('failureReason', input.failureReason) },
        `refund.stripe.${input.status}`,
      );
      return { changed };
    }
    // A refund made in Stripe's dashboard: recorded so the money adds up, as an amount off the order.
    const payment = doc.payments.find((candidate) => candidate.stripePaymentIntentId === input.paymentIntentId);
    if (payment === undefined || status === 'failed') return { changed: false };
    const recorded: RefundDoc = {
      id: newId('refund'),
      orderId: doc.id,
      paymentId: payment.id,
      method: payment.method,
      route: 'stripe',
      amountCents: cents(input.amountCents),
      status,
      lineIds: [],
      reason: 'other',
      note: 'Fet al tauler de Stripe',
      stripeRefundId: input.stripeRefundId,
      createdAt: ctx.now,
      ...(status === 'succeeded' ? { succeededAt: ctx.now } : {}),
    };
    commitOrder(ctx, {
      before: doc,
      after: { ...doc, refunds: [...doc.refunds, recorded] },
      types: ['refund.created'],
      action: 'refund.stripeDashboard',
    });
    return { changed: true };
  },
});

// Stripe's own Terminal app -----------------------------------------------------------------------------------------

export const UnmatchedDoc = UnmatchedPayment.extend({
  status: z.enum(['unmatched', 'attached']),
  orderId: OrderIdSchema.exactOptional(),
  attachedAt: Timestamp.exactOptional(),
});
export type UnmatchedDoc = z.output<typeof UnmatchedDoc>;

const UnmatchedRow = z.object({ doc: docColumn(UnmatchedDoc) });

function unmatched(room: RoomState): Map<string, UnmatchedDoc> {
  return room.memo('unmatchedPayments', () => {
    const rows = room.sql.all(UnmatchedRow, 'SELECT doc FROM unmatched_payments');
    return new Map(rows.map((row) => [row.doc.id, row.doc]));
  });
}

function putUnmatched(room: RoomState, doc: UnmatchedDoc): void {
  room.sql.exec(
    'INSERT INTO unmatched_payments (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
    doc.id,
    JSON.stringify(doc),
  );
  unmatched(room).set(doc.id, doc);
}

/** The order number typed in the Terminal app's note («12», «comanda 12», «#12»): the first whole number in it. */
export function noteOrderNumber(note: string | undefined): number | undefined {
  const match = /\d{1,4}/u.exec(note ?? '');
  if (match === null) return undefined;
  const value = Number(match[0]);
  return value >= 1 ? value : undefined;
}

/** The open order holding that number that still owes at least that much. */
function matchByNumber(room: RoomState, number: number, amountCents: number): OrderDoc | undefined {
  return [...orders(room).values()].find(
    (doc) =>
      doc.number === number &&
      (doc.status === 'placed' || doc.status === 'ready') &&
      decisionMoney(doc).balanceCents >= amountCents,
  );
}

function unmatchedChanged(
  ctx: CommandContext<unknown>,
  type: 'unmatched_payment.created' | 'unmatched_payment.attached',
  id: string,
): void {
  ctx.emit({
    type,
    members: { type: 'changed', resource: 'unmatchedPayments', change: ctx.change(type) },
    audit: {
      action: type === 'unmatched_payment.created' ? 'payment.unmatched' : 'unmatchedPayment.attach',
      target: { kind: 'payment', id },
    },
  });
}

export const terminalAppPayment = defineCommand({
  input: z.object({
    paymentIntentId: z.string().min(1),
    amountCents: z.int().min(1),
    note: z.string().max(500).exactOptional(),
    orderNumber: z.int().min(1).exactOptional(),
    cardBrand: z.string().max(40).exactOptional(),
    last4: z
      .string()
      .regex(/^\d{4}$/u)
      .exactOptional(),
    takenAt: Timestamp,
  }),
  access: { callers: [] },
  run(ctx, input) {
    if (orderByIntent(ctx.room, input.paymentIntentId) !== undefined) return { matched: true, changed: false };
    for (const doc of unmatched(ctx.room).values()) {
      if (doc.stripePaymentIntentId === input.paymentIntentId) return { matched: false, changed: false };
    }
    const number = input.orderNumber ?? noteOrderNumber(input.note);
    const order = number === undefined ? undefined : matchByNumber(ctx.room, number, input.amountCents);
    if (order !== undefined) {
      const payment: PaymentDoc = {
        id: newId('payment'),
        orderId: order.id,
        method: 'tapToPay',
        source: 'stripeTerminalApp',
        amountCents: cents(input.amountCents),
        status: 'succeeded',
        createdAt: input.takenAt,
        succeededAt: input.takenAt,
        stripePaymentIntentId: input.paymentIntentId,
        ...opt('cardBrand', input.cardBrand),
        ...opt('last4', input.last4),
      };
      commitSucceededPayment(
        ctx,
        order,
        { ...order, payments: [...order.payments, payment] },
        payment.id,
        ['payment.created'],
        'payment.terminalApp',
      );
      return { matched: true, changed: true };
    }
    const doc: UnmatchedDoc = {
      id: newId('payment'),
      eventId: ctx.room.eventId,
      amountCents: cents(input.amountCents),
      stripePaymentIntentId: input.paymentIntentId,
      ...opt('note', input.note),
      ...opt('cardBrand', input.cardBrand),
      ...opt('last4', input.last4),
      takenAt: input.takenAt,
      status: 'unmatched',
    };
    putUnmatched(ctx.room, doc);
    unmatchedChanged(ctx, 'unmatched_payment.created', doc.id);
    return { matched: false, changed: true };
  },
});

function unmatchedView(doc: UnmatchedDoc): z.output<typeof UnmatchedPayment> {
  const { status: _status, orderId: _orderId, attachedAt: _attachedAt, ...view } = doc;
  return view;
}

export const listUnmatched = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'unmatchedPayment.attach' },
  run(ctx) {
    const items = [...unmatched(ctx.room).values()]
      .filter((doc) => doc.status === 'unmatched')
      .sort((a, b) => (a.takenAt < b.takenAt ? 1 : -1))
      .map(unmatchedView);
    return { items };
  },
});

/** A manager attaches an unmatched card payment to an order: it becomes its Tap to Pay payment (Terminal app). */
export const attachUnmatched = defineCommand({
  input: z.object({ paymentId: PaymentIdSchema, orderId: OrderIdSchema }),
  access: { callers: ['member'], action: 'unmatchedPayment.attach', target: (input) => input.paymentId },
  run(ctx, input) {
    const found = unmatched(ctx.room).get(input.paymentId);
    if (found === undefined) throw new ApiProblem('notFound');
    const doc = targetOrder(ctx, input.orderId);
    if (found.status === 'attached') {
      if (found.orderId === doc.id) return orderView(doc, 'member');
      throw new ApiProblem('invalidTransition', {
        orderId: doc.id,
        orderStatus: doc.status,
        command: 'unmatchedPayment.attach',
      });
    }
    payableOrder(doc, 'unmatchedPayment.attach');
    const balance = decisionMoney(doc).balanceCents;
    const checked = checkNewPayment(balance, { method: 'externalTerminal', amountCents: found.amountCents });
    if (!checked.ok) throw fromDomainProblem(checked.error);
    const payment: PaymentDoc = {
      id: found.id,
      orderId: doc.id,
      method: 'tapToPay',
      source: 'stripeTerminalApp',
      amountCents: found.amountCents,
      status: 'succeeded',
      createdAt: found.takenAt,
      succeededAt: found.takenAt,
      stripePaymentIntentId: found.stripePaymentIntentId,
      ...opt('cardBrand', found.cardBrand),
      ...opt('last4', found.last4),
    };
    const { doc: committed } = commitSucceededPayment(
      ctx,
      doc,
      { ...doc, payments: [...doc.payments, payment] },
      payment.id,
      ['payment.created'],
      'unmatchedPayment.attach',
    );
    putUnmatched(ctx.room, { ...found, status: 'attached', orderId: doc.id, attachedAt: ctx.now });
    unmatchedChanged(ctx, 'unmatched_payment.attached', found.id);
    return orderView(committed, 'member');
  },
});
