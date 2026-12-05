import { z } from 'zod';

import type { Order } from './api/index.ts';
import { readJson, writeJson } from './storage.ts';

/**
 * The cart's order while it's paid on PAYCOMET's page (ADR 0015). The customer leaves the app to pay, so the order
 * and the key that placed it are kept on the phone: coming back to the cart (Back, or a reload) asks for another try
 * on the same order instead of placing a second one, and the cart is emptied once the order is paid, wherever that
 * shows (decided 5 Dec 2026: the cart is kept until the order is paid, as with Stripe).
 */

export interface Checkout {
  /** The order input it was placed with: the same cart and choices give the same signature. */
  readonly signature: string;
  /** Its `Idempotency-Key`. */
  readonly key: string;
  /** Once placed. */
  readonly orderId?: string;
}

const Stored = z.object({
  signature: z.string(),
  key: z.string(),
  orderId: z
    .string()
    .regex(/^ord_[0-9a-z]+$/u)
    .exactOptional(),
  at: z.number(),
});

/** An unpaid order expires after 15 minutes: an older checkout is only the memory of one. */
const TTL_MS = 30 * 60_000;

const key = (slug: string) => `checkout:${slug}`;

export function readCheckout(slug: string, nowMs = Date.now()): Checkout | undefined {
  const parsed = Stored.safeParse(readJson(key(slug)));
  if (!parsed.success || nowMs - parsed.data.at > TTL_MS) return undefined;
  const { at: _at, ...checkout } = parsed.data;
  return checkout;
}

export function writeCheckout(slug: string, checkout: Checkout | undefined, nowMs = Date.now()): void {
  writeJson(key(slug), checkout === undefined ? undefined : { ...checkout, at: nowMs });
}

/**
 * What became of the checkout's order: `paid` (empty the cart), `closed` (expired or cancelled: forget it and keep the
 * cart, to order again), `open` (still waiting for its payment), or `unknown` (not loaded yet).
 */
export function checkoutOutcome(order: Pick<Order, 'status'> | undefined): 'paid' | 'closed' | 'open' | 'unknown' {
  if (order === undefined) return 'unknown';
  if (order.status === 'cancelled' || order.status === 'expired') return 'closed';
  if (order.status === 'awaitingPayment') return 'open';
  return 'paid';
}
