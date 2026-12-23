import type { PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';

/**
 * A card comandes was asked to charge (typed on our page or kept, ADR 0021), while nobody knows what became of it.
 * `chargingAt` on the payment says two things:
 * - somebody has to find out: it's **unresolved** (`isUnresolved`) until Redsys's word, or the alarm, settles it;
 * - nobody else may pay the order meanwhile: it's **locked** (`isLocked`).
 *
 * The alarm ends both, but it asks Redsys about one payment at a time, and Redsys may take 10 s to answer each. So the
 * lock also runs out by the clock: an order is never kept waiting for an alarm that's late.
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

/** The lock's own end, a minute after the alarm should have let go. */
const LOCK_MS = HOLD_MS + 60_000;

/** Redsys has been asked to charge it, and nobody knows yet what became of it. */
export function isUnresolved(payment: PaymentDoc): payment is PaymentDoc & { readonly chargingAt: string } {
  return payment.status === 'pending' && payment.chargingAt !== undefined;
}

/** How long ago Redsys was asked, for one that's unresolved. */
export function chargingFor(payment: PaymentDoc, nowMs: number): number | undefined {
  return isUnresolved(payment) ? nowMs - ms(payment.chargingAt) : undefined;
}

/** Whether it keeps other phone payments from starting on its order. */
export function isLocked(payment: PaymentDoc, nowMs: number): boolean {
  const charging = chargingFor(payment, nowMs);
  return charging !== undefined && charging < LOCK_MS;
}

/** When the order's last lock ends by itself, if it has one. */
export function lockedUntil(payments: readonly PaymentDoc[]): number | undefined {
  const ends = payments.filter(isUnresolved).map((payment) => ms(payment.chargingAt) + LOCK_MS);
  return ends.length === 0 ? undefined : Math.max(...ends);
}

/**
 * Without the marks of a charge or a check: it's settled, let go, or cancelled with its order. After a charge its polls
 * start over, on any payment's times (they counted from the charge until now), so money that was taken is still found.
 */
export function withoutCharge(payment: PaymentDoc): PaymentDoc {
  const { chargingAt, checking: _checking, ...rest } = payment;
  if (chargingAt === undefined) return rest;
  const { polls: _polls, ...fresh } = rest;
  return fresh;
}
