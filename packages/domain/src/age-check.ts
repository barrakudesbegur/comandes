import type { LineId } from './ids.ts';
import { type Cents, cents, sumCents } from './money.ts';
import { activeLines, linesToHandOver, type Order } from './order.ts';
import {
  chargeableLines,
  orderMoney,
  type PaymentRecord,
  planRefund,
  type RefundAllocation,
  type RefundRecord,
} from './payment.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * Alcohol at handover (domain.md › Alcohol). When the ID check fails, the handing-over member removes the alcohol
 * lines with the reason `idCheckFailed`, without a manager's PIN. Whatever was paid for them goes back by the method it
 * was paid with: Stripe payments through Stripe, cash from the member's cash box, external-terminal payments by hand
 * ("refund it on the terminal"), and the refund is recorded.
 *
 * Only lines still to hand over can go (ADR 0010): what the customer already has stays. When a member hands over part
 * of an order, `among` limits it to the lines they're handing over.
 */

export interface IdCheckFailurePlan {
  /** The alcohol lines to remove, in order. */
  readonly lineIds: readonly LineId[];
  /** What the removed lines were worth (give-aways and lines already refunded count 0). */
  readonly removedCents: Cents;
  /** What goes back: what was paid beyond what the order owes without those lines. */
  readonly refundCents: Cents;
  readonly refunds: readonly RefundAllocation[];
  /** Whether anything is left to hand over. */
  readonly linesLeft: number;
}

export function planIdCheckFailure(
  order: Pick<Order, 'status' | 'lines'>,
  payments: readonly PaymentRecord[],
  refunds: readonly RefundRecord[],
  among?: readonly LineId[],
): Result<IdCheckFailurePlan, DomainProblem> {
  if (order.status !== 'placed' && order.status !== 'ready') {
    return err({ code: 'invalidTransition', orderStatus: order.status, command: 'removeLine' });
  }
  const active = activeLines(order);
  const alcohol = linesToHandOver(order).filter(
    (line) => line.alcohol && (among === undefined || among.includes(line.id)),
  );
  const chargeable = new Set(chargeableLines(order, refunds).map((line) => line.id));
  const removedChargeable = alcohol.filter((line) => chargeable.has(line.id));
  const removedCents = sumCents(removedChargeable.map((line) => line.totalCents));
  const before = orderMoney(order, payments, refunds);
  const dueAfter = Math.max(0, before.dueCents - removedCents);
  const refundCents = cents(Math.max(0, before.paidCents - dueAfter));
  const plan = refundCents > 0 ? planRefund(payments, refunds, refundCents) : ok([]);
  if (!plan.ok) return plan;
  return ok({
    lineIds: alcohol.map((line) => line.id),
    removedCents,
    refundCents,
    refunds: plan.value,
    linesLeft: active.length - alcohol.length,
  });
}
