import type { Order } from '../../api/types.ts';
import { s } from './strings.ts';

type HistoryEntry = NonNullable<Order['history']>[number];

/**
 * What a step of the order's history reads as.
 *
 * `payment.updated` and `refund.updated` say only that one changed: a try that failed or was cancelled sends the same
 * type as one that went through. The API stamps `succeededAt` with the entry's own time, so only the entry that matches
 * one reads «Cobrada» or «Retornada». Read wrongly, an order nobody paid would look paid.
 */
export function historyLabel(order: Order, entry: HistoryEntry): string {
  switch (entry.type) {
    case 'payment.updated':
      if (order.payments.some((payment) => payment.succeededAt === entry.at)) return s.history[entry.type];
      return order.payments.some((payment) => payment.status === 'failed' || payment.status === 'cancelled')
        ? s.historyNotCharged
        : s.historyOther;
    case 'refund.updated':
      if (order.refunds.some((refund) => refund.succeededAt === entry.at)) return s.history[entry.type];
      return order.refunds.some((refund) => refund.status === 'failed') ? s.historyNotRefunded : s.historyOther;
    case 'order.handover_changed': {
      // «Portar-la» (ADR 0014) marks the pickup with the same moment; anything else is «Canviar destí».
      const { handover } = order;
      const brought = handover.kind === 'delivery' && handover.fromPickup?.at === entry.at;
      return brought ? s.historyBrought : s.history[entry.type];
    }
    default: {
      const labels: Readonly<Partial<Record<string, string>>> = s.history;
      return labels[entry.type] ?? s.historyOther;
    }
  }
}
