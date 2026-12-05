import type { PaymentProvider } from '@comandes/domain';

import type { Config } from '../../env.ts';
import { type PaycometPayments, paycometPayments } from '../../integrations/paycomet/payments.ts';
import { type StripePayments, stripePayments } from '../../integrations/stripe/payments.ts';

/**
 * The provider calls the payments make: Stripe's through W3's module (`integrations/stripe/payments.ts`):
 * PaymentIntents for the customer's phone and for Tap to Pay (in a command's `prepare`), refunds and cancels (from the
 * outbox); PAYCOMET's (`integrations/paycomet/payments.ts`, ADR 0015): its page for an attempt, its state, refunds.
 *
 * Tests swap in fakes with `setPaymentsGatewayForTests` and `setPaycometGatewayForTests`, since workerd can't reach
 * Stripe or PAYCOMET and the tests run in the same isolate as the room.
 */

let override: StripePayments | undefined | null = null;
let paycometOverride: PaycometPayments | undefined | null = null;

/** Replaces the Stripe calls in tests: a fake, `undefined` for "Stripe is off", or `null` to restore the real one. */
export function setPaymentsGatewayForTests(gateway: StripePayments | undefined | null): void {
  override = gateway;
}

/** Replaces the PAYCOMET calls in tests: a fake, `undefined` for "PAYCOMET is off", or `null` for the real one. */
export function setPaycometGatewayForTests(gateway: PaycometPayments | undefined | null): void {
  paycometOverride = gateway;
}

/** The Stripe calls, or `undefined` while Stripe is off. */
export function paymentsGateway(env: Env, config: Config): StripePayments | undefined {
  return override === null ? stripePayments(env, config) : override;
}

/** The PAYCOMET calls (the local fake's when it's on), or `undefined` while PAYCOMET is off. */
export function paycometGateway(_env: Env, config: Config): PaycometPayments | undefined {
  return paycometOverride === null ? paycometPayments(config) : paycometOverride;
}

/** Whether customers can pay on their phone with Stripe: on, with its Payment Method Configuration. */
export function stripeOnlineAvailable(config: Config): boolean {
  return override === null ? config.stripe?.paymentMethodConfiguration !== undefined : override !== undefined;
}

/** Whether customers can pay on PAYCOMET's page here. */
export function paycometAvailable(config: Config): boolean {
  return paycometOverride === null ? config.paycomet !== undefined : paycometOverride !== undefined;
}

/** The providers set up in this environment, that a manager can choose (`Event.onlinePayments.available`). */
export function availableProviders(config: Config): PaymentProvider[] {
  return [
    ...(stripeOnlineAvailable(config) ? (['stripe'] as const) : []),
    ...(paycometAvailable(config) ? (['paycomet'] as const) : []),
  ];
}

export type { StripePayments } from '../../integrations/stripe/payments.ts';
export type { PaycometPayments } from '../../integrations/paycomet/payments.ts';
