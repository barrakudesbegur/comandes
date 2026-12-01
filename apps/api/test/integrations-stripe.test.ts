import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { Stripe } from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cents, type EventId, type OrderId, type PaymentId, type RefundId } from '@comandes/domain';

import { app } from '../src/app.ts';
import { config } from '../src/env.ts';
import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { encodeForm, STRIPE_API_VERSION, StripeClient } from '../src/integrations/stripe/client.ts';
import { paymentsWith, stripeBlock } from '../src/integrations/stripe/payments.ts';
import { stripeSignature, verifyStripeSignature } from '../src/integrations/stripe/signature.ts';
import { parseVenueAddress } from '../src/integrations/stripe/terminal.ts';
import { eventIdOf, person } from './event-fixtures.ts';
import { createEvent, expectStatus, field, idempotencyKey, ORIGIN, text } from './helpers.ts';
import { customerOrder, fakeStripe, getOrder, line, memberOrder, openNight, PICKUP } from './order-fixtures.ts';
import { cardPresentCharge, paymentIntent, refund, stripeEvent, terminalAppIntent } from './stripe-payloads.ts';

/**
 * W3's Stripe: the typed client, the PaymentIntents and refunds W2a's payments make, Terminal Locations and
 * connection tokens, and the webhook route. Stripe is stubbed at the fetch level (the Worker shares the tests'
 * isolate); its responses are the recorded shapes in stripe-payloads.ts.
 */

const WEBHOOK_SECRET = 'whsec_test_3f1b2c4d5e6f708192a3b4c5d6e7f809';

/** A Payment Method Configuration id for the tests (vitest.config.ts › bindings). */
const PMC = 'pmc_TestSandbox1';

/** The test env with Stripe on (the shared one has it `disabled`). */
const stripeEnv = {
  ...env,
  STRIPE_SECRET_KEY: 'rk_test_comandes',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_comandes',
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
};

/** Stripe on, but without a Payment Method Configuration. */
const noConfigurationEnv = { ...stripeEnv, STRIPE_PAYMENT_METHOD_CONFIGURATION: '' as const };

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
}

type Handler = (request: Captured) => Response | Promise<Response>;

/** Stubs fetch to Stripe; anything else goes to the real fetch. */
function stubStripe(handler: Handler): Captured[] {
  const captured: Captured[] = [];
  const original = globalThis.fetch.bind(globalThis);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.startsWith('https://api.stripe.com/')) return original(request);
    const body = new TextDecoder().decode(await request.arrayBuffer());
    const entry = { url: request.url, method: request.method, headers: request.headers, body };
    captured.push(entry);
    return handler(entry);
  });
  return captured;
}

function form(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}

async function callApp(path: string, init: RequestInit, environment: Env = stripeEnv) {
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`${ORIGIN}/v1${path}`, init), environment, ctx);
  await waitOnExecutionContext(ctx);
  const textBody = await response.text();
  let body: unknown = textBody;
  try {
    body = textBody === '' ? undefined : JSON.parse(textBody);
  } catch {
    // Not JSON.
  }
  return { status: response.status, headers: response.headers, body, response };
}

async function postWebhook(event: unknown, options: { readonly secret?: string; readonly timestamp?: number } = {}) {
  const body = JSON.stringify(event);
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = await stripeSignature(options.secret ?? WEBHOOK_SECRET, timestamp, body);
  return callApp('/stripe/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=${String(timestamp)},v1=${signature}` },
    body,
  });
}

const EVENT_ID = 'evt_01jfaaaaaaaaaaaaaaaaaaaaaa' as const;
const ORDER_ID = 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa' as const;
const PAYMENT_ID = 'pay_01jfaaaaaaaaaaaaaaaaaaaaaa' as const;
const REFUND_ID = 'ref_01jfaaaaaaaaaaaaaaaaaaaaaa' as const;

function ids() {
  const eventId = eventIdOf(EVENT_ID) as EventId; // eventIdOf checked the format; the others share it.
  return {
    eventId,
    orderId: ORDER_ID as OrderId, // A well-formed order id (same pattern as the event's, checked above).
    paymentId: PAYMENT_ID as PaymentId, // Same.
    refundId: REFUND_ID as RefundId, // Same.
  };
}

beforeEach(() => {
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  setPaymentsGatewayForTests(null);
});

describe('the Stripe client', () => {
  it('pins the API version of the installed stripe package', () => {
    expect(STRIPE_API_VERSION).toBe(Stripe.API_VERSION);
  });

  it('form-encodes nested params the way Stripe reads them', () => {
    expect(
      encodeForm({
        amount: 1250,
        automatic_payment_methods: { enabled: true },
        payment_method_types: ['card_present'],
        metadata: { comandes_order_id: 'ord_1', skipped: undefined },
        description: 'Comanda 12 · Quina',
      }),
    ).toBe(
      'amount=1250&automatic_payment_methods%5Benabled%5D=true&payment_method_types%5B0%5D=card_present' +
        '&metadata%5Bcomandes_order_id%5D=ord_1&description=Comanda%2012%20%C2%B7%20Quina',
    );
  });

  it('creates the online PaymentIntent in the deferred-intent shape, with comandes’ metadata and the key', async () => {
    const captured = stubStripe(() => Response.json(paymentIntent({ status: 'requires_payment_method' })));
    const payments = paymentsWith(new StripeClient('rk_test_comandes'), { paymentMethodConfiguration: PMC });
    const result = await payments.createOnlineIntent({
      ...ids(),
      amountCents: cents(1250),
      orderNumber: 12,
      description: 'Comanda 12 · Quina Musical 2026',
      idempotencyKey: 'pay_01jfaaaaaaaaaaaaaaaaaaaaaa',
    });
    expect(result).toEqual({
      id: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg',
      clientSecret: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg_secret_9vQyTz8LmNoPqRsTuVwXyZ012',
      status: 'requires_payment_method',
    });
    const [request] = captured;
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('https://api.stripe.com/v1/payment_intents');
    expect(request?.headers.get('stripe-version')).toBe(STRIPE_API_VERSION);
    expect(request?.headers.get('idempotency-key')).toBe('pay_01jfaaaaaaaaaaaaaaaaaaaaaa');
    expect(request?.headers.get('authorization')).toBe('Bearer rk_test_comandes');
    const params = form(request?.body ?? '');
    expect(params).toEqual({
      amount: '1250',
      currency: 'eur',
      description: 'Comanda 12 · Quina Musical 2026',
      'automatic_payment_methods[enabled]': 'true',
      payment_method_configuration: PMC,
      capture_method: 'automatic_async',
      'metadata[comandes_event_id]': EVENT_ID,
      'metadata[comandes_order_id]': ORDER_ID,
      'metadata[comandes_payment_id]': PAYMENT_ID,
      'metadata[comandes_order_number]': '12',
    });
    expect(params).not.toHaveProperty('setup_future_usage');
  });

  it('creates card_present intents for Tap to Pay, captured at once', async () => {
    const captured = stubStripe(() =>
      Response.json(paymentIntent({ status: 'requires_payment_method', payment_method_types: ['card_present'] })),
    );
    await paymentsWith(new StripeClient('rk_test_comandes'), { paymentMethodConfiguration: PMC }).createTerminalIntent({
      ...ids(),
      amountCents: cents(1250),
      description: 'Comanda 12',
      idempotencyKey: 'key-1',
    });
    const params = form(captured[0]?.body ?? '');
    // The endive API version refuses `payment_method_types` (400); `allowed_payment_method_types` replaces it.
    expect(params['allowed_payment_method_types[0]']).toBe('card_present');
    expect(params).not.toHaveProperty('payment_method_types[0]');
    expect(params['capture_method']).toBe('automatic');
    expect(params).not.toHaveProperty('automatic_payment_methods[enabled]');
    // The configuration is for the customer's own phone; card_present intents never take it.
    expect(params).not.toHaveProperty('payment_method_configuration');
  });

  it('refuses online intents without a Payment Method Configuration, before calling Stripe', async () => {
    const captured = stubStripe(() => Response.json(paymentIntent({ status: 'requires_payment_method' })));
    const payments = paymentsWith(new StripeClient('rk_test_comandes'));
    const input = { ...ids(), amountCents: cents(1250), description: 'x', idempotencyKey: 'key-no-pmc' };
    await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({
      code: 'featureDisabled',
      data: { feature: 'onlinePayments' },
    });
    expect(captured).toHaveLength(0);
    // Tap to Pay doesn't need it.
    await expect(payments.createTerminalIntent(input)).resolves.toMatchObject({ id: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg' });
  });

  it('answers paymentFailed for a declined card, and retries a 500 once with the same key', async () => {
    const declined = stubStripe(() =>
      Response.json(
        { error: { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds', message: 'No' } },
        { status: 402 },
      ),
    );
    const payments = paymentsWith(new StripeClient('rk_test_comandes'), { paymentMethodConfiguration: PMC });
    const input = { ...ids(), amountCents: cents(1250), description: 'x', idempotencyKey: 'key-2' };
    await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({
      code: 'paymentFailed',
      data: { declineCode: 'insufficient_funds' },
    });
    expect(declined).toHaveLength(1);
    vi.restoreAllMocks();

    const failing = stubStripe(() =>
      Response.json({ error: { type: 'api_error', message: 'Stripe is having a moment' } }, { status: 500 }),
    );
    await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({ code: 'paymentProviderUnavailable' });
    expect(failing).toHaveLength(2);
    expect(failing.map((request) => request.headers.get('idempotency-key'))).toEqual(['key-2', 'key-2']);
  });

  it('answers paymentProviderUnavailable, never internal, for a refused key, a permission or a parameter', async () => {
    const payments = paymentsWith(new StripeClient('rk_test_comandes'), { paymentMethodConfiguration: PMC });
    const input = { ...ids(), amountCents: cents(1250), description: 'x', idempotencyKey: 'key-refused' };
    const refusals = [
      // Staging, once: the secret held the text of the `wrangler secret put` command.
      [401, { type: 'invalid_request_error', message: 'Invalid API Key provided: npxwrang*****/api' }],
      [403, { type: 'permission_error', message: 'The provided key does not have the required permissions' }],
      [400, { type: 'invalid_request_error', code: 'resource_missing', param: 'payment_method_configuration' }],
    ] as const;
    for (const [status, error] of refusals) {
      vi.restoreAllMocks();
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const captured = stubStripe(() => Response.json({ error }, { status }));
      await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({
        code: 'paymentProviderUnavailable',
        status: 503,
        data: { retryAfterSeconds: 60 },
      });
      // Not worth retrying: only a fix on our side helps. The cause is logged.
      expect(captured).toHaveLength(1);
      expect(log).toHaveBeenCalledOnce();
    }

    vi.restoreAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubStripe(() => Response.json({ id: 'pi_1', object: 'payment_intent' }));
    await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({ code: 'paymentProviderUnavailable' });

    vi.restoreAllMocks();
    stubStripe(() =>
      Response.json({ error: { type: 'invalid_request_error', code: 'amount_too_small' } }, { status: 400 }),
    );
    await expect(payments.createOnlineIntent(input)).rejects.toMatchObject({
      code: 'amountTooLow',
      data: { minimumCents: 50 },
    });
  });

  it('cancels, and tells an intent that already succeeded or is gone', async () => {
    const payments = paymentsWith(new StripeClient('rk_test_comandes'));
    stubStripe((request) =>
      request.url.endsWith('/cancel')
        ? Response.json(
            { error: { type: 'invalid_request_error', code: 'payment_intent_unexpected_state', message: 'x' } },
            { status: 400 },
          )
        : Response.json(paymentIntent({ status: 'succeeded' })),
    );
    expect(await payments.cancelIntent('pi_3SdFhK2eZvKYlo2C0aBcDeFg', 'pay_x:cancel')).toBe('alreadySucceeded');
    vi.restoreAllMocks();
    stubStripe(() =>
      Response.json({ error: { type: 'invalid_request_error', code: 'resource_missing' } }, { status: 404 }),
    );
    expect(await payments.cancelIntent('pi_gone', 'pay_y:cancel')).toBe('gone');
    vi.restoreAllMocks();
    const cancelled = stubStripe(() => Response.json(paymentIntent({ status: 'canceled' })));
    expect(await payments.cancelIntent('pi_3SdFhK2eZvKYlo2C0aBcDeFg', 'pay_z:cancel')).toBe('canceled');
    expect(form(cancelled[0]?.body ?? '')).toEqual({ cancellation_reason: 'abandoned' });
  });

  it('refunds by PaymentIntent with the refund’s own id as key, and Stripe’s reason', async () => {
    const captured = stubStripe(() => Response.json(refund({ status: 'pending', amount: 300 })));
    const result = await paymentsWith(new StripeClient('rk_test_comandes')).refund({
      ...ids(),
      paymentIntentId: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg',
      amountCents: cents(300),
      reason: 'overpaid',
      idempotencyKey: REFUND_ID,
    });
    expect(result).toEqual({ id: 're_3SdFhK2eZvKYlo2C0ReFuNd1', status: 'pending' });
    expect(captured[0]?.headers.get('idempotency-key')).toBe(REFUND_ID);
    expect(form(captured[0]?.body ?? '')).toEqual({
      payment_intent: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg',
      amount: '300',
      reason: 'duplicate',
      'metadata[comandes_event_id]': EVENT_ID,
      'metadata[comandes_order_id]': ORDER_ID,
      'metadata[comandes_refund_id]': REFUND_ID,
      'metadata[comandes_reason]': 'overpaid',
    });
  });
});

describe('the event’s stripe block', () => {
  it('hands out the keys and the Payment Method Configuration', async () => {
    expect(PMC).toMatch(/^pmc_[A-Za-z0-9]+$/u);
    const stripe = {
      publishableKey: 'pk_test_comandes',
      livemode: false,
      captureMethod: 'automatic_async',
      paymentMethodConfiguration: PMC,
    };
    expect(stripeBlock(config(stripeEnv))).toEqual({ stripe });
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Amb targeta');
    const listed = await callApp('/events', { headers: owner.auth });
    expectStatus(listed, 200);
    const items = field(listed.body, 'items');
    expect(Array.isArray(items) ? items.find((item) => field(item, 'id') === event.id) : undefined).toMatchObject({
      stripe,
    });
  });

  it('is left out without a Payment Method Configuration, so card payments are off (Tap to Pay isn’t)', async () => {
    const cfg = config(noConfigurationEnv);
    expect(cfg.stripe).toBeDefined();
    expect(cfg.stripe).not.toHaveProperty('paymentMethodConfiguration');
    expect(stripeBlock(cfg)).toEqual({});
    expect(stripeBlock(config(env))).toEqual({});
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Sense configuració');
    const listed = await callApp('/events', { headers: owner.auth }, noConfigurationEnv);
    expectStatus(listed, 200);
    const items = field(listed.body, 'items');
    const item: unknown = Array.isArray(items) ? items.find((entry) => field(entry, 'id') === event.id) : undefined;
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('stripe');
  });
});

describe('Stripe’s keys', () => {
  it('switch Stripe off, without logging them, when the secret key isn’t one or is of the other mode', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pasted = 'npx wrangler secret put STRIPE_SECRET_KEY --env staging --cwd apps/api';
    for (const secretKey of [pasted, 'rk_live_comandes', 'pk_test_comandes', 'whsec_comandes']) {
      const cfg = config({ ...stripeEnv, STRIPE_SECRET_KEY: secretKey });
      expect(cfg.stripe).toBeUndefined();
      // So the event offers only paying at handover.
      expect(stripeBlock(cfg)).toEqual({});
    }
    expect(log).toHaveBeenCalledTimes(4);
    expect(log.mock.calls.flat().join(' ')).not.toContain('npx wrangler');
    expect(config({ ...stripeEnv, STRIPE_SECRET_KEY: 'sk_test_comandes' }).stripe).toMatchObject({ livemode: false });
    expect(
      config({ ...stripeEnv, STRIPE_SECRET_KEY: 'rk_live_comandes', STRIPE_PUBLISHABLE_KEY: 'pk_live_comandes' })
        .stripe,
    ).toMatchObject({ livemode: true });
  });

  it('switch off only the webhooks when the webhook secret isn’t one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const badWebhookEnv = { ...stripeEnv, STRIPE_WEBHOOK_SECRET: 'npx wrangler secret put STRIPE_WEBHOOK_SECRET' };
    const cfg = config(badWebhookEnv);
    expect(cfg.stripe).toBeDefined();
    expect(cfg.stripe).not.toHaveProperty('webhookSecret');
    expect(stripeBlock(cfg)).not.toEqual({});
    const off = await callApp('/stripe/webhook', { method: 'POST', body: '{}' }, badWebhookEnv);
    expect(off.status).toBe(503);
  });
});

describe('a pay-now order when Stripe refuses', () => {
  it('answers 503 paymentProviderUnavailable with Retry-After, and creates nothing', async () => {
    const night = await openNight();
    setPaymentsGatewayForTests(paymentsWith(new StripeClient('rk_test_comandes'), { paymentMethodConfiguration: PMC }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const captured = stubStripe(() =>
      Response.json(
        { error: { type: 'invalid_request_error', message: 'Invalid API Key provided: npxwrang*****/api' } },
        { status: 401 },
      ),
    );
    const refused = await customerOrder(night.eventId, {
      lines: [line(night.aigua, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    });
    expectStatus(refused, 503);
    expect(field(refused.body, 'code')).toBe('paymentProviderUnavailable');
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(captured).toHaveLength(1);
    const orders = await callApp(`/events/${night.eventId}/orders`, { headers: night.owner.auth });
    expectStatus(orders, 200);
    expect(field(orders.body, 'items')).toEqual([]);

    // Paying at handover still works.
    const later = await customerOrder(night.eventId, {
      lines: [line(night.aigua, 2)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 300,
    });
    expectStatus(later, 201);
    expect(captured).toHaveLength(1);
  });
});

describe('Stripe webhook signatures', () => {
  it('match stripe-node’s own signing (SubtleCrypto)', async () => {
    const stripe = new Stripe('sk_test_unused');
    const payload = JSON.stringify(stripeEvent('payment_intent.succeeded', paymentIntent()));
    const timestamp = Math.floor(Date.now() / 1000);
    const header = await stripe.webhooks.generateTestHeaderStringAsync({
      payload,
      secret: WEBHOOK_SECRET,
      timestamp,
      cryptoProvider: Stripe.createSubtleCryptoProvider(),
    });
    expect(header).toBe(`t=${String(timestamp)},v1=${await stripeSignature(WEBHOOK_SECRET, timestamp, payload)}`);
    expect(await verifyStripeSignature(WEBHOOK_SECRET, header, payload, timestamp)).toEqual({ ok: true, timestamp });
    // stripe-node accepts what we sign.
    const event = await stripe.webhooks.constructEventAsync(
      payload,
      header,
      WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
    expect(event.type).toBe('payment_intent.succeeded');
  });

  it('refuse a changed body, another secret, a stale timestamp and a malformed header', async () => {
    const payload = '{"id":"evt_1"}';
    const now = 1766865600;
    const signature = await stripeSignature(WEBHOOK_SECRET, now, payload);
    const header = `t=${String(now)},v1=${signature}`;
    expect(await verifyStripeSignature(WEBHOOK_SECRET, header, `${payload} `, now)).toMatchObject({
      reason: 'mismatch',
    });
    expect(await verifyStripeSignature('whsec_other', header, payload, now)).toMatchObject({ reason: 'mismatch' });
    expect(await verifyStripeSignature(WEBHOOK_SECRET, header, payload, now + 301)).toMatchObject({ reason: 'tooOld' });
    expect(await verifyStripeSignature(WEBHOOK_SECRET, 'v1=abc', payload, now)).toMatchObject({ reason: 'malformed' });
    // While a secret rolls, Stripe sends two v1s: one matching is enough.
    const rolled = `t=${String(now)},v1=${'0'.repeat(64)},v1=${signature}`;
    expect(await verifyStripeSignature(WEBHOOK_SECRET, rolled, payload, now)).toMatchObject({ ok: true });
  });
});

describe('POST /v1/stripe/webhook', () => {
  it('is featureDisabled while Stripe is off, and refuses a bad signature', async () => {
    const off = await callApp('/stripe/webhook', { method: 'POST', body: '{}' }, env);
    expect(off.status).toBe(503);
    const bad = await callApp('/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': `t=${String(Math.floor(Date.now() / 1000))},v1=${'a'.repeat(64)}` },
      body: '{}',
    });
    expect(bad.status).toBe(400);
    expect(field(bad.body, 'error')).toBe('badSignature');
  });

  it('acknowledges and ignores intents that aren’t ours, and events from the other mode', async () => {
    const captured = stubStripe(() => Response.json({}));
    const quina = await postWebhook(stripeEvent('payment_intent.succeeded', paymentIntent({ metadata: {} })));
    expect(quina.status).toBe(200);
    expect(quina.body).toEqual({ received: true, ignored: true });
    const live = await postWebhook(stripeEvent('payment_intent.succeeded', paymentIntent(), { livemode: true }));
    expect(live.body).toEqual({ received: true, ignored: true });
    expect(captured).toHaveLength(0);
  });

  it('turns a succeeded online payment into a placed order (W2a’s command)', async () => {
    const night = await openNight();
    const stripe = fakeStripe();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const paymentId = text(placed.body, 'payment', 'paymentId');
    const intentId = stripe.intents[0]?.id ?? '';
    const intent = paymentIntent({
      id: intentId,
      amount: 300,
      amount_received: 300,
      metadata: { comandes_event_id: night.eventId, comandes_order_id: orderId, comandes_payment_id: paymentId },
    });
    const response = await postWebhook(stripeEvent('payment_intent.succeeded', intent));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: true });
    const order = await getOrder(night.owner, night.eventId, orderId);
    expect(field(order, 'status')).toBe('placed');
    expect(field(order, 'paymentState')).toBe('paid');
    // Stripe delivers at least once: the same event again changes nothing.
    const again = await postWebhook(stripeEvent('payment_intent.succeeded', intent));
    expect(again.status).toBe(200);
    expect(field(await getOrder(night.owner, night.eventId, orderId), 'version')).toBe(field(order, 'version'));
  });

  it('matches a payment from Stripe’s Terminal app to the order its note names', async () => {
    const night = await openNight();
    fakeStripe();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const number = field(placed.body, 'order', 'number');
    expect(typeof number).toBe('number');
    await env.DB.prepare('UPDATE events SET stripe_location_id = ? WHERE id = ?')
      .bind('tml_test_quina', night.eventId)
      .run();

    const captured = stubStripe(() => Response.json(cardPresentCharge('tml_test_quina')));
    const response = await postWebhook(
      stripeEvent('payment_intent.succeeded', terminalAppIntent(`comanda ${String(number)}`)),
    );
    expect(response.status).toBe(200);
    expect(captured.map((request) => request.url)).toEqual([
      'https://api.stripe.com/v1/charges/ch_3SdTermK2eZvKYlo2C1ChArGe',
    ]);
    const order = await getOrder(night.owner, night.eventId, orderId);
    expect(field(order, 'paymentState')).toBe('paid');
    expect(field(order, 'payments', 0, 'method')).toBe('tapToPay');
    expect(field(order, 'payments', 0, 'source')).toBe('stripeTerminalApp');
  });

  it('ignores a Terminal app payment at a Location of no event', async () => {
    stubStripe(() => Response.json(cardPresentCharge('tml_somewhere_else')));
    const response = await postWebhook(stripeEvent('payment_intent.succeeded', terminalAppIntent('12')));
    expect(response.body).toEqual({ received: true, ignored: true });
  });
});

describe('Stripe Terminal', () => {
  it('reads venue addresses the way members type them', () => {
    expect(parseVenueAddress('Plaça de la Vila, 1, 17255 Begur, Girona')).toEqual({
      line1: 'Plaça de la Vila, 1',
      city: 'Begur',
      postalCode: '17255',
      state: 'Girona',
    });
    expect(parseVenueAddress('Carrer Major 5\n17255 Begur')).toEqual({
      line1: 'Carrer Major 5',
      city: 'Begur',
      postalCode: '17255',
    });
    expect(parseVenueAddress('Passeig del Mar 3, 17255, Begur')).toEqual({
      line1: 'Passeig del Mar 3',
      city: 'Begur',
      postalCode: '17255',
    });
    expect(parseVenueAddress('Begur')).toBeUndefined();
    expect(parseVenueAddress('17255 Begur')).toBeUndefined();
  });

  it('makes the event’s Location once, and scopes connection tokens to it', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Assaig');
    const settings = await callApp(`/events/${event.id}`, {
      method: 'PATCH',
      headers: { ...owner.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ venueAddress: 'Plaça de la Vila, 1, 17255 Begur' }),
    });
    expectStatus(settings, 200);
    const captured = stubStripe((request) =>
      request.url.endsWith('/v1/terminal/locations')
        ? Response.json({ id: 'tml_FDOt2wlRZEdpd7', object: 'terminal.location', display_name: 'Assaig', metadata: {} })
        : Response.json({
            object: 'terminal.connection_token',
            secret: 'pst_test_secret',
            location: 'tml_FDOt2wlRZEdpd7',
          }),
    );
    const info = await callApp(`/events/${event.id}/terminal?platform=android`, { headers: owner.auth });
    expectStatus(info, 200);
    expect(info.body).toEqual({ locationId: 'tml_FDOt2wlRZEdpd7', tapToPay: { kind: 'enabled' } });
    // Before Apple or Stripe approve a platform, TAP_TO_PAY_PLATFORMS leaves it out (staging and production were
    // `android` only until 1 Dec). wrangler.jsonc now says "android,ios" everywhere, so the generated `Env` knows only
    // that value; env.ts parses any comma-separated list, and `Object.assign` lets the test pass an older one.
    const notApproved = await callApp(
      `/events/${event.id}/terminal?platform=ios`,
      { headers: owner.auth },
      Object.assign({}, stripeEnv, { TAP_TO_PAY_PLATFORMS: 'android' }),
    );
    expect(notApproved.body).toEqual({
      locationId: 'tml_FDOt2wlRZEdpd7',
      tapToPay: { kind: 'disabled', reason: 'notApproved' },
    });
    const token = await callApp('/terminal/connection-token', {
      method: 'POST',
      headers: { ...owner.auth, 'content-type': 'application/json', 'idempotency-key': idempotencyKey() },
      body: JSON.stringify({ eventId: event.id }),
    });
    expectStatus(token, 200);
    expect(token.body).toEqual({ secret: 'pst_test_secret' });
    expect(captured.map((request) => request.url)).toEqual([
      'https://api.stripe.com/v1/terminal/locations',
      'https://api.stripe.com/v1/terminal/connection_tokens',
    ]);
    expect(form(captured[0]?.body ?? '')).toMatchObject({
      display_name: 'Assaig',
      'address[line1]': 'Plaça de la Vila, 1',
      'address[city]': 'Begur',
      'address[postal_code]': '17255',
      'address[country]': 'ES',
      'metadata[comandes_event_id]': event.id,
    });
    expect(captured[0]?.headers.get('idempotency-key')).toMatch(/^comandes:location:evt_/u);
    expect(form(captured[1]?.body ?? '')).toEqual({ location: 'tml_FDOt2wlRZEdpd7' });
  });

  it('moves the event’s Location when the venue address changes, and refuses an address Stripe can’t take', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Assaig');
    const patch = (body: Record<string, unknown>) =>
      callApp(`/events/${event.id}`, {
        method: 'PATCH',
        headers: { ...owner.auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expectStatus(await patch({ venueAddress: 'Plaça de la Vila, 1, 17255 Begur' }), 200);
    const location = { id: 'tml_FDOt2wlRZEdpd7', object: 'terminal.location', display_name: 'Assaig', metadata: {} };
    const captured = stubStripe(() => Response.json(location));
    expectStatus(await callApp(`/events/${event.id}/terminal?platform=android`, { headers: owner.auth }), 200);
    expect(captured).toHaveLength(1);

    const moved = await patch({ venueAddress: 'Passeig Marítim, 3, 17255 Begur, Girona' });
    expectStatus(moved, 200);
    expect(field(moved.body, 'venueAddress')).toBe('Passeig Marítim, 3, 17255 Begur, Girona');
    expect(captured.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST https://api.stripe.com/v1/terminal/locations',
      'POST https://api.stripe.com/v1/terminal/locations/tml_FDOt2wlRZEdpd7',
    ]);
    expect(form(captured[1]?.body ?? '')).toEqual({
      display_name: 'Assaig',
      'address[line1]': 'Passeig Marítim, 3',
      'address[city]': 'Begur',
      'address[postal_code]': '17255',
      'address[state]': 'Girona',
      'address[country]': 'ES',
    });
    expect(captured[1]?.headers.get('idempotency-key')).toMatch(/^comandes:location-update:/u);

    // The same address again, or another setting, leaves Stripe alone; a new name renames the Location.
    expectStatus(await patch({ venueAddress: 'Passeig Marítim, 3, 17255 Begur, Girona' }), 200);
    expectStatus(await patch({ unpaidOrderLimits: { maxOpenOrders: 1, maxTotalCents: 3000 } }), 200);
    expect(captured).toHaveLength(2);
    expectStatus(await patch({ name: 'Quina Musical' }), 200);
    expect(form(captured[2]?.body ?? '')).toEqual({ display_name: 'Quina Musical' });

    // An address with no postal code can't move the Location: refused, and nothing is saved.
    const refused = await patch({ venueAddress: 'A la plaça' });
    expect(refused.status).toBe(400);
    expect(field(refused.body, 'code')).toBe('validation');
    expect(captured).toHaveLength(3);
    const kept = await callApp(`/events/${event.id}/settings`, { headers: owner.auth });
    expect(field(kept.body, 'venueAddress')).toBe('Passeig Marítim, 3, 17255 Begur, Girona');
  });

  it('says why Tap to Pay is off', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Sense adreça');
    const web = await callApp(`/events/${event.id}/terminal?platform=web`, { headers: owner.auth });
    expect(web.body).toEqual({ tapToPay: { kind: 'disabled', reason: 'unsupportedPlatform' } });
    const noAddress = await callApp(`/events/${event.id}/terminal?platform=ios`, { headers: owner.auth });
    expect(noAddress.body).toEqual({ tapToPay: { kind: 'disabled', reason: 'noLocation' } });
    const off = await callApp(`/events/${event.id}/terminal?platform=ios`, { headers: owner.auth }, env);
    expect(off.body).toEqual({ tapToPay: { kind: 'disabled', reason: 'switchedOff' } });
    const token = await callApp(
      '/terminal/connection-token',
      {
        method: 'POST',
        headers: { ...owner.auth, 'content-type': 'application/json' },
        body: JSON.stringify({ eventId: event.id }),
      },
      env,
    );
    expect(token.status).toBe(503);
    expect(field(token.body, 'code')).toBe('featureDisabled');
  });
});
