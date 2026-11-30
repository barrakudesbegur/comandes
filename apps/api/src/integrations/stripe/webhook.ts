import { type EventId, parseId } from '@comandes/domain';

import { type Config, config } from '../../env.ts';
import { COMMANDS } from '../../room/handlers/index.ts';
import { roomFor } from '../../room/stub.ts';
import type { RoomReply } from '../../room/types.ts';
import { StripeClient } from './client.ts';
import { METADATA_KEYS, StripeCharge, StripeEvent, StripePaymentIntent, StripeRefund, stripeList } from './schemas.ts';
import { verifyStripeSignature } from './signature.ts';
import { eventIdForLocation } from './terminal.ts';

/**
 * `POST /v1/stripe/webhook`: Stripe's events, verified with the endpoint's signing secret, then handed to the
 * event's room as the commands W2a owns:
 * - `payment_intent.succeeded` / `.payment_failed` / `.canceled` (and `.processing`) of OUR intents (they carry
 *   `comandes_event_id`) → `payments.stripeIntentUpdated`;
 * - a succeeded `card_present` intent WITHOUT our metadata is a payment taken in Stripe's own Terminal app: its
 *   charge's Location says which event, and its note (`x_terminal_standalone_note`) which order →
 *   `payments.terminalAppPayment`, which matches it or keeps it as an unmatched payment;
 * - `refund.created` / `.updated` / `.failed`, and `charge.refunded` (each of its refunds) →
 *   `payments.stripeRefundUpdated`.
 * Anything else, and intents that aren't ours (quina's share the Stripe account), is acknowledged and ignored.
 *
 * Stripe retries for 3 days on anything but a 2xx, so the answer is 200 once the room has it (or it's not ours),
 * and 500 when the room or Stripe couldn't be reached. The room's commands are idempotent by state, because Stripe
 * delivers at least once and in no particular order.
 */

const MAX_BODY_BYTES = 256 * 1024;

export const STRIPE_COMMANDS = {
  intentUpdated: 'payments.stripeIntentUpdated',
  refundUpdated: 'payments.stripeRefundUpdated',
  terminalAppPayment: 'payments.terminalAppPayment',
} as const;

type Outcome = 'handled' | 'ignored' | 'retry';

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function stripeWebhook(
  env: Env,
  request: Request,
  _waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const cfg = config(env);
  const secret = cfg.stripe?.webhookSecret;
  if (cfg.stripe === undefined || secret === undefined) {
    return json(503, { error: 'featureDisabled', feature: 'stripeWebhooks' });
  }
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_BODY_BYTES) return json(413, { error: 'tooLarge' });
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return json(413, { error: 'tooLarge' });

  const check = await verifyStripeSignature(
    secret,
    request.headers.get('stripe-signature'),
    body,
    Math.floor(Date.now() / 1000),
  );
  if (!check.ok) return json(400, { error: 'badSignature', reason: check.reason });

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return json(400, { error: 'badJson' });
  }
  const event = StripeEvent.safeParse(raw);
  if (!event.success) return json(400, { error: 'notAnEvent' });
  if (event.data.livemode !== cfg.stripe.livemode) {
    console.warn('Stripe webhook from the other mode ignored', { id: event.data.id, livemode: event.data.livemode });
    return json(200, { received: true, ignored: true });
  }

  let outcome: Outcome;
  try {
    outcome = await handleStripeEvent(env, cfg, event.data);
  } catch (error) {
    console.error('Stripe webhook failed', { id: event.data.id, type: event.data.type, error });
    outcome = 'retry';
  }
  if (outcome === 'retry') return json(500, { error: 'retry' });
  return json(200, { received: true, ...(outcome === 'ignored' ? { ignored: true } : {}) });
}

const INTENT_EVENTS = {
  'payment_intent.succeeded': 'succeeded',
  'payment_intent.payment_failed': 'failed',
  'payment_intent.canceled': 'canceled',
  'payment_intent.processing': 'processing',
  'payment_intent.requires_action': 'requires_action',
  'payment_intent.amount_capturable_updated': 'requires_capture',
} as const;

function isIntentEvent(type: string): type is keyof typeof INTENT_EVENTS {
  return Object.hasOwn(INTENT_EVENTS, type);
}

const REFUND_EVENTS = new Set(['refund.created', 'refund.updated', 'refund.failed']);

export async function handleStripeEvent(env: Env, cfg: Config, event: StripeEvent): Promise<Outcome> {
  if (isIntentEvent(event.type)) {
    const intent = StripePaymentIntent.safeParse(event.data.object);
    if (!intent.success) return invalid(event);
    return handleIntent(env, cfg, intent.data, INTENT_EVENTS[event.type]);
  }
  if (REFUND_EVENTS.has(event.type)) {
    const refund = StripeRefund.safeParse(event.data.object);
    if (!refund.success) return invalid(event);
    return handleRefund(env, cfg, refund.data);
  }
  if (event.type === 'charge.refunded') {
    const charge = StripeCharge.safeParse(event.data.object);
    if (!charge.success) return invalid(event);
    const refunds = await stripe(cfg).request(stripeList(StripeRefund), 'GET', '/v1/refunds', {
      charge: charge.data.id,
      limit: 100,
    });
    let outcome: Outcome = 'ignored';
    for (const refund of refunds.data) {
      const result = await handleRefund(env, cfg, refund);
      if (result === 'retry') return 'retry';
      if (result === 'handled') outcome = 'handled';
    }
    return outcome;
  }
  return 'ignored';
}

function invalid(event: StripeEvent): Outcome {
  console.error('A Stripe event has an unexpected shape', { id: event.id, type: event.type });
  return 'ignored';
}

function stripe(cfg: Config): StripeClient {
  if (cfg.stripe === undefined) throw new Error('Stripe is off');
  return new StripeClient(cfg.stripe.secretKey);
}

function ourEvent(metadata: Readonly<Record<string, string>>): EventId | undefined {
  return parseId('event', metadata[METADATA_KEYS.eventId]);
}

async function handleIntent(
  env: Env,
  cfg: Config,
  intent: StripePaymentIntent,
  status: (typeof INTENT_EVENTS)[keyof typeof INTENT_EVENTS],
): Promise<Outcome> {
  const eventId = ourEvent(intent.metadata);
  if (eventId !== undefined) {
    const orderId = parseId('order', intent.metadata[METADATA_KEYS.orderId]);
    const paymentId = parseId('payment', intent.metadata[METADATA_KEYS.paymentId]);
    const failure = intent.last_payment_error;
    const failureReason =
      status === 'failed'
        ? (failure?.decline_code ?? failure?.code ?? 'payment_failed')
        : status === 'canceled'
          ? (intent.cancellation_reason ?? undefined)
          : undefined;
    return dispatch(env, eventId, STRIPE_COMMANDS.intentUpdated, {
      paymentIntentId: intent.id,
      ...(orderId === undefined ? {} : { orderId }),
      ...(paymentId === undefined ? {} : { paymentId }),
      status,
      amountCents: status === 'succeeded' ? intent.amount_received : intent.amount,
      currency: intent.currency,
      ...(failureReason === undefined ? {} : { failureReason }),
    });
  }
  const cardPresent = intent.payment_method_types.some((type) => type === 'card_present' || type === 'interac_present');
  if (status !== 'succeeded' || !cardPresent || intent.latest_charge === undefined) return 'ignored';

  // Stripe's own Terminal app: which event is the reader's Location.
  const charge = await stripe(cfg).request(
    StripeCharge,
    'GET',
    `/v1/charges/${encodeURIComponent(intent.latest_charge)}`,
  );
  const present = charge.payment_method_details?.card_present;
  const locationId = present?.location;
  if (locationId === undefined) return 'ignored';
  const terminalEventId = await eventIdForLocation(env.DB, locationId);
  if (terminalEventId === undefined) {
    console.warn('A Terminal payment at a Location of no event', { paymentIntentId: intent.id, locationId });
    return 'ignored';
  }
  const note = intent.metadata[METADATA_KEYS.terminalNote]?.trim();
  return dispatch(env, terminalEventId, STRIPE_COMMANDS.terminalAppPayment, {
    paymentIntentId: intent.id,
    amountCents: intent.amount_received,
    ...(note === undefined || note === '' ? {} : { note }),
    ...(present?.brand === null || present?.brand === undefined ? {} : { cardBrand: present.brand }),
    ...(present?.last4 === null || present?.last4 === undefined || !/^\d{4}$/u.test(present.last4)
      ? {}
      : { last4: present.last4 }),
    takenAt: new Date(charge.created * 1000).toISOString(),
  });
}

async function handleRefund(env: Env, cfg: Config, refund: StripeRefund): Promise<Outcome> {
  if (refund.payment_intent === undefined) return 'ignored';
  let eventId = ourEvent(refund.metadata);
  if (eventId === undefined) {
    // A refund made in the Dashboard: the intent says whose it is (ours, or a Terminal app payment's Location).
    const intent = await stripe(cfg).request(
      StripePaymentIntent,
      'GET',
      `/v1/payment_intents/${encodeURIComponent(refund.payment_intent)}`,
    );
    eventId = ourEvent(intent.metadata);
    if (eventId === undefined && intent.latest_charge !== undefined) {
      const charge = await stripe(cfg).request(
        StripeCharge,
        'GET',
        `/v1/charges/${encodeURIComponent(intent.latest_charge)}`,
      );
      const locationId = charge.payment_method_details?.card_present?.location;
      if (locationId !== undefined) eventId = await eventIdForLocation(env.DB, locationId);
    }
    if (eventId === undefined) return 'ignored';
  }
  const refundId = parseId('refund', refund.metadata[METADATA_KEYS.refundId]);
  return dispatch(env, eventId, STRIPE_COMMANDS.refundUpdated, {
    stripeRefundId: refund.id,
    paymentIntentId: refund.payment_intent,
    ...(refundId === undefined ? {} : { refundId }),
    status: refund.status,
    amountCents: refund.amount,
    ...(refund.failure_reason === null ? {} : { failureReason: refund.failure_reason }),
  });
}

/** Problems that won't go away by delivering again: answered 200 and logged. */
const PERMANENT = new Set(['notFound', 'validation', 'invalidTransition', 'conflict', 'forbidden']);

/**
 * Runs one of W2a's commands in the event's room, as the system. Its name is checked against the room's registry
 * first: while it isn't registered yet, Stripe is asked to retry (it does for 3 days).
 */
async function dispatch(env: Env, eventId: EventId, command: string, input: Record<string, unknown>): Promise<Outcome> {
  if (!Object.hasOwn(COMMANDS, command)) {
    console.error(`Room command ${command} isn't registered: Stripe will retry`);
    return 'retry';
  }
  let reply: RoomReply;
  try {
    reply = await roomFor(env, eventId).execute({ command, input, caller: { kind: 'system' }, eventId });
  } catch (error) {
    console.error('EventRoom unreachable from the Stripe webhook', error);
    return 'retry';
  }
  return outcomeOf(reply, command, eventId);
}

function outcomeOf(reply: RoomReply, command: string, eventId: EventId): Outcome {
  if (reply.ok) return 'handled';
  if (PERMANENT.has(reply.problem.code)) {
    console.warn(`Stripe webhook: ${command} refused`, { eventId, problem: reply.problem });
    return 'ignored';
  }
  console.error(`Stripe webhook: ${command} failed`, { eventId, problem: reply.problem });
  return 'retry';
}
