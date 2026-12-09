import {
  type Cents,
  cents,
  type LineId,
  overpaidCents,
  type PaymentId,
  planRefund,
  type RefundAllocation,
  type RefundReason,
  refundableByPayment,
  type RefundRecord,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { fromDomainProblem } from '../../http/problem.ts';
import type { CommandContext } from '../../room/framework.ts';
import { deviceBox } from '../cash/boxes.ts';
import { committedRefunds, decisionMoney, type OrderDoc, type RefundDoc } from '../orders/store.ts';
import { opt } from '../orders/util.ts';

/**
 * Refunds, by the method each payment was paid with (domain › planRefund, newest payment first):
 * - Stripe payments (`customerPhone`, `tapToPay`): recorded `pending` here, inside the transaction, then carried out
 *   by the payments outbox (`./outbox.ts`) right after the command commits, with our refund id as Stripe's
 *   idempotency key. A rollback never leaves a Stripe refund without its record, and a retry never refunds twice.
 * - PAYCOMET and Redsys payments (`customerPhone` on a bank's page, ADR 0015, 0017): the same, through that bank's
 *   refund. Neither has an idempotency key, so the outbox asks the bank what went through before trying again.
 * - cash: out of this device's cash box (the payment's own box when the system does it), succeeded at once;
 * - the external terminal: refunded by hand on the terminal ("refund it on the terminal"), recorded as succeeded.
 */

export interface RefundRequest {
  readonly amountCents: Cents;
  readonly reason: RefundReason;
  /** The lines it covers (they stop counting); empty for an amount off the order. */
  readonly lineIds: readonly LineId[];
  readonly note?: string;
  /** Refund this payment first: the one that just overpaid. */
  readonly preferPaymentId?: PaymentId;
  /** Automatic (an overpayment, a customer's own cancellation): no member is recorded. */
  readonly automatic?: boolean;
}

export interface RefundOutcome {
  readonly doc: OrderDoc;
  readonly refunds: readonly RefundDoc[];
}

function allocate(doc: OrderDoc, request: RefundRequest): readonly RefundAllocation[] {
  const refunds: RefundRecord[] = [...committedRefunds(doc)];
  const allocations: RefundAllocation[] = [];
  let left: number = request.amountCents;
  const preferred = doc.payments.find((payment) => payment.id === request.preferPaymentId);
  if (preferred !== undefined) {
    const available = refundableByPayment([preferred], refunds).get(preferred.id) ?? 0;
    const take = Math.min(left, available);
    if (take > 0) {
      const plan = planRefund([preferred], refunds, cents(take));
      if (!plan.ok) throw fromDomainProblem(plan.error);
      for (const allocation of plan.value) {
        allocations.push(allocation);
        refunds.push({
          id: newId('refund'),
          paymentId: allocation.paymentId,
          amountCents: allocation.amountCents,
          status: 'succeeded',
          lineIds: [],
        });
      }
      left -= take;
    }
  }
  if (left > 0) {
    const plan = planRefund(doc.payments, refunds, cents(left));
    if (!plan.ok) throw fromDomainProblem(plan.error);
    allocations.push(...plan.value);
  }
  return allocations;
}

/**
 * Plans a refund over the order's payments and adds the refund records to the order (not yet written: the caller
 * commits the order). Throws `refundTooHigh` when more is asked than can go back.
 */
export function addRefunds(ctx: CommandContext<unknown>, doc: OrderDoc, request: RefundRequest): RefundOutcome {
  if (request.amountCents <= 0) return { doc, refunds: [] };
  const allocations = allocate(doc, request);
  const { actor } = ctx;
  const member = request.automatic !== true && actor.kind === 'member' ? actor : undefined;
  let box: ReturnType<typeof deviceBox> | null = null;
  const created = allocations.map((allocation): RefundDoc => {
    const payment = doc.payments.find((candidate) => candidate.id === allocation.paymentId);
    if (payment === undefined) throw new Error(`Refund for unknown payment ${allocation.paymentId}`);
    let cashBoxId: RefundDoc['cashBoxId'];
    if (allocation.route === 'cashBox') {
      if (box === null) box = request.automatic === true ? undefined : deviceBox(ctx);
      cashBoxId = box ?? payment.cashBoxId;
    }
    // Through a provider (Stripe, PAYCOMET, Redsys): pending until the outbox has done it.
    const immediate = allocation.route === 'cashBox' || allocation.route === 'externalTerminal';
    return {
      id: newId('refund'),
      orderId: doc.id,
      paymentId: allocation.paymentId,
      method: allocation.method,
      route: allocation.route,
      amountCents: allocation.amountCents,
      status: immediate ? 'succeeded' : 'pending',
      lineIds: [...request.lineIds],
      reason: request.reason,
      ...opt('note', request.note),
      ...opt('memberId', member?.memberId),
      ...opt('approverId', member?.approverId),
      ...opt('cashBoxId', cashBoxId),
      createdAt: ctx.now,
      ...(immediate ? { succeededAt: ctx.now } : {}),
    };
  });
  return { doc: { ...doc, refunds: [...doc.refunds, ...created] }, refunds: created };
}

/**
 * Two payments raced past what was due (a cash payment while the customer's phone payment was confirming, or a phone
 * payment that landed after the order was cancelled): the extra goes back at once, from the payment that just
 * succeeded first, with the reason `overpaid`.
 */
export function refundOverpayment(ctx: CommandContext<unknown>, doc: OrderDoc, paymentId: PaymentId): RefundOutcome {
  const over = overpaidCents(decisionMoney(doc));
  if (over <= 0) return { doc, refunds: [] };
  return addRefunds(ctx, doc, {
    amountCents: over,
    reason: 'overpaid',
    lineIds: [],
    preferPaymentId: paymentId,
    automatic: true,
  });
}

/** The log entry types for refunds just made. */
export function refundTypes(refunds: readonly RefundDoc[]): 'refund.created'[] {
  return refunds.length === 0 ? [] : ['refund.created'];
}

/** Whether any of them took cash out of a box. */
export function movesCash(refunds: readonly RefundDoc[]): boolean {
  return refunds.some((refund) => refund.route === 'cashBox');
}
