import type { Config } from '../../env.ts';
import { type StripePayments, stripePayments } from '../../integrations/stripe/payments.ts';

/**
 * The Stripe calls the payments make, through W3's module (`integrations/stripe/payments.ts`): PaymentIntents for the
 * customer's phone and for Tap to Pay (in a command's `prepare`), refunds and cancels (from the outbox).
 *
 * Tests swap in a fake with `setPaymentsGatewayForTests`, since workerd can't reach Stripe and the tests run in the
 * same isolate as the room.
 */

let override: StripePayments | undefined | null = null;

/** Replaces the Stripe calls in tests: a fake, `undefined` for "Stripe is off", or `null` to restore the real one. */
export function setPaymentsGatewayForTests(gateway: StripePayments | undefined | null): void {
  override = gateway;
}

/** The Stripe calls, or `undefined` while Stripe is off. */
export function paymentsGateway(env: Env, config: Config): StripePayments | undefined {
  return override === null ? stripePayments(env, config) : override;
}

export type { StripePayments } from '../../integrations/stripe/payments.ts';
