import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { redsysWith } from '../src/integrations/redsys/payments.ts';
import { decodeParameters } from '../src/integrations/redsys/signature.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { RoomSql } from '../src/room/sql.ts';
import { RoomState } from '../src/room/state.ts';
import { roomFor } from '../src/room/stub.ts';
import { publicEventView } from '../src/room/views.ts';
import { CUSTOMER_APP, eventIdOf } from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, ORIGIN, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  fakeStripe,
  getOrder,
  line,
  memberOrder,
  type Night,
  PICKUP,
  runAlarm,
  stripeSucceeded,
  TO_TABLE,
  version,
} from './order-fixtures.ts';
import { fakePaycomet } from './paycomet-fixtures.ts';
import {
  type FakeRedsys,
  noRedsys,
  postResult,
  quietRedsys,
  REDSYS_TEST,
  redirectOf,
  redsysNight,
  redsysPaid,
  redsysRefused,
  refRow,
  rejectKey,
  returnFrom,
  signedResult,
  useProvider,
} from './redsys-fixtures.ts';
import { MONITOR_ANSWER, MONITOR_ORDER } from './redsys-monitor-fixture.ts';

/**
 * Paying on Redsys's page (ADR 0017), end to end against a fake Redsys: the default and the switch, a request that
 * names no provider (Stripe, whatever the event's provider: quina's player today), orders and tries, comandes' page,
 * the notification, the return, polling, late and superseded successes, refunds, the pay QR and the figures.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
  quietRedsys();
});

/** A customer's order paid now on Redsys's page, from the customer app. */
function redsysOrder(night: Night, quantity = 2, key = idempotencyKey(), extra: Record<string, unknown> = {}) {
  return customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, quantity)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 300 * quantity,
      ...extra,
    },
    undefined,
    key,
  );
}

async function placedParts(placed: Call) {
  expectStatus(placed, 201);
  return {
    orderId: text(placed.body, 'order', 'id'),
    token: text(placed.body, 'customer', 'token'),
    ...(await redirectOf(placed.body, 'redirect')),
  };
}

async function customerRead(eventId: string, orderId: string, token: string): Promise<unknown> {
  const result = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
  expectStatus(result, 200);
  return result.body;
}

function redirectAgain(eventId: string, orderId: string, token: string) {
  return call(`/events/${eventId}/orders/${orderId}/payment-redirect`, {
    method: 'POST',
    headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
  });
}

async function roomCount(eventId: string, table: string): Promise<number> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room, state) => {
    const row = state.storage.sql.exec(`SELECT count(*) AS n FROM ${table}`).one();
    return Number(row['n']);
  });
}

async function redsysRows(eventId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM redsys_refs WHERE event_id = ?').bind(eventId).first();
  return Number(row?.['n']);
}

function refund(night: Night, orderId: string, order: unknown, amountCents: number) {
  return call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
    method: 'POST',
    headers: { ...night.owner.auth, 'if-match': `"${String(version(order))}"`, 'idempotency-key': idempotencyKey() },
    json: { kind: 'amount', amountCents, reason: 'complaint' },
  });
}

/** Moves the clock and runs the room's alarm. */
async function later(eventId: string, ms: number): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
  await runAlarm(eventId);
}

describe('the default and the switch', () => {
  it('is Redsys where it’s set up and no choice is stored; the public event shows `redsys` next to `stripe`', async () => {
    fakeStripe();
    fakePaycomet();
    const { night } = await redsysNight();
    const settings = await call(`/events/${night.eventId}/settings`, { headers: night.owner.auth });
    expect(field(settings.body, 'onlinePayments')).toEqual({
      provider: 'redsys',
      available: ['redsys', 'stripe', 'paycomet'],
    });
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(field(shown.body, 'redsys')).toEqual({
      livemode: false,
      bizumRequest: true,
      savedCards: true,
      cardForm: true,
    });
    expect(shown.body).not.toHaveProperty('paycomet');
  });

  it('keeps `stripe` in the public event next to `redsys` while Stripe is set up', async () => {
    const { night } = await redsysNight();
    // The tests' bindings have no Stripe keys: the room's view, with a config that has them.
    const withStripe = config({
      ...env,
      STRIPE_SECRET_KEY: 'rk_test_comandes',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_comandes',
    });
    const view = await runInDurableObject(roomFor(env, eventIdOf(night.eventId)), (_room: EventRoom, state) => {
      const room = new RoomState(new RoomSql(state.storage.sql));
      room.load();
      return publicEventView(room, withStripe);
    });
    expect(view.redsys).toEqual({ livemode: false, bizumRequest: true, savedCards: true, cardForm: true });
    expect(view.stripe).toMatchObject({
      publishableKey: 'pk_test_comandes',
      paymentMethodConfiguration: 'pmc_TestSandbox1',
    });
    expect(view).not.toHaveProperty('paycomet');
  });

  it('keeps a stored choice: Stripe, PAYCOMET, or Redsys itself', async () => {
    fakeStripe();
    fakePaycomet();
    const { night } = await redsysNight();
    const publicEvent = async () => (await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP })).body;

    expectStatus(await useProvider(night, 'stripe'), 200);
    expect(await publicEvent()).not.toHaveProperty('redsys');
    expectStatus(await useProvider(night, 'paycomet'), 200);
    const onPaycomet = await publicEvent();
    expect(onPaycomet).toHaveProperty('paycomet');
    expect(onPaycomet).not.toHaveProperty('redsys');
    const chosen = await useProvider(night, 'redsys');
    expectStatus(chosen, 200);
    expect(field(chosen.body, 'onlinePayments', 'provider')).toBe('redsys');
    expect(field(await publicEvent(), 'redsys')).toEqual({
      livemode: false,
      bizumRequest: true,
      savedCards: true,
      cardForm: true,
    });
  });

  it('is Stripe where Redsys isn’t set up, refuses choosing it, and shows no `redsys`', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    noRedsys();
    const settings = await call(`/events/${night.eventId}/settings`, { headers: night.owner.auth });
    expect(field(settings.body, 'onlinePayments', 'provider')).toBe('stripe');
    expect(field(settings.body, 'onlinePayments', 'available')).not.toContain('redsys');
    expect((await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP })).body).not.toHaveProperty('redsys');
    const refused = await useProvider(night, 'redsys');
    expectProblem(refused, 503, 'featureDisabled');
    expect(field(refused.body, 'feature')).toBe('redsys');
  });

  it('counts a key Redsys refuses as Redsys unavailable: nothing is made, and Stripe takes the payment', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    rejectKey(redsys);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = await redsysOrder(night);
    expectProblem(refused, 409, 'paymentProviderChanged');
    expect(refused.body).toMatchObject({ provider: 'stripe', reason: 'unavailable' });
    expect(await roomCount(night.eventId, 'orders')).toBe(0);
    expect(await redsysRows(night.eventId)).toBe(0);
    // From then on the event shows Stripe: `redsys` is gone until the key works.
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(shown.body).not.toHaveProperty('redsys');
  });
});

describe('a key Redsys refuses, before any payment tries it', () => {
  it('hides Redsys from the managers’ settings and event list, the public event, and the switch', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    rejectKey(redsys);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const settings = await call(`/events/${night.eventId}/settings`, { headers: night.owner.auth });
    expect(field(settings.body, 'onlinePayments')).toEqual({ provider: 'stripe', available: ['stripe', 'paycomet'] });
    const listed = await call('/events', { headers: night.owner.auth });
    const items = field(listed.body, 'items');
    const mine: unknown = Array.isArray(items) ? items.find((item) => field(item, 'id') === night.eventId) : undefined;
    expect(field(mine, 'onlinePayments', 'available')).not.toContain('redsys');
    expect((await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP })).body).not.toHaveProperty('redsys');
    const refused = await useProvider(night, 'redsys');
    expectProblem(refused, 503, 'featureDisabled');
    expect(field(refused.body, 'feature')).toBe('redsys');
  });
});

describe('a request that names no provider pays with Stripe (quina’s player today)', () => {
  for (const how of ['by the default', 'by a manager’s stored choice'] as const) {
    it(`on an event on Redsys ${how}: a PaymentIntent, no redirect, nothing at Redsys`, async () => {
      const stripe = fakeStripe();
      const { night, redsys } = await redsysNight();
      if (how === 'by a manager’s stored choice') expectStatus(await useProvider(night, 'redsys'), 200);
      const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
      expect(field(shown.body, 'redsys')).toEqual({
        livemode: false,
        bizumRequest: true,
        savedCards: true,
        cardForm: true,
      });

      const placed = await customerOrder(night.eventId, {
        lines: [line(night.cervesa, 2)],
        handover: PICKUP,
        paymentChoice: 'payNow',
        expectedTotalCents: 600,
      });
      expectStatus(placed, 201);
      expect(placed.body).not.toHaveProperty('redirect');
      expect(field(placed.body, 'payment')).toMatchObject({ amountCents: 600, currency: 'eur' });
      expect(stripe.intents).toHaveLength(1);
      expect(field(placed.body, 'order', 'payments', 0)).not.toHaveProperty('provider');
      expect(redsys.forms).toEqual([]);
      expect(await redsysRows(night.eventId)).toBe(0);
      await stripeSucceeded(night.eventId, 'pi_test_1', 600);
      expect(
        await customerRead(night.eventId, text(placed.body, 'order', 'id'), text(placed.body, 'customer', 'token')),
      ).toMatchObject({ status: 'placed', paymentState: 'paid' });
    });
  }
});

describe('an order paid on Redsys’s page', () => {
  it('answers `redirect` to comandes’ page, holds its stock, asks Redsys nothing, and is paid by the notification', async () => {
    const stripe = fakeStripe();
    const { night, redsys } = await redsysNight();
    const placed = await redsysOrder(night);
    const { orderId, token, ref, paymentId, order } = await placedParts(placed);
    expect(placed.body).not.toHaveProperty('payment');
    expect(field(placed.body, 'redirect')).toEqual({
      provider: 'redsys',
      paymentId,
      url: `https://comandes.test/v1/redsys/pay/${ref}`,
      amountCents: 600,
      currency: 'eur',
      expiresAt: field(placed.body, 'order', 'expiresAt'),
    });
    expect(order).toMatch(/^\d{4}[0-9A-Z]{8}$/u);
    expect(field(placed.body, 'order')).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ id: paymentId, method: 'customerPhone', provider: 'redsys', redsysOrder: order, status: 'pending' }],
    });
    expect(field(placed.body, 'order', 'payments', 0)).not.toHaveProperty('redirectUrl');
    expect(stripe.intents).toEqual([]);
    expect(redsys.forms).toEqual([]);
    expect(await refRow(ref)).toMatchObject({
      redsys_order: order,
      payment_id: paymentId,
      amount_cents: 600,
      description: 'Quina de prova · comanda',
      opened_at: null,
    });
    expect(String((await refRow(ref))?.['return_url'])).not.toContain('comanda');

    await redsysPaid(order, 600, { payMethod: '68', merchantData: paymentId });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      number: 1,
      paymentState: 'paid',
      payments: [{ status: 'succeeded', provider: 'redsys', redsysOrder: order }],
    });
  });

  it('replays a retry with the same key; another call makes a new order number and supersedes the first', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const key = idempotencyKey();
    const first = await placedParts(await redsysOrder(night, 2, key));
    const again = await placedParts(await redsysOrder(night, 2, key));
    expect(again).toEqual(first);
    expect(await roomCount(night.eventId, 'orders')).toBe(1);

    const retry = await redirectAgain(night.eventId, first.orderId, first.token);
    expectStatus(retry, 200);
    const second = await redirectOf(retry.body);
    expect(second.order).not.toBe(first.order);
    expect(second.paymentId).not.toBe(first.paymentId);
    expect(await customerRead(night.eventId, first.orderId, first.token)).toMatchObject({
      payments: [
        { id: first.paymentId, status: 'cancelled' },
        { id: second.paymentId, status: 'pending', redsysOrder: second.order },
      ],
    });
  });

  it('is refused with `paymentProviderChanged` (switched) for a bank the event isn’t on, both ways', async () => {
    fakeStripe();
    fakePaycomet();
    const { night } = await redsysNight();
    const asPaycomet = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'paycomet',
      expectedTotalCents: 600,
    });
    expectProblem(asPaycomet, 409, 'paymentProviderChanged');
    expect(asPaycomet.body).toMatchObject({ provider: 'stripe', reason: 'switched' });
    expectStatus(await useProvider(night, 'paycomet'), 200);
    const asRedsys = await redsysOrder(night);
    expectProblem(asRedsys, 409, 'paymentProviderChanged');
    expect(asRedsys.body).toMatchObject({ provider: 'stripe', reason: 'switched' });
    expect(await roomCount(night.eventId, 'orders')).toBe(0);
  });

  it('falls back to Stripe when comandes’ page can’t be made (an http origin), creating nothing', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    redsys.pageUrl = () => {
      throw new Error('Redsys needs comandes on https');
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = await redsysOrder(night);
    expectProblem(refused, 409, 'paymentProviderChanged');
    expect(refused.body).toMatchObject({ reason: 'unavailable' });
    expect(await roomCount(night.eventId, 'orders')).toBe(0);
    expect(await redsysRows(night.eventId)).toBe(0);
  });
});

describe('comandes’ page that posts the form', () => {
  it('posts the try’s signed form once; opened again, or after its expiry, it sends the customer to the order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { ref, order, paymentId } = await placedParts(await redsysOrder(night));
    const page = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    expectStatus(page, 200);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'sha256-");
    expect(page.headers.get('referrer-policy')).toBe('strict-origin');
    expect(page.headers.get('cache-control')).toBe('no-store');
    const html = await page.response.text();
    expect(html).toContain('action="https://sis-t.redsys.es:25443/sis/realizarPago"');
    expect(redsys.forms).toEqual([
      {
        order,
        amountCents: 600,
        description: 'Quina de prova · comanda',
        merchantData: paymentId,
        urlOk: `${ORIGIN}/v1/redsys/return/${ref}/ok`,
        urlKo: `${ORIGIN}/v1/redsys/return/${ref}/ko`,
        merchantUrl: `${ORIGIN}/v1/redsys/notifications`,
      },
    ]);
    const parameters = /name="Ds_MerchantParameters" value="([^"]+)"/u.exec(html)?.[1] ?? '';
    expect(decodeParameters(parameters)).toMatchObject({ ds_merchant_order: order, ds_merchant_amount: '600' });
    expect((await refRow(ref))?.['opened_at']).not.toBeNull();

    const again = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    expect(again.status).toBe(302);
    expect(again.headers.get('location')).toBe(`${ORIGIN}/v1/redsys/return/${ref}/back`);
    expect(redsys.forms).toHaveLength(1);

    const second = await placedParts(await redsysOrder(night, 1));
    await env.DB.prepare('UPDATE redsys_refs SET expires_at = ? WHERE ref = ?')
      .bind('2026-01-01T00:00:00.000Z', second.ref)
      .run();
    const expired = await call(`/redsys/pay/${second.ref}`, { redirect: 'manual' });
    expect(expired.headers.get('location')).toBe(`${ORIGIN}/v1/redsys/return/${second.ref}/back`);
  });
});

describe('comandes’ page, and the try it posts', () => {
  it('doesn’t use up the try’s one open when signing fails', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { ref } = await placedParts(await redsysOrder(night));
    const sign = redsys.form;
    redsys.form = () => Promise.reject(new Error('signing failed'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    expect(failed.status).toBe(500);
    expect((await refRow(ref))?.['opened_at']).toBeNull();
    redsys.form = sign;
    expectStatus(await call(`/redsys/pay/${ref}`, { redirect: 'manual' }), 200);
  });

  it('sends the customer to the order, not to Redsys, for a try a newer one superseded', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const first = await placedParts(await redsysOrder(night));
    const second = await redirectOf((await redirectAgain(night.eventId, first.orderId, first.token)).body);
    const stale = await call(`/redsys/pay/${first.ref}`, { redirect: 'manual' });
    expect(stale.status).toBe(302);
    expect(stale.headers.get('location')).toBe(`${ORIGIN}/v1/redsys/return/${first.ref}/back`);
    expect((await refRow(first.ref))?.['opened_at']).toBeNull();
    expectStatus(await call(`/redsys/pay/${second.ref}`, { redirect: 'manual' }), 200);
    expect(redsys.forms.map((form) => form.order)).toEqual([second.order]);
  });
});

describe('Redsys’s notification', () => {
  it('is answered once: a repeat changes nothing', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, order } = await placedParts(await redsysOrder(night));
    await redsysPaid(order, 600);
    const before = await getOrder(night.owner, night.eventId, orderId);
    await redsysPaid(order, 600);
    expect(version(await getOrder(night.owner, night.eventId, orderId))).toBe(version(before));
  });

  it('marks a refusal failed, and a success after it (another card on the same page) still pays; a KO after changes nothing', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    await redsysRefused(order, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ status: 'failed', failureReason: 'Redsys: 0190' }],
    });
    await redsysPaid(order, 600);
    await redsysRefused(order, 600, '0184');
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded' }],
    });
  });

  it('says when the customer cancelled on the page (9915)', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    await redsysRefused(order, 600, '9915');
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      payments: [{ status: 'failed', failureReason: 'Redsys: 9915 (cancel·lat pel client)' }],
    });
  });

  it('refuses a success for another amount (logged, answered 200 so Redsys stops), leaving the try pending', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await redsysPaid(order, 500);
    expect(warn).toHaveBeenCalled();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ payments: [{ status: 'pending' }] });
  });

  it('reads a V1 notification whose standard Base64 came with an unescaped `+`', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    // Find a V1 notification with a `+` in it (it depends on the bytes), and post it raw, as a sloppy sender would.
    let fields: Record<string, string> = {};
    for (let attempt = 0; attempt < 200; attempt += 1) {
      fields = await signedResult(
        { order, amount: 600, authCode: String(100_000 + attempt) },
        { version: 'HMAC_SHA256_V1' },
      );
      if (Object.values(fields).some((value) => value.includes('+'))) break;
    }
    expect(Object.values(fields).some((value) => value.includes('+'))).toBe(true);
    const raw = Object.entries(fields)
      .map(([name, value]) => `${name}=${value}`)
      .join('&');
    const posted = await call('/redsys/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: raw,
    });
    expectStatus(posted, 200);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });

  it('counts two refunds of the same amount in the same minute as two, and a repeat as one', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, order } = await placedParts(await redsysOrder(night));
    await redsysPaid(order, 600);
    const refundOf = (extra: Partial<Parameters<typeof signedResult>[0]>) =>
      signedResult({ order, amount: 100, type: '3', response: '0900', ...extra });
    // Each refund has its own authorisation code.
    const first = await refundOf({ authCode: '111111' });
    expectStatus(await postResult(first), 200);
    expectStatus(await postResult(await refundOf({ authCode: '222222' })), 200);
    // Without one, Redsys's own fields tell them apart.
    expectStatus(await postResult(await refundOf({ authCode: '', extra: { Ds_Control_1765281600001: '1' } })), 200);
    expectStatus(await postResult(await refundOf({ authCode: '', extra: { Ds_Control_1765281600002: '1' } })), 200);
    // A repeat of the first changes nothing.
    expectStatus(await postResult(first), 200);
    const refunded = await getOrder(night.owner, night.eventId, orderId);
    expect(field(refunded, 'refunds')).toHaveLength(4);
    expect(refunded).toMatchObject({ money: { refundedCents: 400 } });
  });

  it('accepts V1 signatures too, Redsys’s older version', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    expectStatus(await postResult(await signedResult({ order, amount: 600 }, { version: 'HMAC_SHA256_V1' })), 200);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });
});

describe('the return from Redsys’s page', () => {
  it('pays the order from the return’s signed fields before the customer lands, without asking Redsys', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, ref, order } = await placedParts(await redsysOrder(night));
    const back = await returnFrom(ref, 'ok', await signedResult({ order, amount: 600 }));
    expect(back.status).toBe(302);
    const slug = text((await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP })).body, 'slug');
    expect(back.headers.get('location')).toBe(`${ORIGIN}/${slug}/comanda/${orderId}?payment=ok&orderId=${orderId}`);
    expect(redsys.asked).toEqual([]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded' }],
    });
  });

  it('asks Redsys’s query without signed fields, and ignores signed fields of another try', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, ref, order } = await placedParts(await redsysOrder(night));
    redsys.statuses.set(order, { state: 'succeeded', amountCents: cents(600), authCode: '1', refundedCents: [] });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const back = await returnFrom(ref, 'ok', await signedResult({ order: '0412OTHER000', amount: 600 }));
    expect(back.headers.get('location')).toContain('payment=ok');
    expect(redsys.asked).toEqual([order]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });

  it('reads a V1 return whose standard Base64 came unescaped in the query (`+` read as a space)', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, ref, order } = await placedParts(await redsysOrder(night));
    const fields = await signedResult({ order, amount: 600 }, { version: 'HMAC_SHA256_V1' });
    const raw = Object.entries(fields)
      .map(([name, value]) => `${name}=${value}`)
      .join('&');
    const back = await call(`/redsys/return/${ref}/ok?${raw}`, { redirect: 'manual' });
    expect(back.headers.get('location')).toContain('payment=ok');
    expect(redsys.asked).toEqual([]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });

  it('lands `back` on `ko` while unpaid, and the order waits for another try', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token, ref } = await placedParts(await redsysOrder(night));
    const back = await returnFrom(ref, 'back');
    expect(back.headers.get('location')).toContain(`payment=ko&orderId=${orderId}`);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ status: 'pending' }],
    });
  });
});

describe('polling Redsys', () => {
  it('asks about a try it hasn’t heard of after about 30 s, stays pending on no word, and pays on its word', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    await later(night.eventId, 31_000);
    expect(redsys.asked).toEqual([order]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ payments: [{ status: 'pending' }] });
    redsys.statuses.set(order, { state: 'succeeded', amountCents: cents(600), authCode: '1', refundedCents: [] });
    await later(night.eventId, 2 * 60_000);
    vi.useRealTimers();
    expect(redsys.asked).toEqual([order, order]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });

  it('stops after the last poll, and catches up missed polls with one', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    await placedParts(await redsysOrder(night));
    await later(night.eventId, 40 * 60_000);
    await later(night.eventId, 60 * 60_000);
    vi.useRealTimers();
    expect(redsys.asked).toHaveLength(1);
  });
});

describe('late and superseded successes', () => {
  it('counts a superseded try paid while the order owes: it pays, and a second one goes back through Redsys', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const first = await placedParts(await redsysOrder(night));
    const second = await redirectOf((await redirectAgain(night.eventId, first.orderId, first.token)).body);
    await redsysPaid(first.order, 600);
    expect(await customerRead(night.eventId, first.orderId, first.token)).toMatchObject({
      paymentState: 'paid',
      refunds: [],
    });
    await redsysPaid(second.order, 600);
    await runAlarm(night.eventId);
    expect(redsys.refunds).toEqual([{ order: second.order, amountCents: 600 }]);
    expect(await customerRead(night.eventId, first.orderId, first.token)).toMatchObject({
      paymentState: 'paid',
      refunds: [{ reason: 'overpaid', route: 'redsys', status: 'succeeded', paymentId: second.paymentId }],
    });
  });

  it('refunds all of a success after the order expired, through Redsys', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, order } = await placedParts(await redsysOrder(night));
    await later(night.eventId, 16 * 60 * 1000);
    vi.useRealTimers();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'expired' });
    await redsysPaid(order, 600);
    await runAlarm(night.eventId);
    expect(redsys.refunds).toEqual([{ order, amountCents: 600 }]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'expired',
      refunded: true,
      refunds: [{ reason: 'overpaid', route: 'redsys', status: 'succeeded', amountCents: 600 }],
    });
  });
});

describe('refunds of Redsys payments', () => {
  async function paidNight(): Promise<{ night: Night; redsys: FakeRedsys; orderId: string; order: string }> {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, order } = await placedParts(await redsysOrder(night));
    await redsysPaid(order, 600);
    return { night, redsys, orderId, order };
  }

  it('refunds part, records that it’s trying before the call, and matches Redsys’s notification of it', async () => {
    const { night, redsys, orderId, order } = await paidNight();
    const refunded = await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 250);
    expectStatus(refunded, 201);
    expect(field(refunded.body, 'refunds', 0)).toMatchObject({ route: 'redsys', status: 'pending', amountCents: 250 });
    await runAlarm(night.eventId);
    expect(redsys.refunds).toEqual([{ order, amountCents: 250 }]);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded', route: 'redsys' }],
      money: { refundedCents: 250 },
    });
    expectStatus(await postResult(await signedResult({ order, amount: 250, type: '3', response: '0900' })), 200);
    expect(field(await getOrder(night.owner, night.eventId, orderId), 'refunds')).toHaveLength(1);
    // One made in Redsys's portal is recorded, so the money adds up.
    expectStatus(await postResult(await signedResult({ order, amount: 100, type: '3', response: '0900' })), 200);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      money: { refundedCents: 350 },
      refunds: [{ amountCents: 250 }, { amountCents: 100, route: 'redsys', note: 'Fet al portal de Redsys' }],
    });
  });

  it('never refunds twice: after an unclear answer it asks the query, which shows it done', async () => {
    const { night, redsys, orderId, order } = await paidNight();
    redsys.statuses.set(order, { state: 'succeeded', amountCents: cents(600), refundedCents: [] });
    redsys.refundOutcomes.push('unclear');
    expectStatus(await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 200), 201);
    await runAlarm(night.eventId);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ refunds: [{ status: 'pending' }] });
    await later(night.eventId, 10_000);
    vi.useRealTimers();
    expect(redsys.refunds).toEqual([]);
    expect(redsys.asked).toContain(order);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded', amountCents: 200 }],
    });
  });

  it('never refunds twice when the query, a real answer from Redsys’s test environment, lists the refund', async () => {
    const { night, redsys, orderId, order } = await paidNight();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(MONITOR_ANSWER));
    const real = await redsysWith(REDSYS_TEST, 'https://comandes.test').status(MONITOR_ORDER);
    fetchMock.mockRestore();
    expect(real.refundedCents).toEqual([100, 200, 200]);
    redsys.statuses.set(order, real);
    redsys.refundOutcomes.push('unclear');
    expectStatus(await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 200), 201);
    await runAlarm(night.eventId);
    await later(night.eventId, 10_000);
    vi.useRealTimers();
    expect(redsys.refunds).toEqual([]);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded', amountCents: 200 }],
    });
  });

  it('tries again after a duplicate (SIS0295) only once the query says it didn’t happen', async () => {
    const { night, redsys, orderId, order } = await paidNight();
    redsys.refundOutcomes.push('duplicate');
    expectStatus(await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 200), 201);
    await runAlarm(night.eventId);
    await later(night.eventId, 10_000);
    vi.useRealTimers();
    expect(redsys.refunds).toEqual([{ order, amountCents: 200 }]);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ refunds: [{ status: 'succeeded' }] });
  });

  it('marks a refund Redsys refuses for good (SIS0057) failed at once', async () => {
    const { night, redsys, orderId } = await paidNight();
    redsys.refundOutcomes.push('refused');
    expectStatus(await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 200), 201);
    await runAlarm(night.eventId);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ refunds: [{ status: 'failed' }] });
  });

  it('never refunds blind: with the query off after an unclear answer, the refund fails with a note', async () => {
    const { night, redsys, orderId } = await paidNight();
    redsys.refundOutcomes.push('unclear');
    expectStatus(await refund(night, orderId, await getOrder(night.owner, night.eventId, orderId), 200), 201);
    await runAlarm(night.eventId);
    redsys.queryOff = true;
    await later(night.eventId, 10_000);
    vi.useRealTimers();
    expect(redsys.refunds).toEqual([]);
    const failed = await getOrder(night.owner, night.eventId, orderId);
    expect(failed).toMatchObject({ refunds: [{ status: 'failed' }] });
  });
});

describe('a pay QR on Redsys’s page', () => {
  it('pays the order and comes back to the customer app’s pay page', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    expectStatus(link, 201);
    const payToken = text(link.body, 'payToken');
    const redirect = await call(`/events/${night.eventId}/pay/${payToken}/payment-redirect`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectStatus(redirect, 200);
    const { ref, order } = await redirectOf(redirect.body);
    const back = await returnFrom(ref, 'ok', await signedResult({ order, amount: 300 }));
    expect(back.headers.get('location')).toBe(`${text(link.body, 'url')}?payment=ok&orderId=${orderId}`);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      payments: [{ method: 'customerPhone', provider: 'redsys', status: 'succeeded' }],
    });
  });
});

describe('the figures', () => {
  it('split phone payments by provider in the metrics and the report', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const byRedsys = await placedParts(await redsysOrder(night));
    await redsysPaid(byRedsys.order, 600);
    const byStripe = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    expectStatus(byStripe, 201);
    await stripeSucceeded(night.eventId, 'pi_test_1', 150);
    const metrics = await call(`/events/${night.eventId}/metrics`, { headers: night.owner.auth });
    expect(field(metrics.body, 'income', 'byMethod')).toEqual([
      { method: 'customerPhone', provider: 'stripe', amountCents: 150 },
      { method: 'customerPhone', provider: 'redsys', amountCents: 600 },
    ]);
    const csv = await call(`/events/${night.eventId}/report.csv`, { headers: night.owner.auth });
    expectStatus(csv, 200);
    const csvText = await csv.response.text();
    expect(csvText).toContain('Mòbil del client · Redsys');
    expect(csvText).toContain('Mòbil del client · Stripe');
  });
});
