import type { Cents } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import { decisionMoney, type OrderDoc, type PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { CHARGING_MS, chargingFor, isLocked } from './lock.ts';

/**
 * A charge comandes makes itself, over Redsys's REST service: a card typed on our own page (ADR 0021) or a kept one
 * (ADR 0020). What's here is what everything else may do meanwhile; the mark itself is in `lock.ts`.
 *
 * The payment is recorded, with `chargingAt`, before Redsys is asked. From then on it's *unresolved*: Redsys may have
 * taken the money, and only its word settles it. The mark isn't a timeout. It goes when Redsys answers, or when the
 * alarm's query says what became of it (`redsys.ts` › Polling), so a lost answer, a restarted room and a phone that hung
 * up all end the same way. While it lasts no other phone payment starts on the order (`refuseWhileCharging`, in
 * `onlineAmount`, which every one of them asks), and the customer's apps say «Confirmant…» (`Payment.confirming`).
 */

/** Refuses another phone payment while one is locked: both could be taken. */
export function refuseWhileCharging(doc: OrderDoc, nowMs: number): void {
  if (doc.payments.some((payment) => isLocked(payment, nowMs))) {
    throw new ApiProblem('conflict', {}, 'A card is being charged for this order already: wait for it.');
  }
}

/** The order is still on, and owes at least this much. */
export function owes(doc: OrderDoc, amountCents: Cents): boolean {
  return doc.status !== 'cancelled' && doc.status !== 'expired' && decisionMoney(doc).balanceCents >= amountCents;
}

/**
 * Whether the payment may still be charged: pending, for an order that still owes it. Being pending isn't enough: taking
 * the money another way (cash, a member's phone) leaves the customer's own try as it was.
 */
export function stillToPay(doc: OrderDoc, payment: PaymentDoc): boolean {
  return payment.status === 'pending' && owes(doc, payment.amountCents);
}

/**
 * Whether a refusal Redsys tells us of (its query, its notification, a return) is its last word. While the customer is at
 * their bank's check it isn't: Redsys may call the payment finished and refused, and the approval that comes next still
 * pays it. Only the call that ends the check says, or the try's end. A success is always the last word.
 */
export function refusalIsFinal(payment: PaymentDoc, nowMs: number): boolean {
  if (payment.status !== 'pending' || payment.checking !== true) return true;
  const charging = chargingFor(payment, nowMs);
  if (charging !== undefined) return charging >= CHARGING_MS;
  return payment.expiresAt !== undefined && ms(payment.expiresAt) <= nowMs;
}
