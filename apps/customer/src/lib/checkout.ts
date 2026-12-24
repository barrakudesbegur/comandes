import { z } from 'zod';

import { ApiProblem, type Order } from './api/index.ts';
import { isBeingCharged } from './charging.ts';
import { readJson, writeJson } from './storage.ts';

/**
 * The cart's order while it's paid on the bank's page (ADR 0015, 0017). The customer leaves the app to pay, so the order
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
  /**
   * It was placed asking to keep the card (`saveCard`): a placing sent again with its key must say the same, or the API
   * refuses the key.
   */
  readonly saveCard?: boolean;
}

const Stored = z.object({
  signature: z.string(),
  key: z.string(),
  orderId: z
    .string()
    .regex(/^ord_[0-9a-z]+$/u)
    .exactOptional(),
  saveCard: z.boolean().exactOptional(),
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

/**
 * The checkout's order as it is now. Right after a reload (Back from the bank's page) the customer's stream may not
 * have brought it yet: then it's read from the API (`fetchOrder`), so a «Pagar» never takes it for gone and places a
 * second order for the same cart, which could be paid twice. `undefined`: there's none, or it isn't this phone's
 * (no token, or the API doesn't know it). Anything else that fails is thrown: placing an order then could make two.
 */
export async function checkoutOrder<O>(
  orderId: string | undefined,
  loaded: (orderId: string) => O | undefined,
  fetchOrder: ((orderId: string) => Promise<O>) | undefined,
): Promise<O | undefined> {
  if (orderId === undefined) return undefined;
  const known = loaded(orderId);
  if (known !== undefined || fetchOrder === undefined) return known;
  try {
    return await fetchOrder(orderId);
  } catch (error) {
    if (error instanceof ApiProblem && error.code === 'notFound') return undefined;
    throw error;
  }
}

/** What the cart's «Pagar» on the bank's page does, given the order it placed before as it is now. */
export type CheckoutStep<O> =
  /** The same cart, and its order still waits for its payment: another try on it. */
  | { readonly kind: 'retry'; readonly order: O }
  /** It's paid already: never place another. */
  | { readonly kind: 'paid'; readonly order: O }
  /** A new order with `key`; the old one, still waiting for a cart that changed, is cancelled first. */
  | { readonly kind: 'place'; readonly key: string; readonly cancel?: O };

export function nextCheckoutStep<O extends Pick<Order, 'status'>>(
  checkout: Checkout | undefined,
  signature: string,
  previous: O | undefined,
  newKey: () => string,
): CheckoutStep<O> {
  switch (checkoutOutcome(previous)) {
    case 'paid':
      if (previous !== undefined) return { kind: 'paid', order: previous };
      break;
    case 'open':
      if (previous === undefined) break;
      return checkout?.signature === signature
        ? { kind: 'retry', order: previous }
        : { kind: 'place', key: newKey(), cancel: previous };
    case 'closed':
    case 'unknown':
      break;
  }
  // No order (or it's gone): the same key only to retry a placing that never got an answer. An order that came and
  // went needs a new one, or the API would answer with that old order again.
  const retrying = checkout?.signature === signature && checkout.orderId === undefined;
  return { kind: 'place', key: retrying ? checkout.key : newKey() };
}

/**
 * After `invalidTransition` on another try: `place` if the order expired or was cancelled meanwhile (a new order is
 * fine), `paid` if it moved on because it was paid, `stop` when the answer doesn't say. `wait`: a card is being charged
 * for it already.
 */
export function afterRefusedRetry(error: unknown): 'place' | 'paid' | 'wait' | 'stop' {
  if (isBeingCharged(error)) return 'wait';
  if (!(error instanceof ApiProblem) || error.problem?.code !== 'invalidTransition') return 'stop';
  const status = error.problem.orderStatus;
  if (status === 'expired' || status === 'cancelled') return 'place';
  return status === 'awaitingPayment' ? 'stop' : 'paid';
}
