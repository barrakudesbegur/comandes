import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { methodLabel } from '../src/integrations/reports/rows.ts';
import { roomFor } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf, lastLogEntries } from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, ORIGIN, text, unique } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  fakeStripe,
  getOrder,
  line,
  list,
  memberOrder,
  type Night,
  openNight,
  PICKUP,
  runAlarm,
  stripeSucceeded,
  TO_TABLE,
  version,
} from './order-fixtures.ts';
import {
  fakePaycomet,
  notificationBody,
  paycometNight,
  paycometPaid,
  paycometRefused,
  postNotification,
  redirectOf,
  usePaycomet,
} from './paycomet-fixtures.ts';
import { noRedsys, quietRedsys } from './redsys-fixtures.ts';

/**
 * Paying on PAYCOMET's page (ADR 0015), end to end against a fake PAYCOMET: the provider per event and the switch,
 * orders and tries, the notification, the return, late and superseded successes, refunds, polling, the pay QR, and
 * the figures by provider.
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

/** A customer's order paid now on PAYCOMET's page, from the customer app. */
function paycometOrder(night: Night, quantity = 2, key = idempotencyKey(), extra: Record<string, unknown> = {}) {
  return customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, quantity)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'paycomet',
      expectedTotalCents: 300 * quantity,
      ...extra,
    },
    undefined,
    key,
  );
}

function placedParts(placed: Call) {
  return {
    orderId: text(placed.body, 'order', 'id'),
    token: text(placed.body, 'customer', 'token'),
    ...redirectOf(placed.body, 'redirect'),
  };
}

async function customerRead(eventId: string, orderId: string, token: string): Promise<unknown> {
  const result = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
  expectStatus(result, 200);
  return result.body;
}

function redirectAgain(
  eventId: string,
  orderId: string,
  token: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return call(`/events/${eventId}/orders/${orderId}/payment-redirect`, {
    method: 'POST',
    headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey(), ...headers },
    ...(body === undefined ? {} : { json: body }),
  });
}

async function roomOrderCount(eventId: string): Promise<number> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room, state) => {
    const row = state.storage.sql.exec('SELECT count(*) AS n FROM orders').one();
    return Number(row['n']);
  });
}

describe('the provider per event', () => {
  it('is Stripe by default where Redsys isn’t set up; a manager switches it, which the public stream announces at once', async () => {
    // Where Redsys is set up it's the default (ADR 0017, test/redsys-payments.test.ts).
    noRedsys();
    fakeStripe();
    fakePaycomet();
    const night = await openNight();
    const { owner, eventId } = night;
    const settings = await call(`/events/${eventId}/settings`, { headers: owner.auth });
    expectStatus(settings, 200);
    expect(field(settings.body, 'onlinePayments')).toEqual({ provider: 'stripe', available: ['stripe', 'paycomet'] });
    const before = await call(`/events/${eventId}`, { headers: CUSTOMER_APP });
    expect(before.body).not.toHaveProperty('paycomet');

    const switched = await usePaycomet(night);
    expectStatus(switched, 200);
    expect(field(switched.body, 'onlinePayments')).toEqual({
      provider: 'paycomet',
      available: ['stripe', 'paycomet'],
    });
    const entries = await lastLogEntries(eventId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      type: 'event.updated',
      public: { type: 'event.updated', event: { status: 'open', customerOrdering: { paused: false } } },
      audit: { action: 'event.editSettings' },
    });
    const after = await call(`/events/${eventId}`, { headers: CUSTOMER_APP });
    expect(field(after.body, 'paycomet')).toEqual({ livemode: false });
    expect(after.body).not.toHaveProperty('onlinePayments');
    const listed = await call('/events', { headers: owner.auth });
    const mine = list(field(listed.body, 'items')).find((item) => field(item, 'id') === eventId);
    expect(field(mine, 'onlinePayments', 'provider')).toBe('paycomet');
    const audit = await call(`/audit?eventId=${eventId}`, { headers: owner.auth });
    expect(JSON.stringify(audit.body)).toContain('onlinePaymentProvider');

    // And back: `paycomet` leaves the public event.
    expectStatus(await usePaycomet(night, 'stripe'), 200);
    const back = await call(`/events/${eventId}`, { headers: CUSTOMER_APP });
    expect(back.body).not.toHaveProperty('paycomet');
  });

  it('refuses a provider this environment hasn’t set up, and hides `paycomet` while it isn’t', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    setPaycometGatewayForTests(undefined);
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(shown.body).not.toHaveProperty('paycomet');
    expectProblem(await usePaycomet(night), 503, 'featureDisabled');
    expect(field((await usePaycomet(night)).body, 'feature')).toBe('paycomet');
    setPaymentsGatewayForTests(undefined);
    const stripe = await usePaycomet(night, 'stripe');
    expectProblem(stripe, 503, 'featureDisabled');
    expect(field(stripe.body, 'feature')).toBe('stripe');
  });
});

describe('an order paid on PAYCOMET’s page', () => {
  it('answers `redirect`, not `payment`, holds its stock, and is paid by PAYCOMET’s notification', async () => {
    const stripe = fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const placed = await paycometOrder(night);
    expectStatus(placed, 201);
    expect(placed.body).not.toHaveProperty('payment');
    const { orderId, token, ref, paymentId } = placedParts(placed);
    expect(field(placed.body, 'redirect')).toEqual({
      provider: 'paycomet',
      paymentId,
      url: `https://paycomet.test/pay/${ref}`,
      amountCents: 600,
      currency: 'eur',
      expiresAt: field(placed.body, 'order', 'expiresAt'),
    });
    expect(field(placed.body, 'order')).toMatchObject({
      status: 'awaitingPayment',
      payments: [
        { id: paymentId, method: 'customerPhone', provider: 'paycomet', paycometOrder: ref, status: 'pending' },
      ],
    });
    expect(field(placed.body, 'order', 'payments', 0)).not.toHaveProperty('redirectUrl');
    expect(stripe.intents).toEqual([]);
    expect(paycomet.forms).toEqual([
      expect.objectContaining({
        ref,
        amountCents: 600,
        description: 'Quina de prova · comanda',
        returnUrl: `${ORIGIN}/v1/paycomet/return/${ref}`,
      }),
    ]);

    await paycometPaid(ref, 600);
    const paid = await customerRead(night.eventId, orderId, token);
    expect(paid).toMatchObject({
      status: 'placed',
      number: 1,
      paymentState: 'paid',
      payments: [{ status: 'succeeded', provider: 'paycomet', paycometOrder: ref }],
    });
    const entries = await lastLogEntries(night.eventId);
    expect(entries.map((entry) => field(entry, 'type'))).toEqual([
      'payment.updated',
      'order.payment_updated',
      'order.placed',
    ]);
  });

  it('replays a retry with the same key and body, and asks PAYCOMET for one page only', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const key = idempotencyKey();
    const first = await paycometOrder(night, 2, key);
    expectStatus(first, 201);
    // The response was lost: the app sends the same request again.
    const again = await paycometOrder(night, 2, key);
    expectStatus(again, 201);
    expect(field(again.body, 'order', 'id')).toBe(field(first.body, 'order', 'id'));
    expect(field(again.body, 'redirect')).toEqual(field(first.body, 'redirect'));
    expect(text(again.body, 'customer', 'token')).toBe(text(first.body, 'customer', 'token'));
    expect(paycomet.forms).toHaveLength(1);
    expect(await roomOrderCount(night.eventId)).toBe(1);
  });

  it('is refused with `paymentProviderChanged` (switched) after a switch to Stripe: nothing made, Stripe pays it', async () => {
    const stripe = fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    expectStatus(await usePaycomet(night, 'stripe'), 200);
    const refused = await paycometOrder(night);
    expectProblem(refused, 409, 'paymentProviderChanged');
    expect(refused.body).toMatchObject({ provider: 'stripe', reason: 'switched' });
    expect(paycomet.forms).toEqual([]);
    expect(await roomOrderCount(night.eventId)).toBe(0);
    // The app pays with Stripe, with a fresh key: exactly one order.
    const fallback = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'stripe',
      expectedTotalCents: 600,
    });
    expectStatus(fallback, 201);
    expect(field(fallback.body, 'payment')).toMatchObject({ amountCents: 600 });
    expect(stripe.intents).toHaveLength(1);
    expect(await roomOrderCount(night.eventId)).toBe(1);
  });

  it('is refused with `paymentProviderChanged` (unavailable) while PAYCOMET is off or can’t make the page', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    paycomet.failForms = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const down = await paycometOrder(night);
    expectProblem(down, 409, 'paymentProviderChanged');
    expect(down.body).toMatchObject({ provider: 'stripe', reason: 'unavailable' });
    expect(warn).toHaveBeenCalled();
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM paycomet_refs WHERE event_id = ?').bind(night.eventId).first(),
    ).toEqual({ n: 0 });
    setPaycometGatewayForTests(undefined);
    const off = await paycometOrder(night);
    expectProblem(off, 409, 'paymentProviderChanged');
    expect(off.body).toMatchObject({ reason: 'unavailable' });
    expect(await roomOrderCount(night.eventId)).toBe(0);
  });

  it('answers `featureDisabled` with neither provider, and `paymentProviderUnavailable` when PAYCOMET fails without Stripe', async () => {
    const paycomet = fakePaycomet();
    fakeStripe();
    const night = await paycometNight();
    setPaymentsGatewayForTests(undefined);
    paycomet.failForms = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expectProblem(await paycometOrder(night), 503, 'paymentProviderUnavailable');
    setPaycometGatewayForTests(undefined);
    const neither = await paycometOrder(night);
    expectProblem(neither, 503, 'featureDisabled');
    expect(field(neither.body, 'feature')).toBe('onlinePayments');
  });

  it('takes `paymentProvider` and `returnUrl` only with `payNow`', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const later = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      paymentProvider: 'paycomet',
      expectedTotalCents: 150,
    });
    expectProblem(later, 400, 'validation');
    expect(field(later.body, 'issues', 0, 'path')).toEqual(['paymentProvider']);
    const returning = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      returnUrl: `${ORIGIN}/x`,
      expectedTotalCents: 150,
    });
    expectProblem(returning, 400, 'validation');
    const member = await memberOrder(night.owner, night.eventId, {
      lines: [line(night.aigua)],
      handover: TO_TABLE,
      paymentProvider: 'paycomet',
    });
    expectProblem(member, 400, 'validation');
  });

  it('refuses a `returnUrl` off the app’s allowed origins, and brings a client’s customer back to its own, query kept', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const elsewhere = await paycometOrder(night, 1, idempotencyKey(), { returnUrl: 'https://evil.example/comanda' });
    expectProblem(elsewhere, 400, 'validation');
    expect(field(elsewhere.body, 'issues', 0, 'path')).toEqual(['returnUrl']);

    const quina = 'https://quina.example.org';
    const client = await call('/api-clients', {
      method: 'POST',
      headers: { ...night.owner.auth, 'idempotency-key': idempotencyKey() },
      json: { name: unique('quina'), allowedOrigins: [quina], scopes: [{ kind: 'orders' }] },
    });
    expectStatus(client, 201);
    const headers = { 'comandes-client': text(client.body, 'client', 'publishableKey'), origin: quina };
    const body = {
      lines: [line(night.cervesa)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'paycomet',
      expectedTotalCents: 300,
    };
    const offOrigin = await call(`/events/${night.eventId}/orders`, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': idempotencyKey() },
      // Another app's origin (a localhost one would pass: locally any localhost origin may, as for client keys).
      json: { ...body, returnUrl: 'https://comandes.example.org/a/comanda' },
    });
    expectProblem(offOrigin, 400, 'validation');
    const placed = await call(`/events/${night.eventId}/orders`, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': idempotencyKey() },
      json: { ...body, returnUrl: `${quina}/comanda?table=5` },
    });
    expectStatus(placed, 201);
    const { ref, orderId } = placedParts(placed);
    const back = await call(`/paycomet/return/${ref}?r=ok`, { redirect: 'manual' });
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe(`${quina}/comanda?table=5&payment=ok&orderId=${orderId}`);
  });
});

describe('PAYCOMET’s notification', () => {
  it('is answered once: a repeat changes nothing', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    const body = await notificationBody({ Order: ref, Amount: '600', AuthCode: '492541' });
    expectStatus(await postNotification(body), 200);
    const once = await customerRead(night.eventId, orderId, token);
    expectStatus(await postNotification(body), 200);
    expect(await customerRead(night.eventId, orderId, token)).toEqual(once);
  });

  it('marks a refusal failed, and a success after it (another card on the same page) still pays', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    await paycometRefused(ref, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ status: 'failed', failureReason: 'PAYCOMET: Operación denegada' }],
    });
    await paycometPaid(ref, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded' }],
    });
    // A refusal that arrives late changes nothing.
    await paycometRefused(ref, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ payments: [{ status: 'succeeded' }] });
  });

  it('refuses a success for another amount (logged, answered 200 so PAYCOMET stops)', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const wrong = await postNotification(await notificationBody({ Order: ref, Amount: '1' }));
    expectStatus(wrong, 200);
    expect(warn).toHaveBeenCalled();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ payments: [{ status: 'pending' }] });
  });

  it('records a chargeback for managers, moving no money', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId } = placedParts(await paycometOrder(night));
    await paycometPaid(ref, 600);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const chargeback = await postNotification(
      await notificationBody({ TransactionType: '106', Order: ref, Amount: '600', BankDateTime: '20270110120000' }),
    );
    expectStatus(chargeback, 200);
    expect(warn).toHaveBeenCalledWith('PAYCOMET chargeback', expect.objectContaining({ amountCents: 600 }));
    const entries = await lastLogEntries(night.eventId);
    expect(entries[0]).toMatchObject({ type: 'payment.updated', audit: { action: 'payment.paycomet.chargeback' } });
    expect(text(entries[0], 'audit', 'reason')).toContain('chargeback');
    const order = await getOrder(night.owner, night.eventId, orderId);
    expect(order).toMatchObject({ paymentState: 'paid', money: { paidCents: 600 }, refunds: [] });
  });
});

describe('the return from PAYCOMET’s page', () => {
  it('asks PAYCOMET at once, so the order is often paid before the customer lands on it', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    paycomet.statuses.set(ref, {
      state: 'succeeded',
      amountCents: 600,
      currency: 'EUR',
      authCode: '492541',
      refundedCents: [],
    });
    const back = await call(`/paycomet/return/${ref}?r=ok`, { redirect: 'manual' });
    expect(back.status).toBe(302);
    const slug = text(await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP }).then((r) => r.body), 'slug');
    expect(back.headers.get('location')).toBe(`${ORIGIN}/${slug}/comanda/${orderId}?payment=ok&orderId=${orderId}`);
    expect(paycomet.infos).toEqual([ref]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded' }],
    });
  });

  it('says `ko`, and the page isn’t handed out again: another try makes a new one, superseding it', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token, paymentId } = placedParts(await paycometOrder(night));
    // Before coming back, asking again hands out the same page.
    const reused = await redirectAgain(night.eventId, orderId, token);
    expectStatus(reused, 200);
    expect(field(reused.body, 'paymentId')).toBe(paymentId);
    expect(paycomet.forms).toHaveLength(1);

    const back = await call(`/paycomet/return/${ref}?r=ko`, { redirect: 'manual' });
    expect(back.headers.get('location')).toMatch(/\?payment=ko&orderId=/u);
    const retry = await redirectAgain(night.eventId, orderId, token);
    expectStatus(retry, 200);
    expect(field(retry.body, 'paymentId')).not.toBe(paymentId);
    expect(paycomet.forms).toHaveLength(2);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      payments: [
        { id: paymentId, status: 'cancelled' },
        { status: 'pending', provider: 'paycomet' },
      ],
    });
  });
});

describe('late and superseded successes', () => {
  it('counts a superseded try paid while the order still owes: it pays the order, and a second one goes back', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const first = placedParts(await paycometOrder(night));
    await call(`/paycomet/return/${first.ref}?r=ko`, { redirect: 'manual' });
    const second = redirectOf((await redirectAgain(night.eventId, first.orderId, first.token)).body);
    expect(second.paymentId).not.toBe(first.paymentId);

    // The first page was paid anyway: it still counts, and nothing goes back.
    await paycometPaid(first.ref, 600);
    expect(await customerRead(night.eventId, first.orderId, first.token)).toMatchObject({
      status: 'placed',
      paymentState: 'paid',
      refunds: [],
      payments: [
        { id: first.paymentId, status: 'succeeded' },
        { id: second.paymentId, status: 'pending' },
      ],
    });
    // Then the second too: what goes beyond what the order owes is refunded, through PAYCOMET.
    await paycometPaid(second.ref, 600, { AuthCode: '777777' });
    await runAlarm(night.eventId);
    expect(paycomet.refunds).toEqual([{ ref: second.ref, amountCents: 600, authCode: '777777' }]);
    expect(await customerRead(night.eventId, first.orderId, first.token)).toMatchObject({
      paymentState: 'paid',
      refunds: [
        { reason: 'overpaid', route: 'paycomet', status: 'succeeded', amountCents: 600, paymentId: second.paymentId },
      ],
    });
  });

  it('refunds all of a success after the order expired, through PAYCOMET', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'expired',
      payments: [{ status: 'cancelled' }],
    });
    await paycometPaid(ref, 600);
    await runAlarm(night.eventId);
    expect(paycomet.refunds).toEqual([{ ref, amountCents: 600, authCode: '492541' }]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'expired',
      refunded: true,
      money: { paidCents: 0 },
      refunds: [{ reason: 'overpaid', route: 'paycomet', status: 'succeeded', amountCents: 600 }],
    });
  });
});

describe('refunds of PAYCOMET payments', () => {
  it('refunds part through PAYCOMET, and its notification is matched, not counted twice', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId } = placedParts(await paycometOrder(night));
    await paycometPaid(ref, 600);
    const order = await getOrder(night.owner, night.eventId, orderId);
    const refunded = await call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...night.owner.auth, 'if-match': `"${String(version(order))}"`, 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 250, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    expect(field(refunded.body, 'refunds', 0)).toMatchObject({
      route: 'paycomet',
      status: 'pending',
      amountCents: 250,
    });
    await runAlarm(night.eventId);
    expect(paycomet.refunds).toEqual([{ ref, amountCents: 250, authCode: '492541' }]);
    const done = await getOrder(night.owner, night.eventId, orderId);
    expect(done).toMatchObject({
      refunds: [{ status: 'succeeded', route: 'paycomet' }],
      money: { refundedCents: 250 },
    });
    // PAYCOMET notifies the refund it made for us.
    expectStatus(
      await postNotification(await notificationBody({ TransactionType: '2', Order: ref, Amount: '250' })),
      200,
    );
    const after = await getOrder(night.owner, night.eventId, orderId);
    expect(field(after, 'refunds')).toHaveLength(1);
    expect(after).toMatchObject({ money: { refundedCents: 250 } });
    // One made in PAYCOMET's panel is recorded, so the money adds up.
    expectStatus(
      await postNotification(await notificationBody({ TransactionType: '2', Order: ref, Amount: '100' })),
      200,
    );
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      money: { refundedCents: 350 },
      refunds: [{ amountCents: 250 }, { amountCents: 100, route: 'paycomet', note: 'Fet al panell de PAYCOMET' }],
    });
  });

  it('never refunds twice: after an unclear answer it asks PAYCOMET, which already did it', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId } = placedParts(await paycometOrder(night));
    await paycometPaid(ref, 600);
    paycomet.statuses.set(ref, { state: 'succeeded', amountCents: 600, authCode: '492541', refundedCents: [] });
    paycomet.failRefunds = 'unclear';
    const order = await getOrder(night.owner, night.eventId, orderId);
    const refunded = await call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...night.owner.auth, 'if-match': `"${String(version(order))}"`, 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 200, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    await runAlarm(night.eventId);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'pending' }],
    });
    paycomet.failRefunds = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10_000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    // It went through the first time: no second refund at PAYCOMET.
    expect(paycomet.refunds).toEqual([]);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded', amountCents: 200 }],
    });
  });

  it('marks a refund PAYCOMET refuses for good failed at once', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId } = placedParts(await paycometOrder(night));
    await paycometPaid(ref, 600);
    paycomet.failRefunds = 'refused';
    const order = await getOrder(night.owner, night.eventId, orderId);
    const refunded = await call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...night.owner.auth, 'if-match': `"${String(version(order))}"`, 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 200, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    await runAlarm(night.eventId);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ refunds: [{ status: 'failed' }] });
  });
});

describe('polling PAYCOMET', () => {
  it('asks about a try it hasn’t heard of after about 30 s, and pays the order on its word', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { ref, orderId, token } = placedParts(await paycometOrder(night));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31_000);
    await runAlarm(night.eventId);
    expect(paycomet.infos).toEqual([ref]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ payments: [{ status: 'pending' }] });
    paycomet.statuses.set(ref, {
      state: 'succeeded',
      amountCents: 600,
      currency: 'EUR',
      authCode: '1',
      refundedCents: [],
    });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    expect(paycomet.infos).toEqual([ref, ref]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded' }],
    });
  });

  it('stops after the last poll, and catches up missed polls with one', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    placedParts(await paycometOrder(night));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 40 * 60_000);
    await runAlarm(night.eventId);
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    expect(paycomet.infos).toHaveLength(1);
  });
});

describe('a pay QR on PAYCOMET’s page', () => {
  it('pays the order and comes back to the customer app’s pay page', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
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
      headers: { 'idempotency-key': idempotencyKey(), 'cf-connecting-ip': '203.0.113.9' },
    });
    expectStatus(redirect, 200);
    const { ref } = redirectOf(redirect.body);
    expect(paycomet.forms).toEqual([expect.objectContaining({ amountCents: 300, originalIp: '203.0.113.9' })]);
    await paycometPaid(ref, 300);
    // As Stripe's: the pay page's stream (the pay token's, this order's) hears it.
    const paidEntries = await lastLogEntries(night.eventId);
    expect(paidEntries.map((entry) => field(entry, 'type'))).toContain('order.payment_updated');
    expect(paidEntries.find((entry) => field(entry, 'type') === 'order.payment_updated')).toMatchObject({
      customer: { orderId, message: { type: 'order.payment_updated', order: { id: orderId, paymentState: 'paid' } } },
    });
    const back = await call(`/paycomet/return/${ref}?r=ok`, { redirect: 'manual' });
    expect(back.headers.get('location')).toBe(`${text(link.body, 'url')}?payment=ok&orderId=${orderId}`);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      payments: [{ method: 'customerPhone', provider: 'paycomet', status: 'succeeded' }],
    });
    const spent = await call(`/events/${night.eventId}/pay/${payToken}`);
    expect(field(spent.body, 'balanceCents')).toBe(0);
  });

  it('is refused with `paymentProviderChanged` while the event pays with Stripe', async () => {
    noRedsys();
    fakeStripe();
    fakePaycomet();
    const night = await openNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    const refused = await call(`/events/${night.eventId}/pay/${text(link.body, 'payToken')}/payment-redirect`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectProblem(refused, 409, 'paymentProviderChanged');
    expect(refused.body).toMatchObject({ reason: 'switched' });
  });
});

describe('Stripe alongside', () => {
  it('still takes a request for Stripe while the event pays with PAYCOMET, superseding a PAYCOMET try', async () => {
    const stripe = fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const { orderId, token, paymentId } = placedParts(await paycometOrder(night));
    const online = await call(`/events/${night.eventId}/orders/${orderId}/online-payment`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
    });
    expectStatus(online, 200);
    expect(stripe.intents).toHaveLength(1);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      payments: [{ id: paymentId, status: 'cancelled', provider: 'paycomet' }, { status: 'pending' }],
    });
    await stripeSucceeded(night.eventId, 'pi_test_1', 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'placed' });
  });

  it('splits phone payments by provider in the metrics and the report', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const byPaycomet = placedParts(await paycometOrder(night));
    await paycometPaid(byPaycomet.ref, 600);
    const byStripe = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    expectStatus(byStripe, 201);
    await stripeSucceeded(night.eventId, 'pi_test_1', 150);
    const metrics = await call(`/events/${night.eventId}/metrics`, { headers: night.owner.auth });
    expectStatus(metrics, 200);
    expect(field(metrics.body, 'income', 'byMethod')).toEqual([
      { method: 'customerPhone', provider: 'stripe', amountCents: 150 },
      { method: 'customerPhone', provider: 'paycomet', amountCents: 600 },
    ]);
    const report = await call(`/events/${night.eventId}/report`, { headers: night.owner.auth });
    expectStatus(report, 200);
    expect(field(report.body, 'byMethod')).toEqual([
      { method: 'customerPhone', provider: 'stripe', count: 1, paymentsCents: 150, refundsCents: 0 },
      { method: 'customerPhone', provider: 'paycomet', count: 1, paymentsCents: 600, refundsCents: 0 },
    ]);
    const csv = await call(`/events/${night.eventId}/report.csv`, { headers: night.owner.auth });
    expectStatus(csv, 200);
    const csvText = await csv.response.text();
    expect(csvText).toContain('Mòbil del client · Paycomet');
    expect(csvText).toContain('Mòbil del client · Stripe');
  });

  it('labels phone payments by provider once PAYCOMET took some, and plainly while only Stripe did', () => {
    expect(methodLabel('customerPhone', 'stripe', false)).toBe('Mòbil del client');
    expect(methodLabel('customerPhone', 'stripe', true)).toBe('Mòbil del client · Stripe');
    expect(methodLabel('customerPhone', 'paycomet', true)).toBe('Mòbil del client · Paycomet');
    expect(methodLabel('cash', undefined, true)).toBe('Efectiu');
  });
});
