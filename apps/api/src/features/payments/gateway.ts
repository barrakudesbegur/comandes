import { onlineProviderFor, type PaymentProvider } from '@comandes/domain';

import type { Config } from '../../env.ts';
import { type PaycometPayments, paycometPayments } from '../../integrations/paycomet/payments.ts';
import { cachedProbe, checkRedsys, type RedsysPayments, redsysPayments } from '../../integrations/redsys/payments.ts';
import { type StripePayments, stripePayments } from '../../integrations/stripe/payments.ts';

/**
 * The provider calls the payments make: Stripe's through W3's module (`integrations/stripe/payments.ts`):
 * PaymentIntents for the customer's phone and for Tap to Pay (in a command's `prepare`), refunds and cancels (from the
 * outbox); PAYCOMET's (`integrations/paycomet/payments.ts`, ADR 0015): its page for an attempt, its state, refunds;
 * Redsys's (`integrations/redsys/payments.ts`, ADR 0017): the signed form of a try, its state, refunds, the probe.
 *
 * Tests swap in fakes with `setPaymentsGatewayForTests`, `setPaycometGatewayForTests` and `setRedsysGatewayForTests`,
 * since workerd can't reach Stripe, PAYCOMET or Redsys and the tests run in the same isolate as the room.
 */

let override: StripePayments | undefined | null = null;
let paycometOverride: PaycometPayments | undefined | null = null;
let redsysOverride: RedsysPayments | undefined | null = null;

/** Replaces the Stripe calls in tests: a fake, `undefined` for "Stripe is off", or `null` to restore the real one. */
export function setPaymentsGatewayForTests(gateway: StripePayments | undefined | null): void {
  override = gateway;
}

/** Replaces the PAYCOMET calls in tests: a fake, `undefined` for "PAYCOMET is off", or `null` for the real one. */
export function setPaycometGatewayForTests(gateway: PaycometPayments | undefined | null): void {
  paycometOverride = gateway;
}

/** Replaces the Redsys calls in tests: a fake, `undefined` for "Redsys is off", or `null` for the real one. */
export function setRedsysGatewayForTests(gateway: RedsysPayments | undefined | null): void {
  redsysOverride = gateway;
}

/** The Stripe calls, or `undefined` while Stripe is off. */
export function paymentsGateway(env: Env, config: Config): StripePayments | undefined {
  return override === null ? stripePayments(env, config) : override;
}

/** The PAYCOMET calls (the local fake's when it's on), or `undefined` while PAYCOMET is off. */
export function paycometGateway(_env: Env, config: Config): PaycometPayments | undefined {
  return paycometOverride === null ? paycometPayments(config) : paycometOverride;
}

/** The Redsys calls (the local fake's when it's on), or `undefined` while Redsys is off. */
export function redsysGateway(_env: Env, config: Config): RedsysPayments | undefined {
  return redsysOverride === null ? redsysPayments(config) : redsysOverride;
}

/** Whether customers can pay on their phone with Stripe: on, with its Payment Method Configuration. */
export function stripeOnlineAvailable(config: Config): boolean {
  return override === null ? config.stripe?.paymentMethodConfiguration !== undefined : override !== undefined;
}

/** Whether customers can pay on PAYCOMET's page here. */
export function paycometAvailable(config: Config): boolean {
  return paycometOverride === null ? config.paycomet !== undefined : paycometOverride !== undefined;
}

/**
 * Whether customers can pay on Redsys's page here: set up, and not refused by the last probe of its key (ADR 0017).
 * Until a probe has answered, it counts as working.
 */
export function redsysAvailable(config: Config): boolean {
  const on = redsysOverride === null ? config.redsys !== undefined : redsysOverride !== undefined;
  return on && (config.redsys === undefined || cachedProbe(config.redsys, Date.now()) !== 'rejected');
}

/**
 * Asks Redsys whether it takes our key, unless this isolate asked in the last 10 minutes (`checkRedsys`, 3 s at most).
 * Everything that lists or accepts Redsys (`availableProviders`, the event's views, the manager's switch) reads the
 * cached answer, so each runs this first: the room before its queries, the Worker before its event lists and the
 * switch. A no-op while Redsys is off.
 */
export async function warmRedsys(env: Env, config: Config): Promise<void> {
  const gateway = redsysGateway(env, config);
  if (config.redsys === undefined || gateway === undefined) return;
  await checkRedsys(config.redsys, gateway, Date.now());
}

/**
 * Whether Redsys takes our key: the probe's answer, asked at most every 10 minutes (`checkRedsys`). Only a clear
 * refusal counts against it; Redsys not answering doesn't.
 */
export async function redsysWorks(config: Config, gateway: RedsysPayments, nowMs: number): Promise<boolean> {
  if (config.redsys === undefined) return true;
  return (await checkRedsys(config.redsys, gateway, nowMs)) !== 'rejected';
}

/**
 * The providers set up in this environment, that a manager can choose (`Event.onlinePayments.available`), Redsys
 * first.
 */
export function availableProviders(config: Config): PaymentProvider[] {
  return [
    ...(redsysAvailable(config) ? (['redsys'] as const) : []),
    ...(stripeOnlineAvailable(config) ? (['stripe'] as const) : []),
    ...(paycometAvailable(config) ? (['paycomet'] as const) : []),
  ];
}

/**
 * The event's online provider (ADR 0017): the manager's choice, else Redsys where it's set up and working, else Stripe.
 * A choice that isn't set up here still counts: the public event then carries no block for it, and the apps pay with
 * Stripe.
 */
export function eventProvider(
  event: { readonly onlinePaymentProvider?: PaymentProvider | undefined },
  config: Config,
): PaymentProvider {
  return onlineProviderFor(event.onlinePaymentProvider, availableProviders(config));
}

export type { StripePayments } from '../../integrations/stripe/payments.ts';
export type { PaycometPayments } from '../../integrations/paycomet/payments.ts';
export type { RedsysPayments } from '../../integrations/redsys/payments.ts';
