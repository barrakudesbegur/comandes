import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BIZUM_REQUEST_TTL_MS, cents } from '@comandes/domain';

import { config } from '../src/env.ts';
import { forgetBizumRefusals } from '../src/features/payments/bizum.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { readStart } from '../src/integrations/redsys/bizum.ts';
import { decodeParameters } from '../src/integrations/redsys/signature.ts';
import { roomFor } from '../src/room/stub.ts';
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
  TO_TABLE,
  version,
} from './order-fixtures.ts';
import {
  type FakeRedsys,
  quietRedsys,
  redirectOf,
  redsysNight,
  redsysPaid,
  redsysRefused,
  refRow,
  useProvider,
} from './redsys-fixtures.ts';

/**
 * Bizum from comandes' own page (docs/plan-bizum-rtp.md), end to end against a fake Redsys: the request to pay and
 * every answer Bizum gives (sent, its own confirmation, a bank without requests to pay, no Bizum, a refusal, a
 * timeout), the payment through the notification or the polling, a request nobody approves, the limits, the pay QR,
 * a refund, and what stays as it was.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
  forgetBizumRefusals();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  quietRedsys();
  forgetBizumRefusals();
});

const PHONE = '600 00 00 01';
const E164 = '+34600000001';

/** A customer's order paid now on Redsys, as the cart places it before asking for Bizum. */
async function placed(night: Night, quantity = 2, token?: string) {
  const result = await customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, quantity)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 300 * quantity,
    },
    token,
  );
  expectStatus(result, 201);
  return {
    orderId: text(result.body, 'order', 'id'),
    token: text(result.body, 'customer', 'token'),
    page: await redirectOf(result.body, 'redirect'),
  };
}

function askBizum(
  eventId: string,
  orderId: string,
  token: string,
  phone = PHONE,
  key = idempotencyKey(),
): Promise<Call> {
  return call(`/events/${eventId}/orders/${orderId}/bizum-request`, {
    method: 'POST',
    headers: { ...customerHeaders(token), 'idempotency-key': key },
    json: { phone },
  });
}

async function customerRead(eventId: string, orderId: string, token: string): Promise<unknown> {
  const result = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
  expectStatus(result, 200);
  return result.body;
}

/** The order number of the latest Bizum request the fake was asked to send. */
function lastRequest(redsys: FakeRedsys) {
  const request = redsys.bizumRequests.at(-1);
  if (request === undefined) throw new Error('No Bizum request was sent');
  return request;
}

async function later(eventId: string, ms: number): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
  await runAlarm(eventId);
}

async function bizumRows(eventId: string): Promise<{ at: number; doc: string }[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room, state) =>
    state.storage.sql
      .exec('SELECT at, doc FROM bizum_requests')
      .toArray()
      .map((row) => ({ at: Number(row['at']), doc: typeof row['doc'] === 'string' ? row['doc'] : '' })),
  );
}

describe('Bizum from our page: the request goes out', () => {
  it('shows on the public event while Redsys takes payments, and can be switched off', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(field(shown.body, 'redsys')).toEqual({
      livemode: false,
      bizumRequest: true,
      savedCards: true,
      cardForm: true,
    });
    const off: Record<string, string> = { REDSYS_BIZUM_REQUEST: 'off' };
    expect(config({ ...env, ...off }).redsys?.bizumRequest).toBe(false);
    expect(config(env).redsys?.bizumRequest).toBe(true);
  });

  it('sends the request for what the order owes, and supersedes the page’s try', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, page } = await placed(night);
    const asked = await askBizum(night.eventId, orderId, token);
    expectStatus(asked, 200);
    const request = lastRequest(redsys);
    expect(request).toMatchObject({
      amountCents: 600,
      phone: E164,
      merchantUrl: `${ORIGIN}/v1/redsys/notifications`,
      description: 'Quina de prova · comanda',
    });
    expect(request.order).not.toBe(page.order);
    expect(asked.body).toMatchObject({ outcome: 'sent', amountCents: 600, currency: 'eur' });
    const paymentId = text(asked.body, 'paymentId');
    expect(request.merchantData).toBe(paymentId);
    const expiresAt = Date.parse(text(asked.body, 'expiresAt'));
    expect(Math.abs(expiresAt - Date.now() - BIZUM_REQUEST_TTL_MS)).toBeLessThan(5_000);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [
        { id: page.paymentId, status: 'cancelled', provider: 'redsys' },
        { id: paymentId, status: 'pending', provider: 'redsys', bizumRequest: true, redsysOrder: request.order },
      ],
    });
    // Its row is a request to pay: its page never posts a form (no backup was asked for).
    const row = await env.DB.prepare('SELECT ref, bizum FROM redsys_refs WHERE redsys_order = ?')
      .bind(request.order)
      .first();
    expect(row?.['bizum']).toBe('request');
    const opened = await call(`/redsys/pay/${String(row?.['ref'])}`, { redirect: 'manual' });
    expect(opened.status).toBe(302);
    expect(redsys.forms).toEqual([]);
    // The limits keep a hash of the number, never the number.
    const rows = await bizumRows(night.eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.doc).not.toContain('600000001');
  });

  it('pays the order on Redsys’s notification, as Bizum (68)', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    await redsysPaid(lastRequest(redsys).order, 600, { payMethod: '68' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      paymentState: 'paid',
    });
  });

  it('fails the try when the customer rejects it in their bank’s app, and another request may follow', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    await redsysRefused(lastRequest(redsys).order, 600, '0184');
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ status: 'cancelled' }, { status: 'failed', failureReason: 'Redsys: 0184', bizumRequest: true }],
    });
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    expect(redsys.bizumRequests).toHaveLength(2);
  });

  it('pays through the polling when no notification comes: asked within seconds, not minutes', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    const { order } = lastRequest(redsys);
    await later(night.eventId, 7_000);
    expect(redsys.asked).toEqual([order]);
    redsys.statuses.set(order, { state: 'succeeded', amountCents: cents(600), refundedCents: [] });
    await later(night.eventId, 6_000);
    vi.useRealTimers();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('lets a request nobody answers lapse after Bizum’s 4 minutes; a late approval still pays', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    const { order } = lastRequest(redsys);
    await later(night.eventId, 3 * 60_000 + 10_000);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      payments: [{ status: 'cancelled' }, { status: 'pending' }],
    });
    await later(night.eventId, 80_000);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ status: 'cancelled' }, { status: 'failed', failureReason: "Bizum: no s'ha acceptat a temps" }],
    });
    vi.useRealTimers();
    await redsysPaid(order, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('treats a request whose answer was lost as sent: Redsys’s word decides', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    redsys.bizumAnswers.push('unclear');
    const asked = await askBizum(night.eventId, orderId, token);
    expect(asked.body).toMatchObject({ outcome: 'sent' });
    await redsysPaid(lastRequest(redsys).order, 600);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('never sends a second request after an error it can’t read', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    const request = vi.spyOn(redsys, 'bizumRequest').mockRejectedValueOnce(new DOMException('cut', 'TimeoutError'));
    const key = idempotencyKey();
    const first = await askBizum(night.eventId, orderId, token, PHONE, key);
    expect(first.body).toMatchObject({ outcome: 'sent' });
    expect((await askBizum(night.eventId, orderId, token, PHONE, key)).body).toEqual(first.body);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('answers a replay of the same key with the first answer, and sends nothing more', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    const key = idempotencyKey();
    const first = await askBizum(night.eventId, orderId, token, PHONE, key);
    const again = await askBizum(night.eventId, orderId, token, PHONE, key);
    expect(again.body).toEqual(first.body);
    expect(redsys.bizumRequests).toHaveLength(1);
  });

  it('refunds a Bizum request’s payment through Redsys, with its own order number', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    const { order } = lastRequest(redsys);
    await redsysPaid(order, 600);
    const paidOrder = await getOrder(night.owner, night.eventId, orderId);
    const refunded = await call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: {
        ...night.owner.auth,
        'if-match': `"${String(version(paidOrder))}"`,
        'idempotency-key': idempotencyKey(),
      },
      json: { kind: 'amount', amountCents: 200, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    await runAlarm(night.eventId);
    expect(redsys.refunds).toEqual([{ order, amountCents: 200 }]);
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      refunds: [{ route: 'redsys', status: 'succeeded', amountCents: 200 }],
    });
  });
});

describe('Bizum from our page: when it goes to Redsys’s page instead', () => {
  it('opens Redsys’s page on Bizum with the number filled in when the bank takes no requests to pay', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    redsys.bizumAnswers.push({ kind: 'noRequestToPay', code: 'BIZ00202' });
    const asked = await askBizum(night.eventId, orderId, token);
    expectStatus(asked, 200);
    expect(asked.body).toMatchObject({ outcome: 'redirect', reason: 'noRequestToPay' });
    const { ref, order } = await redirectOf(asked.body, 'redirect');
    // A new order number: the refused request used its own up.
    expect(order).not.toBe(lastRequest(redsys).order);
    const row = await refRow(ref);
    expect(row?.['bizum']).toBe('page');
    expect(String(row?.['bizum_phone'])).not.toContain('600000001');
    const page = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    expectStatus(page, 200);
    const html = await page.response.text();
    expect(html).toContain('Obrint Bizum…');
    expect(redsys.forms.at(-1)?.bizum).toEqual({ phone: E164 });
    const parameters = /name="Ds_MerchantParameters" value="([^"]+)"/u.exec(html)?.[1] ?? '';
    expect(decodeParameters(parameters)).toMatchObject({
      ds_merchant_order: order,
      ds_merchant_paymethods: 'z',
      ds_merchant_bizum_mobilenumber: E164,
    });
    // The number goes once the page has it.
    expect((await refRow(ref))?.['bizum_phone']).toBeNull();
    await redsysPaid(order, 600, { payMethod: '68' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('clears a number kept for Redsys’s page once its try expired unopened', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const first = await placed(night);
    redsys.bizumAnswers.push({ kind: 'noRequestToPay', code: 'BIZ00202' });
    const { ref } = await redirectOf((await askBizum(night.eventId, first.orderId, first.token)).body, 'redirect');
    await env.DB.prepare("UPDATE redsys_refs SET expires_at = '2026-01-01T00:00:00.000Z' WHERE ref = ?")
      .bind(ref)
      .run();
    const second = await placed(night, 1);
    expectStatus(await askBizum(night.eventId, second.orderId, second.token, '700 000 000'), 200);
    expect((await refRow(ref))?.['bizum_phone']).toBeNull();
  });

  it('backs a request up on Redsys’s page when Bizum asks to, with the same order number and Bizum’s id', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    redsys.bizumAnswers.push({ kind: 'backup', idOper: '18446848272627838632289363136087587' });
    const asked = await askBizum(night.eventId, orderId, token);
    expect(asked.body).toMatchObject({ outcome: 'redirect', reason: 'backup' });
    const { ref, order } = await redirectOf(asked.body, 'redirect');
    expect(order).toBe(lastRequest(redsys).order);
    const page = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    expectStatus(page, 200);
    const parameters = /name="Ds_MerchantParameters" value="([^"]+)"/u.exec(await page.response.text())?.[1] ?? '';
    expect(decodeParameters(parameters)).toMatchObject({
      ds_merchant_order: order,
      ds_merchant_paymethods: 'z',
      ds_merchant_bizum_idoper: '18446848272627838632289363136087587',
    });
    expect(decodeParameters(parameters)).not.toHaveProperty('ds_merchant_bizum_mobilenumber');
    await redsysPaid(order, 600, { payMethod: '68' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('says a number has no Bizum, creates nothing, and lets the card or another number follow', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token, page } = await placed(night);
    redsys.bizumAnswers.push({ kind: 'notBizum', code: 'BIZ00009' });
    const asked = await askBizum(night.eventId, orderId, token, '600 00 00 99');
    expectStatus(asked, 200);
    expect(asked.body).toEqual({ outcome: 'notBizum' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'awaitingPayment',
      payments: [{ id: page.paymentId, status: 'pending' }],
    });
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    const card = await call(`/events/${night.eventId}/orders/${orderId}/payment-redirect`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
    });
    expectStatus(card, 200);
  });

  it('goes to Redsys’s page when the terminal refuses requests to pay, and leaves it alone for a while', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    redsys.bizumAnswers.push({ kind: 'refused', code: 'SIS0458', terminal: true });
    const asked = await askBizum(night.eventId, orderId, token);
    expect(asked.body).toMatchObject({ outcome: 'redirect', reason: 'unavailable' });
    const again = await askBizum(night.eventId, orderId, token);
    expect(again.body).toMatchObject({ outcome: 'redirect', reason: 'unavailable' });
    expect(redsys.bizumRequests).toHaveLength(1);
  });
});

describe('Bizum from our page: who may ask, and how often', () => {
  it('refuses a number that isn’t a mobile, and sends nothing', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    const asked = await askBizum(night.eventId, orderId, token, '972 12 34 56');
    expectProblem(asked, 400, 'validation');
    expect(redsys.bizumRequests).toEqual([]);
  });

  it('only for the order’s own customer, while it owes something, on an event that pays on Redsys', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const mine = await placed(night);
    const theirs = await placed(night, 1);
    expectProblem(await askBizum(night.eventId, mine.orderId, theirs.token), 404, 'notFound');
    await redsysPaid(mine.page.order, 600);
    expectProblem(await askBizum(night.eventId, mine.orderId, mine.token), 409, 'invalidTransition');
    expectStatus(await useProvider(night, 'stripe'), 200);
    const refused = await askBizum(night.eventId, theirs.orderId, theirs.token);
    expectProblem(refused, 409, 'paymentProviderChanged');
    expect(refused.body).toMatchObject({ provider: 'stripe', reason: 'switched' });
    expect(redsys.bizumRequests).toEqual([]);
  });

  it('sends three per order at most, and a resend only 20 seconds after the last', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    const soon = await askBizum(night.eventId, orderId, token);
    expectProblem(soon, 429, 'rateLimited');
    expect(Number(field(soon.body, 'retryAfterSeconds'))).toBeGreaterThan(10);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 21_000);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    vi.setSystemTime(Date.now() + 21_000);
    expectStatus(await askBizum(night.eventId, orderId, token), 200);
    vi.setSystemTime(Date.now() + 21_000);
    expectProblem(await askBizum(night.eventId, orderId, token), 429, 'rateLimited');
    vi.useRealTimers();
    expect(redsys.bizumRequests).toHaveLength(3);
  });

  it('sends four to a number in a quarter of an hour, whoever asks, and forgets them a day later', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    for (let index = 0; index < 4; index += 1) {
      const { orderId, token } = await placed(night, 1);
      expectStatus(await askBizum(night.eventId, orderId, token), 200);
    }
    const fifth = await placed(night, 1);
    expectProblem(await askBizum(night.eventId, fifth.orderId, fifth.token), 429, 'rateLimited');
    expectStatus(await askBizum(night.eventId, fifth.orderId, fifth.token, '700 000 000'), 200);
    expect(redsys.bizumRequests).toHaveLength(5);
    expect(await bizumRows(night.eventId)).toHaveLength(5);
    await later(night.eventId, 24 * 60 * 60_000 + 60_000);
    vi.useRealTimers();
    expect(await bizumRows(night.eventId)).toEqual([]);
  });
});

describe('Bizum from our page: a pay QR', () => {
  it('sends the request for the pay link’s order, and keeps the link alive while the customer approves', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const placedByMember = await memberOrder(night.owner, night.eventId, {
      lines: [line(night.aigua, 2)],
      handover: TO_TABLE,
    });
    const orderId = text(placedByMember.body, 'order', 'id');
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    expectStatus(link, 201);
    const payToken = text(link.body, 'payToken');
    const asked = await call(`/events/${night.eventId}/pay/${payToken}/bizum-request`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
      json: { phone: PHONE },
    });
    expectStatus(asked, 200);
    expect(asked.body).toMatchObject({ outcome: 'sent', amountCents: 300 });
    await redsysPaid(lastRequest(redsys).order, 300, { payMethod: '68' });
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      payments: [{ method: 'customerPhone', provider: 'redsys', status: 'succeeded', bizumRequest: true }],
    });
  });

  it('comes back to the pay page from Redsys’s page', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const placedByMember = await memberOrder(night.owner, night.eventId, {
      lines: [line(night.aigua, 2)],
      handover: TO_TABLE,
    });
    const orderId = text(placedByMember.body, 'order', 'id');
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    const payToken = text(link.body, 'payToken');
    redsys.bizumAnswers.push({ kind: 'noRequestToPay', code: 'BIZ00202' });
    const asked = await call(`/events/${night.eventId}/pay/${payToken}/bizum-request`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
      json: { phone: PHONE },
    });
    expect(asked.body).toMatchObject({ outcome: 'redirect', reason: 'noRequestToPay' });
    const { ref, order } = await redirectOf(asked.body, 'redirect');
    const back = await call(`/redsys/return/${ref}/ok`, { redirect: 'manual' });
    expect(back.headers.get('location')).toBe(`${text(link.body, 'url')}?payment=ok&orderId=${orderId}`);
    expect(order).toMatch(/^\d{4}/u);
  });
});

describe('what Bizum answers a request to pay (as on Sabadell’s test terminal, 14 Dec 2026)', () => {
  it('reads each answer', () => {
    const base = { ds_order: '911531RT150', ds_response: '9998' };
    expect(readStart({ ...base, ds_rtpresponse: 'BIZ00000' })).toEqual({ kind: 'sent' });
    expect(readStart({ ...base, ds_rtpresponse: 'BIZ00233', ds_bizum_idoper: '2159276' })).toEqual({
      kind: 'backup',
      idOper: '2159276',
    });
    expect(readStart({ ...base, ds_response: '9800', ds_rtpresponse: 'BIZ00202' })).toEqual({
      kind: 'noRequestToPay',
      code: 'BIZ00202',
    });
    expect(readStart({ ...base, ds_response: '9800', ds_rtpresponse: 'BIZ00009' })).toEqual({
      kind: 'notBizum',
      code: 'BIZ00009',
    });
    expect(readStart({ ...base, ds_response: '9800', ds_rtpresponse: 'BIZ00224' })).toEqual({
      kind: 'refused',
      code: 'BIZ00224',
      terminal: false,
    });
    expect(readStart({ ...base, ds_rtpresponse: 'BIZ00233' })).toEqual({
      kind: 'refused',
      code: 'BIZ00233',
      terminal: false,
    });
    expect(readStart(base)).toEqual({ kind: 'sent' });
    expect(() => readStart({ ds_rtpresponse: 'nonsense' })).toThrow(/unexpected shape/u);
  });
});

describe('what stays as it was', () => {
  it('a request that names no provider still pays with Stripe; a Redsys order still gets Redsys’s page', async () => {
    const stripe = fakeStripe();
    const { night, redsys } = await redsysNight();
    const byStripe = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    expectStatus(byStripe, 201);
    expect(field(byStripe.body, 'payment', 'clientSecret')).toBeTypeOf('string');
    expect(stripe.intents).toHaveLength(1);
    const { page } = await placed(night);
    expect(page.url).toContain('/v1/redsys/pay/');
    expect(redsys.bizumRequests).toEqual([]);
  });
});
