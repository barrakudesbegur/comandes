import { ApiProblem, isRetryable, newIdempotencyKey, type Order } from './api/index.ts';
import { backoffDelay } from './api/sse.ts';

/**
 * A card the API charges itself, typed here or kept (ADR 0020, 0021): it's sent once, and while nobody knows what became
 * of it the page says «Confirmant el pagament…» and offers no other way to pay. The API says so on the order
 * (`Payment.confirming`), so a reload, another tab and the pay QR all know.
 */

/** A card is being charged for the order, or was and nobody knows yet. */
export function beingCharged(order: Pick<Order, 'payments'>): boolean {
  return order.payments.some((payment) => payment.method === 'customerPhone' && payment.confirming === true);
}

/** The API refused another payment because of it. */
export function isBeingCharged(error: unknown): boolean {
  return error instanceof ApiProblem && error.code === 'conflict';
}

/** What the order owes changed meanwhile: it has to be read again. */
export function isAmountChanged(error: unknown): boolean {
  return error instanceof ApiProblem && error.code === 'amountChanged';
}

/** Nobody knows yet: wait for the order. */
export interface Unresolved {
  readonly outcome: 'pending';
}

/**
 * Sends it, with one key for the tap: a brief drop asks again with the same key, so the card is never charged twice. The
 * API may still be working on the first one (`idempotencyKeyInUse`): that's waited for too. If no answer comes at all,
 * `stands` asks whether it's being charged all the same, or was.
 */
export async function sendCharge<A>(
  send: (key: string) => Promise<A>,
  stands: () => Promise<boolean>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<A | Unresolved> {
  const key = newIdempotencyKey();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send(key);
    } catch (error) {
      if (isBeingCharged(error)) return { outcome: 'pending' };
      // Switched off: asking again changes nothing.
      const off = error instanceof ApiProblem && error.code === 'featureDisabled';
      if (off || !isRetryable(error)) throw error;
      if (attempt >= 4) {
        if (await stands().catch(() => false)) return { outcome: 'pending' };
        throw error;
      }
      await wait(backoffDelay(attempt));
    }
  }
}
