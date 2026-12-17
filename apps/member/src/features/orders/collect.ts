import { COLLECTOR_LAPSE_MS, type MemberId, type Timestamp } from '@comandes/domain';

import type { Order } from '../../api/types.ts';

/**
 * Who is on the way to collect an order on hold (ADR 0018), for the card, the detail and its button. «Hi vaig» lapses
 * after the domain's five minutes. Free of React Native, so it's unit tested (test/orders-collect.test.ts).
 */
export type Going =
  | { readonly kind: 'nobody' }
  | { readonly kind: 'me'; readonly since: Timestamp }
  | { readonly kind: 'other'; readonly memberId: MemberId; readonly since: Timestamp };

export function goingTo(order: Pick<Order, 'hold'>, memberId: MemberId | undefined, nowMs: number): Going {
  const collector = order.hold?.collector;
  if (collector === undefined || nowMs - Date.parse(collector.at) >= COLLECTOR_LAPSE_MS) return { kind: 'nobody' };
  return collector.memberId === memberId
    ? { kind: 'me', since: collector.at }
    : { kind: 'other', memberId: collector.memberId, since: collector.at };
}

/** The one a push named first, the rest as they were: «Cobra la 23» opens on its card. */
export function pushedFirst(orders: readonly Order[], pushed: string | undefined): readonly Order[] {
  const named = orders.find((order) => order.id === pushed);
  return named === undefined ? orders : [named, ...orders.filter((order) => order !== named)];
}
