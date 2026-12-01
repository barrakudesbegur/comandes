import { z } from 'zod';

/**
 * The Stripe objects comandes reads, with only the fields it uses (API version `STRIPE_API_VERSION`). Unknown
 * fields are ignored, so Stripe adding some never breaks a parse.
 */

/** comandes' metadata on its PaymentIntents and refunds. Stripe's Terminal app adds its own note. */
export const METADATA_KEYS = {
  eventId: 'comandes_event_id',
  orderId: 'comandes_order_id',
  paymentId: 'comandes_payment_id',
  refundId: 'comandes_refund_id',
  orderNumber: 'comandes_order_number',
  reason: 'comandes_reason',
  terminalNote: 'x_terminal_standalone_note',
  /** `true` on a Tap to Pay intent prepared before the press, for no order yet (until it's attached). */
  prepared: 'comandes_prepared',
} as const;

const Metadata = z.record(z.string(), z.string()).default({});

export const PAYMENT_INTENT_STATUSES = [
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
  'processing',
  'requires_capture',
  'canceled',
  'succeeded',
] as const;
export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export const StripePaymentIntent = z.object({
  id: z.string().startsWith('pi_'),
  object: z.literal('payment_intent'),
  amount: z.int().min(0),
  amount_received: z.int().min(0).default(0),
  currency: z.string(),
  status: z.enum(PAYMENT_INTENT_STATUSES),
  client_secret: z.string().nullable().default(null),
  capture_method: z.string(),
  payment_method_types: z.array(z.string()).default([]),
  latest_charge: z
    .union([z.string(), z.object({ id: z.string() })])
    .nullable()
    .default(null)
    .transform((charge) => (charge === null ? undefined : typeof charge === 'string' ? charge : charge.id)),
  last_payment_error: z
    .object({
      code: z.string().nullable().optional(),
      decline_code: z.string().nullable().optional(),
      message: z.string().nullable().optional(),
    })
    .nullable()
    .default(null),
  cancellation_reason: z.string().nullable().default(null),
  livemode: z.boolean(),
  metadata: Metadata,
  created: z.int(),
});
export type StripePaymentIntent = z.output<typeof StripePaymentIntent>;

export const REFUND_STATUSES = ['pending', 'requires_action', 'succeeded', 'failed', 'canceled'] as const;
export type StripeRefundStatus = (typeof REFUND_STATUSES)[number];

export const StripeRefund = z.object({
  id: z.string().startsWith('re_').or(z.string().startsWith('pyr_')),
  object: z.literal('refund'),
  amount: z.int().min(0),
  status: z.enum(REFUND_STATUSES),
  payment_intent: z
    .union([z.string(), z.object({ id: z.string() })])
    .nullable()
    .default(null)
    .transform((pi) => (pi === null ? undefined : typeof pi === 'string' ? pi : pi.id)),
  charge: z
    .union([z.string(), z.object({ id: z.string() })])
    .nullable()
    .default(null)
    .transform((charge) => (charge === null ? undefined : typeof charge === 'string' ? charge : charge.id)),
  failure_reason: z.string().nullable().default(null),
  metadata: Metadata,
  created: z.int(),
});
export type StripeRefund = z.output<typeof StripeRefund>;

export const StripeCharge = z.object({
  id: z.string().startsWith('ch_').or(z.string().startsWith('py_')),
  object: z.literal('charge'),
  amount: z.int().min(0),
  payment_intent: z
    .union([z.string(), z.object({ id: z.string() })])
    .nullable()
    .default(null)
    .transform((pi) => (pi === null ? undefined : typeof pi === 'string' ? pi : pi.id)),
  payment_method_details: z
    .object({
      type: z.string(),
      card_present: z
        .object({
          brand: z.string().nullable().default(null),
          last4: z.string().nullable().default(null),
          location: z.string().optional(),
          reader: z.string().optional(),
        })
        .optional(),
      interac_present: z
        .object({ brand: z.string().nullable().default(null), last4: z.string().nullable().default(null) })
        .optional(),
    })
    .nullable()
    .default(null),
  metadata: Metadata,
  created: z.int(),
});
export type StripeCharge = z.output<typeof StripeCharge>;

export const StripeLocation = z.object({
  id: z.string().startsWith('tml_'),
  object: z.literal('terminal.location'),
  display_name: z.string(),
  metadata: Metadata,
});

export const StripeConnectionToken = z.object({
  object: z.literal('terminal.connection_token'),
  secret: z.string().min(1),
  location: z.string().optional(),
});

export function stripeList<T extends z.ZodType>(item: T) {
  return z.object({ object: z.literal('list'), data: z.array(item), has_more: z.boolean() });
}

/** A webhook event: its object is parsed by type afterwards. */
export const StripeEvent = z.object({
  id: z.string().startsWith('evt_'),
  object: z.literal('event'),
  type: z.string(),
  api_version: z.string().nullable().default(null),
  created: z.int(),
  livemode: z.boolean(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
export type StripeEvent = z.output<typeof StripeEvent>;
