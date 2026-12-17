import { changeToBring, type Cents, type HandoverPayment } from '@comandes/domain';

import type { Order } from '../../api/types.ts';
import { s } from './strings.ts';

/**
 * How the customer says they'll pay at handover (ADR 0018), in the member's words: «Amb targeta», «En efectiu amb
 * 50 € · porta 7,50 € de canvi». A hint: they can pay any way in the end. Free of React Native, so it's unit tested
 * (test/orders-collect.test.ts).
 */

/** The words for it, given what's still owed. Cash that no longer covers it reads only «En efectiu»: the member asks. */
export function payingText(payment: HandoverPayment | undefined, balanceCents: Cents): string | undefined {
  if (payment === undefined || balanceCents <= 0) return undefined;
  if (payment.method === 'card') return s.paying.card;
  const change = changeToBring(payment, balanceCents);
  if (payment.cashCents === undefined || change === undefined) return s.paying.cash;
  return change === 0 ? s.paying.exact : s.paying.cashWith(payment.cashCents, change);
}

/** The same for an order: nothing once it owes nothing. */
export function orderPaying(order: Pick<Order, 'handoverPayment' | 'money'>): string | undefined {
  return payingText(order.handoverPayment, order.money.balanceCents);
}

/**
 * What they said they'd pay with, as a quick amount in «Efectiu»: undefined when they didn't say, when it's the exact
 * amount (it has its own button) or when it doesn't cover what's being charged.
 */
export function saidTender(payment: HandoverPayment | undefined, amountCents: Cents): Cents | undefined {
  if (payment?.method !== 'cash' || payment.cashCents === undefined) return undefined;
  return payment.cashCents > amountCents ? payment.cashCents : undefined;
}
