import { PRODUCTS } from '../../apps/api/src/seed/quina.ts';
import type { MenuEntry, Order, StreamMessage } from './schemas.ts';

/** Seed keys are stable across renames. Resolve the real menu ids once, before a long run can lose a scenario. */
export function scenarioEntries(menu: readonly MenuEntry[]) {
  const product = (key: string) => {
    const seed = PRODUCTS.find((item) => item.key === key);
    if (seed === undefined) throw new Error(`Missing Quina seed product: ${key}`);
    const entry = menu.find((item) => item.name === seed.name);
    if (entry === undefined) throw new Error(`Missing Quina menu entry: ${seed.name}`);
    return entry;
  };
  return { kitchen: product('bikini'), soldOut: product('clara'), water: product('aigua'), beer: product('birra') };
}

/** A customer issued with their first order may only see its ready state in the opening snapshot. */
export function customerReadyIds(message: StreamMessage): string[] {
  const orders =
    message.type === 'snapshot' ? (message.orders ?? []) : message.order === undefined ? [] : [message.order];
  return orders.filter((order) => order.status === 'ready').map((order) => order.id);
}

/** Same eligibility as the customer app. Recheck when the simulated customer taps, then keep the If-Match guard. */
export function canCustomerCancel(order: Pick<Order, 'status' | 'lines'>): boolean {
  return (
    (order.status === 'placed' || order.status === 'awaitingPayment') &&
    !order.lines.some((line) => line.handedOver !== undefined)
  );
}
