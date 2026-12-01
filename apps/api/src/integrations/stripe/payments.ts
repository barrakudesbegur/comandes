import type { z } from 'zod';

import type { StripePublic } from '@comandes/contract';
import type { Cents, EventId, OrderId, PaymentId, RefundId, RefundReason } from '@comandes/domain';

import type { Config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { StripeApiError, StripeClient, type StripeParams, toStripeProblem } from './client.ts';
import {
  METADATA_KEYS,
  type PaymentIntentStatus,
  StripePaymentIntent,
  StripeRefund,
  type StripeRefundStatus,
} from './schemas.ts';

/**
 * The PaymentIntents and refunds W2a's payments make (the interface agreed with W2a). Intents are created in a
 * command's `prepare`, with an idempotency key minted there; refunds and cancels run from W2a's own alarm-driven
 * outbox, keyed by our `ref_` / `pay_` ids, so a retry never moves money twice.
 *
 * Every PaymentIntent carries comandes' metadata (event, order, payment, order number): the Stripe webhook routes it
 * to the event's room by it, and a PaymentIntent without it (quina's, on the same Stripe account) is never ours.
 */

export interface IntentInput {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly paymentId: PaymentId;
  readonly amountCents: Cents;
  readonly orderNumber?: number;
  readonly description: string;
  readonly idempotencyKey: string;
}

/** A Tap to Pay intent prepared before the press, for no order yet (Apple's review guide, 5.6). */
export interface PreparedIntentInput {
  readonly eventId: EventId;
  readonly amountCents: Cents;
  readonly description: string;
  readonly idempotencyKey: string;
}

/** What a prepared intent gets once it's attached to its payment: the order's metadata, as any other intent has. */
export interface IntentAttachInput {
  readonly paymentIntentId: string;
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly paymentId: PaymentId;
  readonly orderNumber?: number;
  readonly description: string;
  readonly idempotencyKey: string;
}

export interface IntentResult {
  readonly id: string;
  readonly clientSecret: string;
  readonly status: PaymentIntentStatus;
}

export interface RefundCall {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly refundId: RefundId;
  readonly paymentIntentId: string;
  readonly amountCents: Cents;
  readonly reason: RefundReason;
  readonly idempotencyKey: string;
}

export interface RefundResult {
  readonly id: string;
  readonly status: StripeRefundStatus;
  readonly failureReason?: string;
}

export interface StripePayments {
  /**
   * The customer's own phone (Stripe.js). The fixed shape of the deferred-intent flow: this amount in EUR,
   * automatic payment methods narrowed by the Payment Method Configuration (PublicEvent.stripe
   * .paymentMethodConfiguration: card, Apple Pay and Google Pay), `automatic_async` capture
   * (PublicEvent.stripe.captureMethod), no `setup_future_usage`. Answers `featureDisabled` without a configuration.
   */
  createOnlineIntent: (input: IntentInput) => Promise<IntentResult>;
  /** Tap to Pay: a `card_present` intent the Stripe Terminal SDK confirms on the member's phone, captured at once. */
  createTerminalIntent: (input: IntentInput) => Promise<IntentResult>;
  /**
   * Tap to Pay ahead of the press: a `card_present` intent like `createTerminalIntent`'s, carrying only the event
   * (and `comandes_prepared`), so the webhook still routes it to the event's room.
   */
  createPreparedIntent: (input: PreparedIntentInput) => Promise<IntentResult>;
  /** A prepared intent attached to its payment: its metadata and description, as if it had been made for it. */
  attachIntent: (input: IntentAttachInput) => Promise<void>;
  retrieveIntent: (paymentIntentId: string) => Promise<IntentResult & { readonly amountReceivedCents: number }>;
  /** Cancels an intent nobody paid. One that already succeeded must be refunded instead. */
  cancelIntent: (paymentIntentId: string, idempotencyKey: string) => Promise<'canceled' | 'alreadySucceeded' | 'gone'>;
  /** Captures an intent waiting in `requires_capture` (none of ours, unless created with manual capture). */
  captureIntent: (paymentIntentId: string, idempotencyKey: string, amountCents?: Cents) => Promise<IntentResult>;
  refund: (call: RefundCall) => Promise<RefundResult>;
}

/** Whether card payments are on: the secret and publishable keys are both set (src/env.ts). */
export function stripeEnabled(config: Config): boolean {
  return config.stripe !== undefined;
}

/**
 * PublicEvent.stripe (and Event.stripe): left out while Stripe is off, and while it has no Payment Method
 * Configuration, so customer apps offer only paying at handover rather than every method the account enables.
 */
export function stripeBlock(config: Config): { readonly stripe?: z.output<typeof StripePublic> } {
  const stripe = config.stripe;
  if (stripe?.paymentMethodConfiguration === undefined) return {};
  return {
    stripe: {
      publishableKey: stripe.publishableKey,
      livemode: stripe.livemode,
      captureMethod: 'automatic_async',
      paymentMethodConfiguration: stripe.paymentMethodConfiguration,
    },
  };
}

/** The Stripe calls, or `undefined` while Stripe is off (callers answer `featureDisabled`). */
export function stripePayments(_env: Env, config: Config): StripePayments | undefined {
  const stripe = config.stripe;
  return stripe === undefined
    ? undefined
    : paymentsWith(new StripeClient(stripe.secretKey), {
        ...(stripe.paymentMethodConfiguration === undefined
          ? {}
          : { paymentMethodConfiguration: stripe.paymentMethodConfiguration }),
      });
}

/** Like `stripePayments`, but answers `featureDisabled` when Stripe is off. */
export function requireStripePayments(
  env: Env,
  config: Config,
  feature: 'onlinePayments' | 'tapToPay',
): StripePayments {
  const payments = stripePayments(env, config);
  if (payments === undefined) throw new ApiProblem('featureDisabled', { feature });
  return payments;
}

const MAX_DESCRIPTION = 1000;

function checkAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`A Stripe amount must be a positive whole number of cents, got ${String(amountCents)}`);
  }
}

function checkKey(key: string): void {
  if (key === '' || key.length > 255) throw new RangeError('A Stripe idempotency key has 1 to 255 characters');
}

function intentMetadata(input: IntentInput): StripeParams {
  return {
    [METADATA_KEYS.eventId]: input.eventId,
    [METADATA_KEYS.orderId]: input.orderId,
    [METADATA_KEYS.paymentId]: input.paymentId,
    ...(input.orderNumber === undefined ? {} : { [METADATA_KEYS.orderNumber]: input.orderNumber }),
  };
}

/** Stripe's own refund reasons: an overpayment is a duplicate charge; anything else the customer asked for. */
function stripeRefundReason(reason: RefundReason): 'duplicate' | 'requested_by_customer' {
  return reason === 'overpaid' ? 'duplicate' : 'requested_by_customer';
}

function intentResult(intent: StripePaymentIntent): IntentResult {
  if (intent.client_secret === null) throw new Error(`PaymentIntent ${intent.id} came back without a client secret`);
  return { id: intent.id, clientSecret: intent.client_secret, status: intent.status };
}

export interface PaymentsOptions {
  /** The `pmc_…` every online PaymentIntent uses. Without it, `createOnlineIntent` answers `featureDisabled`. */
  readonly paymentMethodConfiguration?: string;
}

export function paymentsWith(client: StripeClient, options: PaymentsOptions = {}): StripePayments {
  async function call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw toStripeProblem(error);
    }
  }

  async function createIntent(input: IntentInput, shape: StripeParams): Promise<IntentResult> {
    checkAmount(input.amountCents);
    checkKey(input.idempotencyKey);
    return call(async () => {
      const intent = await client.request(
        StripePaymentIntent,
        'POST',
        '/v1/payment_intents',
        {
          amount: input.amountCents,
          currency: 'eur',
          description: input.description.slice(0, MAX_DESCRIPTION),
          metadata: intentMetadata(input),
          ...shape,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (intent.amount !== input.amountCents || intent.currency !== 'eur') {
        // A reused idempotency key with other parameters: Stripe would have refused, so this is a bug.
        throw new Error(`PaymentIntent ${intent.id} doesn't match what was asked for`);
      }
      return intentResult(intent);
    });
  }

  return {
    async createOnlineIntent(input) {
      const configuration = options.paymentMethodConfiguration;
      // Fail safe: without the configuration, Elements would offer every method the account enables.
      if (configuration === undefined) throw new ApiProblem('featureDisabled', { feature: 'onlinePayments' });
      return createIntent(input, {
        automatic_payment_methods: { enabled: true },
        payment_method_configuration: configuration,
        capture_method: 'automatic_async',
      });
    },

    // `allowed_payment_method_types`: since the endive API version (STRIPE_API_VERSION) Stripe refuses the old
    // `payment_method_types` parameter with a 400 (`payment_method_types_no_longer_supported`; found filming Tap to
    // Pay on 1 Dec). The PaymentIntent still reports `payment_method_types`, which the webhook reads.
    createTerminalIntent: (input) =>
      createIntent(input, { allowed_payment_method_types: ['card_present'], capture_method: 'automatic' }),

    async createPreparedIntent(input) {
      checkAmount(input.amountCents);
      checkKey(input.idempotencyKey);
      return call(async () => {
        const intent = await client.request(
          StripePaymentIntent,
          'POST',
          '/v1/payment_intents',
          {
            amount: input.amountCents,
            currency: 'eur',
            description: input.description.slice(0, MAX_DESCRIPTION),
            metadata: { [METADATA_KEYS.eventId]: input.eventId, [METADATA_KEYS.prepared]: 'true' },
            allowed_payment_method_types: ['card_present'],
            capture_method: 'automatic',
          },
          { idempotencyKey: input.idempotencyKey },
        );
        if (intent.amount !== input.amountCents || intent.currency !== 'eur') {
          throw new Error(`PaymentIntent ${intent.id} doesn't match what was asked for`);
        }
        return intentResult(intent);
      });
    },

    async attachIntent(input) {
      checkKey(input.idempotencyKey);
      await call(() =>
        client.request(
          StripePaymentIntent,
          'POST',
          `/v1/payment_intents/${encodeURIComponent(input.paymentIntentId)}`,
          {
            description: input.description.slice(0, MAX_DESCRIPTION),
            // An empty value removes a key: the intent isn't a prepared one any more.
            metadata: {
              [METADATA_KEYS.eventId]: input.eventId,
              [METADATA_KEYS.orderId]: input.orderId,
              [METADATA_KEYS.paymentId]: input.paymentId,
              ...(input.orderNumber === undefined ? {} : { [METADATA_KEYS.orderNumber]: input.orderNumber }),
              [METADATA_KEYS.prepared]: '',
            },
          },
          { idempotencyKey: input.idempotencyKey },
        ),
      );
    },

    async retrieveIntent(paymentIntentId) {
      const intent = await call(() =>
        client.request(StripePaymentIntent, 'GET', `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`),
      );
      return { ...intentResult(intent), amountReceivedCents: intent.amount_received };
    },

    async cancelIntent(paymentIntentId, idempotencyKey) {
      checkKey(idempotencyKey);
      const path = `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`;
      try {
        const intent = await client.request(
          StripePaymentIntent,
          'POST',
          `${path}/cancel`,
          { cancellation_reason: 'abandoned' },
          { idempotencyKey },
        );
        return intent.status === 'succeeded' ? 'alreadySucceeded' : 'canceled';
      } catch (error) {
        if (!(error instanceof StripeApiError)) throw toStripeProblem(error);
        if (error.status === 404 || error.code === 'resource_missing') return 'gone';
        if (error.code !== 'payment_intent_unexpected_state') throw toStripeProblem(error);
      }
      // It can't be cancelled from the state it's in: see which state.
      const intent = await call(() => client.request(StripePaymentIntent, 'GET', path));
      switch (intent.status) {
        case 'succeeded':
          return 'alreadySucceeded';
        case 'canceled':
          return 'canceled';
        default:
          // `processing`: a bank is deciding. Try again later.
          throw new ApiProblem('paymentProviderUnavailable', { retryAfterSeconds: 30 });
      }
    },

    async captureIntent(paymentIntentId, idempotencyKey, amountCents) {
      checkKey(idempotencyKey);
      if (amountCents !== undefined) checkAmount(amountCents);
      const intent = await call(() =>
        client.request(
          StripePaymentIntent,
          'POST',
          `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/capture`,
          amountCents === undefined ? {} : { amount_to_capture: amountCents },
          { idempotencyKey },
        ),
      );
      return intentResult(intent);
    },

    async refund(refundCall) {
      checkAmount(refundCall.amountCents);
      checkKey(refundCall.idempotencyKey);
      const refund = await call(() =>
        client.request(
          StripeRefund,
          'POST',
          '/v1/refunds',
          {
            payment_intent: refundCall.paymentIntentId,
            amount: refundCall.amountCents,
            reason: stripeRefundReason(refundCall.reason),
            metadata: {
              [METADATA_KEYS.eventId]: refundCall.eventId,
              [METADATA_KEYS.orderId]: refundCall.orderId,
              [METADATA_KEYS.refundId]: refundCall.refundId,
              [METADATA_KEYS.reason]: refundCall.reason,
            },
          },
          { idempotencyKey: refundCall.idempotencyKey },
        ),
      );
      if (refund.amount !== refundCall.amountCents) {
        throw new Error(`Refund ${refund.id} doesn't match what was asked for`);
      }
      return {
        id: refund.id,
        status: refund.status,
        ...(refund.failure_reason === null ? {} : { failureReason: refund.failure_reason }),
      };
    },
  };
}
