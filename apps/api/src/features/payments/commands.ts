import { z } from 'zod';

import { OrderId as OrderIdSchema, PaymentId as PaymentIdSchema, PaymentInput, RefundInput } from '@comandes/contract';
import {
  calculateChange,
  checkNewPayment,
  type Cents,
  type LineId,
  type OrderId,
  type PaymentId,
  refundAmountForLines,
  UNNAMED_MEMBER_ID,
  ZERO_CENTS,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { defineCommand } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { deviceBox, emitCashBoxChanged } from '../cash/boxes.ts';
import { targetOrder } from '../orders/commands.ts';
import { commitOrder } from '../orders/emit.ts';
import {
  committedRefunds,
  decisionMoney,
  findOrder,
  type OrderDoc,
  orderView,
  type PaymentDoc,
  paymentView,
  refundView,
} from '../orders/store.ts';
import { opt } from '../orders/util.ts';
import { attachCardIntent } from './card-intents.ts';
import { paymentsGateway } from './gateway.ts';
import { isUnresolved } from './lock.ts';
import { addRefunds, movesCash } from './refunds.ts';
import { commitSucceededPayment } from './settle.ts';

/**
 * Payments a member takes, independent of the order's progress (domain › payment.ts): any method, at any moment from
 * placing to after handover, in several parts (a split is just several payments). Paying more than is owed is
 * refused (`amountTooHigh`), except cash tendered above the amount, which comes back as change.
 * - `cash`: succeeds at once, into this device's box, with the change and which notes and coins make it up;
 * - `externalTerminal` (the bank's Smart POS): recorded by hand, succeeds at once;
 * - `tapToPay`: a `card_present` PaymentIntent (created in `prepare`, or prepared ahead and attached here:
 *   card-intents.ts), pending until Stripe's webhook says it succeeded (`payments.stripeIntentUpdated`).
 * Refunds (a manager's) go back by the original methods, newest payment first.
 *
 * Rows written: the order, the log row and the Idempotency-Key; a member's first cash adds their box.
 */

/** Orders that can still take money: not cancelled or expired, and placed (one paid now pays on the phone). */
export function payableOrder(doc: OrderDoc, command: string): void {
  if (doc.status === 'cancelled' || doc.status === 'expired' || doc.status === 'awaitingPayment') {
    throw new ApiProblem('invalidTransition', { orderId: doc.id, orderStatus: doc.status, command });
  }
}

function balanceOf(room: RoomState, orderId: OrderId): Cents {
  const doc = findOrder(room, orderId);
  if (doc === undefined) throw new ApiProblem('notFound');
  return decisionMoney(doc).balanceCents;
}

interface TerminalPrepared {
  readonly paymentId: PaymentId;
  readonly intent?: { readonly id: string; readonly clientSecret: string };
}

export const create = defineCommand({
  input: z.object({ orderId: OrderIdSchema, payment: PaymentInput }),
  access: { callers: ['member'], action: 'payment.take', target: (input) => input.orderId },
  idempotent: true,
  async prepare(ctx, input): Promise<TerminalPrepared> {
    const paymentId = newId('payment');
    if (input.payment.method !== 'tapToPay') return { paymentId };
    if (ctx.caller.kind === 'member' && ctx.caller.member.id === UNNAMED_MEMBER_ID) throw new ApiProblem('forbidden');
    const doc = findOrder(ctx.room, input.orderId);
    if (doc === undefined) throw new ApiProblem('notFound');
    payableOrder(doc, 'payment.create');
    const checked = checkNewPayment(balanceOf(ctx.room, input.orderId), input.payment);
    if (!checked.ok) throw fromDomainProblem(checked.error);
    const gateway = paymentsGateway(ctx.env, ctx.config);
    if (gateway === undefined) throw new ApiProblem('featureDisabled', { feature: 'tapToPay' });
    // Prepared ahead (Apple 5.6): nothing to make at Stripe, `run` attaches it.
    if (input.payment.paymentIntentId !== undefined) return { paymentId };
    const intent = await gateway.createTerminalIntent({
      eventId: ctx.room.eventId,
      orderId: doc.id,
      paymentId,
      amountCents: input.payment.amountCents,
      ...opt('orderNumber', doc.number),
      description: `${ctx.room.event.name} · comanda${doc.number === undefined ? '' : ` ${String(doc.number)}`}`,
      idempotencyKey: paymentId,
    });
    return { paymentId, intent: { id: intent.id, clientSecret: intent.clientSecret } };
  },
  run(ctx, input) {
    if (ctx.actor.kind !== 'member' || ctx.actor.deviceId === undefined) throw new ApiProblem('forbidden');
    const takenBy = { memberId: ctx.actor.memberId, deviceId: ctx.actor.deviceId };
    const doc = targetOrder(ctx, input.orderId);
    payableOrder(doc, 'payment.create');
    const checked = checkNewPayment(decisionMoney(doc).balanceCents, input.payment);
    if (!checked.ok) throw fromDomainProblem(checked.error);
    const { paymentId } = ctx.prepared;
    const base = {
      id: paymentId,
      orderId: doc.id,
      amountCents: checked.value.amountCents,
      createdAt: ctx.now,
      takenBy,
    };
    let payment: PaymentDoc;
    switch (input.payment.method) {
      case 'cash': {
        const cashBoxId = deviceBox(ctx);
        if (cashBoxId === undefined) throw new ApiProblem('forbidden');
        payment = {
          ...base,
          method: 'cash',
          status: 'succeeded',
          succeededAt: ctx.now,
          tenderedCents: checked.value.tenderedCents ?? checked.value.amountCents,
          changeCents: checked.value.changeCents ?? ZERO_CENTS,
          cashBoxId,
        };
        break;
      }
      case 'externalTerminal':
        payment = { ...base, method: 'externalTerminal', status: 'succeeded', succeededAt: ctx.now };
        break;
      case 'tapToPay': {
        const preparedId = input.payment.paymentIntentId;
        if (preparedId !== undefined) {
          const card = attachCardIntent(ctx, {
            paymentIntentId: preparedId,
            amountCents: base.amountCents,
            orderId: doc.id,
            paymentId,
          });
          // The customer may have paid before the attach landed: the webhook's word, kept on the card intent.
          const early = card.early;
          payment = {
            ...base,
            method: 'tapToPay',
            source: 'memberApp',
            stripePaymentIntentId: card.id,
            clientSecret: card.clientSecret,
            ...(early?.status === 'succeeded' && early.amountCents === base.amountCents
              ? { status: 'succeeded' as const, succeededAt: ctx.now }
              : early?.status === 'failed'
                ? { status: 'failed' as const, ...opt('failureReason', early.failureReason) }
                : { status: 'pending' as const }),
          };
          break;
        }
        const { intent } = ctx.prepared;
        if (intent === undefined) throw new Error('A Tap to Pay payment without its PaymentIntent');
        payment = {
          ...base,
          method: 'tapToPay',
          status: 'pending',
          source: 'memberApp',
          stripePaymentIntentId: intent.id,
          clientSecret: intent.clientSecret,
        };
        break;
      }
    }
    const withPayment: OrderDoc = { ...doc, payments: [...doc.payments, payment] };
    const committed =
      payment.status === 'succeeded'
        ? commitSucceededPayment(ctx, doc, withPayment, payment.id, ['payment.created'], 'payment.take').doc
        : commitOrder(ctx, { before: doc, after: withPayment, types: ['payment.created'], action: 'payment.take' });
    if (payment.method === 'cash') emitCashBoxChanged(ctx);
    const stored = committed.payments.find((candidate) => candidate.id === payment.id) ?? payment;
    const change =
      payment.method === 'cash' && payment.tenderedCents !== undefined
        ? calculateChange(payment.amountCents, payment.tenderedCents)
        : undefined;
    return {
      payment: paymentView(stored),
      ...(change === undefined ? {} : { change: { changeCents: change.changeCents, pieces: [...change.pieces] } }),
      ...(payment.clientSecret === undefined || payment.method !== 'tapToPay'
        ? {}
        : { terminal: { clientSecret: payment.clientSecret } }),
    };
  },
});

/** A Tap to Pay the customer walked away from: cancelled here, and at Stripe by the outbox. */
export const cancel = defineCommand({
  input: z.object({ orderId: OrderIdSchema, paymentId: PaymentIdSchema }),
  access: { callers: ['member'], action: 'payment.take', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId);
    const payment = doc.payments.find((candidate) => candidate.id === input.paymentId);
    if (payment === undefined) throw new ApiProblem('notFound');
    if (payment.status !== 'pending') {
      throw new ApiProblem('invalidTransition', {
        orderId: doc.id,
        orderStatus: doc.status,
        command: 'payment.cancel',
      });
    }
    // Redsys may have the money already, and only its word settles it.
    if (isUnresolved(payment)) {
      throw new ApiProblem('conflict', {}, 'A card is being charged for this payment: wait for it.');
    }
    const cancelled: PaymentDoc = {
      ...payment,
      status: 'cancelled',
      ...(payment.stripePaymentIntentId === undefined ? {} : { stripeCancel: 'pending' as const }),
    };
    const after: OrderDoc = {
      ...doc,
      payments: doc.payments.map((candidate) => (candidate.id === payment.id ? cancelled : candidate)),
    };
    return orderView(
      commitOrder(ctx, { before: doc, after, types: ['payment.updated'], action: 'payment.take' }),
      'member',
    );
  },
});

/**
 * A manager's refund: some lines (they stop counting) or an amount off the order, by the methods they were paid
 * with, newest payment first. Stripe payments through Stripe (by the outbox), cash from this device's box, the
 * external terminal by hand. `If-Match` is required.
 */
export const refund = defineCommand({
  input: z.object({ orderId: OrderIdSchema, ifMatch: z.int().min(1), refund: RefundInput }),
  access: { callers: ['member'], action: 'refund.create', target: (input) => input.orderId },
  idempotent: true,
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    const { refund: request } = input;
    let amountCents: Cents;
    let lineIds: readonly LineId[] = [];
    if (request.kind === 'lines') {
      const amount = refundAmountForLines(doc, committedRefunds(doc), request.lineIds);
      if (!amount.ok) throw fromDomainProblem(amount.error);
      amountCents = amount.value;
      lineIds = [...new Set(request.lineIds)];
    } else {
      amountCents = request.amountCents;
    }
    const outcome = addRefunds(ctx, doc, {
      amountCents,
      reason: request.reason,
      lineIds,
      ...opt('note', request.note),
    });
    if (outcome.refunds.length === 0) throw new ApiProblem('refundTooHigh', { refundableCents: 0 });
    const committed = commitOrder(ctx, {
      before: doc,
      after: outcome.doc,
      types: ['refund.created'],
      action: 'refund.create',
      ...opt('reason', request.note ?? request.reason),
    });
    if (movesCash(outcome.refunds)) emitCashBoxChanged(ctx);
    return { order: orderView(committed, 'member'), refunds: outcome.refunds.map(refundView) };
  },
});
