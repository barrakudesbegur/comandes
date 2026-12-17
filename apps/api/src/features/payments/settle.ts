import { type EventLogEntryType, handsOverOnPayment, type PaymentId, releasesOnPayment } from '@comandes/domain';

import type { CommandContext } from '../../room/framework.ts';
import { emitCashBoxChanged } from '../cash/boxes.ts';
import { applyCommand } from '../orders/apply.ts';
import { commitOrder } from '../orders/emit.ts';
import { decisionMoney, type OrderDoc, type RefundDoc } from '../orders/store.ts';
import { movesCash, refundOverpayment } from './refunds.ts';

/**
 * What a payment that just succeeded does to its order, in the same transaction:
 * - an order paid now becomes placed and gets its number (domain › settlePayment);
 * - a payment that settles an order on hold lets it through to its stations (domain › releasesOnPayment, ADR 0018);
 * - a payment that settles a taken delivery at the table hands it over by itself (domain › handsOverOnPayment);
 * - anything paid beyond what's due goes back at once (`overpaid`), from this payment first.
 * Then the order is committed with the entries `types` (the payment's own) plus those.
 */
export function commitSucceededPayment(
  ctx: CommandContext<unknown>,
  before: OrderDoc,
  withPayment: OrderDoc,
  paymentId: PaymentId,
  types: readonly EventLogEntryType[],
  action: string,
): { readonly doc: OrderDoc; readonly refunds: readonly RefundDoc[] } {
  let doc = withPayment;
  const all: EventLogEntryType[] = [...types];
  const money = decisionMoney(doc);
  if (doc.status === 'awaitingPayment' && money.balanceCents === 0) {
    const settled = applyCommand(ctx, doc, { kind: 'settlePayment' });
    doc = settled.doc;
    all.push(...settled.types);
  } else if (releasesOnPayment(doc, money)) {
    // It waited for its money: now its stations get it.
    const released = applyCommand(ctx, doc, { kind: 'release', paid: true });
    doc = released.doc;
    all.push(...released.types);
  } else if (handsOverOnPayment(doc, decisionMoney(before), money)) {
    const handedOver = applyCommand(ctx, doc, { kind: 'handOver' });
    doc = handedOver.doc;
    all.push(...handedOver.types);
  }
  const overpaid = refundOverpayment(ctx, doc, paymentId);
  doc = overpaid.doc;
  if (overpaid.refunds.length > 0) all.push('refund.created');
  const committed = commitOrder(ctx, { before, after: doc, types: all, action });
  if (movesCash(overpaid.refunds)) emitCashBoxChanged(ctx);
  return { doc: committed, refunds: overpaid.refunds };
}
