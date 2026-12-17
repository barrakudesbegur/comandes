import type { EventStatus, PaymentChoice } from './enums.ts';
import { type Cents, cents, sumCents } from './money.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * Customer limits (domain.md › Customer limits).
 * - Customers may order anything unpaid: large orders wait for their money instead (`startsOnHold`, ADR 0018). Only a
 *   ceiling against a script or a prank is left, far above what anyone orders. Orders paid now don't count.
 * - Order creation is rate-limited mainly per customer token. The per-IP ceiling stays high, because hundreds of
 *   phones on mobile carriers share a few public IPv4 addresses (carrier-grade NAT).
 */
export interface UnpaidOrderLimits {
  readonly maxOpenOrders: number;
  readonly maxTotalCents: Cents;
}

/** The same at every event: a limit on abuse, not on customers. */
export const UNPAID_ORDER_CEILING: UnpaidOrderLimits = { maxOpenOrders: 10, maxTotalCents: cents(100_000) };

/** Cloudflare's rate-limit binding counts over 10 or 60 seconds. */
export const RATE_LIMIT_PERIODS = [10, 60] as const;
export type RateLimitPeriod = (typeof RATE_LIMIT_PERIODS)[number];

export interface RateLimit {
  readonly limit: number;
  readonly periodSeconds: RateLimitPeriod;
}

export interface CustomerRateLimits {
  /** New orders per customer token. */
  readonly ordersPerCustomer: RateLimit;
  /** New orders per IP address: a ceiling against floods, not the everyday limit. */
  readonly ordersPerIp: RateLimit;
  /** New customers per IP address. */
  readonly customersPerIp: RateLimit;
}

export const DEFAULT_CUSTOMER_RATE_LIMITS: CustomerRateLimits = {
  ordersPerCustomer: { limit: 5, periodSeconds: 60 },
  ordersPerIp: { limit: 300, periodSeconds: 60 },
  customersPerIp: { limit: 120, periodSeconds: 60 },
};

export interface CustomerOrderCheck {
  readonly eventStatus: EventStatus;
  readonly customerOrderingPaused: boolean;
  readonly customerBlocked: boolean;
  readonly limits: UnpaidOrderLimits;
  /** What the customer's open orders paid at handover still owe (one entry per order with something left to pay). */
  readonly openUnpaidBalances: readonly Cents[];
  readonly paymentChoice: PaymentChoice;
  readonly totalCents: Cents;
}

/**
 * Whether a customer may place this order now. In order: the event must be open, ordering not paused, the customer
 * not blocked, and an order paid at handover must fit under the ceiling.
 */
export function checkCustomerOrder(check: CustomerOrderCheck): Result<void, DomainProblem> {
  if (check.eventStatus !== 'open') return err({ code: 'eventNotOpen', eventStatus: check.eventStatus });
  if (check.customerOrderingPaused) return err({ code: 'orderingPaused' });
  if (check.customerBlocked) return err({ code: 'customerBlocked' });
  if (check.paymentChoice === 'payNow') return ok(undefined);
  const openOrders = check.openUnpaidBalances.length;
  const openTotalCents = sumCents(check.openUnpaidBalances);
  const { maxOpenOrders, maxTotalCents } = check.limits;
  if (openOrders + 1 > maxOpenOrders || openTotalCents + check.totalCents > maxTotalCents) {
    return err({ code: 'unpaidLimitReached', maxOpenOrders, maxTotalCents, openOrders, openTotalCents });
  }
  return ok(undefined);
}

/** Whether "Pagar quan m'ho portin" can be offered for an order of this total. */
export function canPayAtHandover(
  limits: UnpaidOrderLimits,
  openUnpaidBalances: readonly Cents[],
  totalCents: Cents,
): boolean {
  return (
    openUnpaidBalances.length + 1 <= limits.maxOpenOrders &&
    sumCents(openUnpaidBalances) + totalCents <= limits.maxTotalCents
  );
}
