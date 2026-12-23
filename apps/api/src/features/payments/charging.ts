import type { Cents } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import { decisionMoney, type OrderDoc, type PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';

/**
 * A charge comandes makes itself, over Redsys's REST service: a card typed on our own page (ADR 0021) or a kept one
 * (ADR 0020). What's here is the mark that goes with it, and what everything else may do meanwhile.
 *
 * The payment is recorded, with `chargingAt`, before Redsys is asked. From then on it's *unresolved*: Redsys may have
 * taken the money, and only its word settles it. The mark isn't a timeout. It goes when Redsys answers, or when the
 * alarm's query says what became of it (`redsys.ts` › Polling), so a lost answer, a restarted room and a phone that hung
 * up all end the same way. While it lasts no other phone payment starts on the order (`refuseWhileCharging`, in
 * `onlineAmount`, which every one of them asks), and the customer's apps say «Confirmant…» (`Payment.confirming`).
 */

/**
 * How long Redsys may still be working on a charge: its two calls at their longest (15 s and 45 s), and some slack. If its
 * query still knows nothing of it after that, it never will.
 */
export const CHARGING_MS = 75_000;

/**
 * How long a charge stays unresolved when Redsys's query can't say anything at all. Past it the customer may pay another
 * way; if the first one was taken after all, it still counts, and what's too much goes back (`overpaid`).
 */
export const HOLD_MS = 5 * 60_000;

/** Redsys has been asked to charge it, and nobody knows yet what became of it. */
export function isUnresolved(payment: PaymentDoc): payment is PaymentDoc & { readonly chargingAt: string } {
  return payment.status === 'pending' && payment.chargingAt !== undefined;
}

/** How long ago Redsys was asked, for one that's unresolved. */
export function chargingFor(payment: PaymentDoc, nowMs: number): number | undefined {
  return isUnresolved(payment) ? nowMs - ms(payment.chargingAt) : undefined;
}

/** Refuses another phone payment while one is unresolved: both could be taken. */
export function refuseWhileCharging(doc: OrderDoc): void {
  if (doc.payments.some(isUnresolved)) {
    throw new ApiProblem('conflict', {}, 'A card is being charged for this order already: wait for it.');
  }
}

/** Without the marks of a charge or a check: it's settled, or it never started. */
export function withoutCharge(payment: PaymentDoc): PaymentDoc {
  const { chargingAt: _chargingAt, checking: _checking, ...rest } = payment;
  return rest;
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
