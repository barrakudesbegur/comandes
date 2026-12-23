import { api } from './api/index.ts';
import { beingCharged } from './charging.ts';
import { customer } from './customer.svelte.ts';

/** Whether a card is being charged for the order, or paid it, read from the API now. The order's page has it then too. */
export async function orderStands(eventId: string, orderId: string, token: string): Promise<boolean> {
  const order = await api.getOrder(eventId, orderId, token);
  customer.receive(order);
  return beingCharged(order) || order.money.balanceCents === 0;
}
