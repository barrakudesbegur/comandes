import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { roomFor } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf } from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, ORIGIN, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  fakeStripe,
  line,
  type Night,
  PICKUP,
} from './order-fixtures.ts';
import {
  quietRedsys,
  redirectOf,
  redsysNight,
  redsysPaid,
  refRow,
  returnFrom,
  signedResult,
} from './redsys-fixtures.ts';

/**
 * Kept cards (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards), end to end against a fake Redsys: a
 * card payment on Redsys's page that asks to keep the card, the reference in Redsys's notification (or the return's
 * signed fields), the customer's view of it, a later payment with it over REST (paid, the bank's check on Redsys's
 * page, refused, unclear), forgetting it, and closing the event.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  quietRedsys();
});

const REFERENCE = 'b262b3ad394f57e327d507d01b336b77d5135611';
/** What Redsys's notification adds for a kept card (Redsys › Tokenización CIT). */
const KEPT = {
  Ds_Merchant_Identifier: REFERENCE,
  Ds_ExpiryDate: '4912',
  Ds_Card_Number: '454881******0004',
  Ds_Card_Brand: '1',
  Ds_Merchant_Cof_Txnid: '2512180000001',
};
const BROWSER = {
  language: 'ca-ES',
  colorDepth: 24,
  screenWidth: 390,
  screenHeight: 844,
  timeZoneOffset: -60,
};

/** A customer's order paid now on Redsys, asking to keep the card or not. */
async function placed(night: Night, options: { readonly saveCard?: boolean; readonly token?: string } = {}) {
  const result = await customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, 1)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 300,
      ...(options.saveCard === undefined ? {} : { saveCard: options.saveCard }),
    },
    options.token,
  );
  expectStatus(result, 201);
  const token = options.token ?? text(result.body, 'customer', 'token');
  return { orderId: text(result.body, 'order', 'id'), token, page: await redirectOf(result.body, 'redirect') };
}

function savedCard(eventId: string, token: string): Promise<Call> {
  return call(`/events/${eventId}/customers/me/saved-card`, { headers: customerHeaders(token) });
}

function paySaved(eventId: string, orderId: string, token: string, key = idempotencyKey()): Promise<Call> {
  return call(`/events/${eventId}/orders/${orderId}/saved-card-payment`, {
    method: 'POST',
    headers: { ...customerHeaders(token), 'idempotency-key': key, 'user-agent': 'Mozilla/5.0 (iPhone)' },
    json: { browser: BROWSER },
  });
}

async function customerRead(eventId: string, orderId: string, token: string): Promise<unknown> {
  const result = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
  expectStatus(result, 200);
  return result.body;
}

/** A customer who kept a card: paid on Redsys's page with `saveCard`, and Redsys's notification brought it. */
async function keptCard(night: Night): Promise<{ token: string }> {
  const { token, page } = await placed(night, { saveCard: true });
  await redsysPaid(page.order, 300, { payMethod: '3', extra: KEPT });
  return { token };
}

async function savedRows(eventId: string): Promise<number> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room, state) =>
    Number(state.storage.sql.exec('SELECT count(*) AS n FROM saved_cards').one()['n']),
  );
}

describe('Kept cards: the switch', () => {
  it('shows on the public event where it’s on, and a var switches it off', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(field(shown.body, 'redsys', 'savedCards')).toBe(true);
    // Wrangler infers only 'on' now that all three environments enable saved cards.
    const off: Record<string, string> = { REDSYS_SAVED_CARDS: 'off' };
    expect(config({ ...env, ...off }).redsys?.savedCards).toBe(false);
    expect(config(env).redsys?.savedCards).toBe(true);
  });
});

describe('Kept cards: keeping one', () => {
  it('asks Redsys for a reference on a try that asked, and keeps what the notification says', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token, page } = await placed(night, { saveCard: true });
    expect((await refRow(page.ref))?.['card']).toBe('save');
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 200);
    expect(redsys.forms.at(-1)?.card).toEqual({ kind: 'save' });
    expect(field((await savedCard(night.eventId, token)).body, 'card')).toBeNull();
    await redsysPaid(page.order, 300, { payMethod: '3', extra: KEPT });
    const shown = await savedCard(night.eventId, token);
    expectStatus(shown, 200);
    expect(shown.body).toEqual({ card: { brand: 'visa', last4: '0004', expiry: '2049-12' } });
    expect(JSON.stringify(shown.body)).not.toContain(REFERENCE);
  });

  it('keeps nothing for a try that didn’t ask, whatever Redsys sends', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { token, page } = await placed(night);
    expect((await refRow(page.ref))?.['card']).toBeNull();
    await redsysPaid(page.order, 300, { payMethod: '3', extra: KEPT });
    expect(field((await savedCard(night.eventId, token)).body, 'card')).toBeNull();
  });

  it('keeps nothing for a refused try', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { token, page } = await placed(night, { saveCard: true });
    await redsysPaid(page.order, 300, { response: '0190', extra: KEPT });
    expect(field((await savedCard(night.eventId, token)).body, 'card')).toBeNull();
  });

  it('keeps it from the return’s signed fields too, and from another try on the order', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { orderId, token } = await placed(night);
    const again = await call(`/events/${night.eventId}/orders/${orderId}/payment-redirect`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
      json: { saveCard: true },
    });
    expectStatus(again, 200);
    const page = await redirectOf(again.body);
    expect((await refRow(page.ref))?.['card']).toBe('save');
    const fields = await signedResult({ order: page.order, amount: 300, payMethod: '3', extra: KEPT });
    expect((await returnFrom(page.ref, 'ok', fields)).status).toBe(302);
    expect((await savedCard(night.eventId, token)).body).toEqual({
      card: { brand: 'visa', last4: '0004', expiry: '2049-12' },
    });
  });
});

describe('Kept cards: paying with one', () => {
  it('pays in one call over REST, with the reference and the browser', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    const paid = await paySaved(night.eventId, orderId, token);
    expectStatus(paid, 200);
    expect(paid.body).toMatchObject({ outcome: 'paid', amountCents: 300, currency: 'eur' });
    const asked = redsys.cardPayments.at(-1);
    expect(asked).toMatchObject({
      amountCents: 300,
      reference: REFERENCE,
      cofTxnid: '2512180000001',
      merchantUrl: `${ORIGIN}/v1/redsys/notifications`,
      merchantData: text(paid.body, 'paymentId'),
      browser: { ...BROWSER, userAgent: 'Mozilla/5.0 (iPhone)', javaEnabled: false },
    });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({
      status: 'placed',
      paymentState: 'paid',
      payments: [{ status: 'cancelled' }, { status: 'succeeded', provider: 'redsys', redsysOrder: asked?.order }],
    });
    // Its row is never posted as a form: Redsys already has its number.
    const row = await env.DB.prepare('SELECT ref FROM redsys_refs WHERE redsys_order = ?')
      .bind(asked?.order ?? '')
      .first();
    expect((await call(`/redsys/pay/${String(row?.['ref'])}`, { redirect: 'manual' })).status).toBe(302);
  });

  it('answers a repeat of the same request from the first, without paying twice', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    const key = idempotencyKey();
    const first = await paySaved(night.eventId, orderId, token, key);
    const again = await paySaved(night.eventId, orderId, token, key);
    expect(again.body).toEqual(first.body);
    expect(redsys.cardPayments).toHaveLength(1);
  });

  it('sends the customer to Redsys’s page with the reference when their bank wants its check', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    redsys.cardAnswers.push({ kind: 'confirm', why: 'challenge' });
    const asked = await paySaved(night.eventId, orderId, token);
    expectStatus(asked, 200);
    expect(field(asked.body, 'outcome')).toBe('confirm');
    const page = await redirectOf(asked.body, 'redirect');
    expect(page.order).not.toBe(redsys.cardPayments.at(-1)?.order);
    expect((await refRow(page.ref))?.['card']).toMatch(/^use:\d{4}-/u);
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 200);
    expect(redsys.forms.at(-1)?.card).toEqual({ kind: 'use', reference: REFERENCE, cofTxnid: '2512180000001' });
    await redsysPaid(page.order, 300, { payMethod: '3' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('says refused, and forgets a card the bank no longer knows', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    redsys.cardAnswers.push({ kind: 'refused', code: '0190', forget: false });
    expect((await paySaved(night.eventId, orderId, token)).body).toEqual({ outcome: 'refused', forgotten: false });
    expect(field((await savedCard(night.eventId, token)).body, 'card')).not.toBeNull();
    redsys.cardAnswers.push({ kind: 'refused', code: 'SIS0321', forget: true });
    expect((await paySaved(night.eventId, orderId, token)).body).toEqual({ outcome: 'refused', forgotten: true });
    expect(field((await savedCard(night.eventId, token)).body, 'card')).toBeNull();
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ status: 'awaitingPayment' });
  });

  it('waits for Redsys’s word when its answer is lost, and the notification pays it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    redsys.cardAnswers.push('unclear');
    const asked = await paySaved(night.eventId, orderId, token);
    expect(asked.body).toMatchObject({ outcome: 'pending', amountCents: 300 });
    await redsysPaid(redsys.cardPayments.at(-1)?.order ?? '', 300, { payMethod: '3' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('never charges again after an error it can’t read: the first try waits for Redsys’s word', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    const charge = vi.spyOn(redsys, 'cardPayment').mockRejectedValueOnce(new DOMException('cut', 'TimeoutError'));
    const key = idempotencyKey();
    const first = await paySaved(night.eventId, orderId, token, key);
    expect(first.body).toMatchObject({ outcome: 'pending', amountCents: 300 });
    // The app repeats the request by itself, with the same key.
    expect((await paySaved(night.eventId, orderId, token, key)).body).toEqual(first.body);
    expect(charge).toHaveBeenCalledTimes(1);
    await redsysPaid(charge.mock.calls[0]?.[0].order ?? '', 300, { payMethod: '3' });
    expect(await customerRead(night.eventId, orderId, token)).toMatchObject({ paymentState: 'paid' });
  });

  it('is not found without a kept card', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { orderId, token } = await placed(night);
    expectProblem(await paySaved(night.eventId, orderId, token), 404, 'notFound');
    expect(redsys.cardPayments).toEqual([]);
  });

  it('never pays another customer’s order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const other = await placed(night);
    expectProblem(await paySaved(night.eventId, other.orderId, token), 404, 'notFound');
    expect(redsys.cardPayments).toEqual([]);
  });
});

describe('Kept cards: forgetting', () => {
  it('accepts card data after settlement, but never repeats the save after forgetting or replacing it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, token } = await placed(night, { saveCard: true });
    redsys.statuses.set(page.order, { state: 'succeeded', amountCents: cents(300), authCode: '1', refundedCents: [] });
    await returnFrom(page.ref, 'ok');
    expect((await savedCard(night.eventId, token)).body).toEqual({ card: null });
    const fields = await signedResult({ order: page.order, amount: 300, payMethod: '3', extra: KEPT });
    await returnFrom(page.ref, 'ok', fields);
    expect((await savedCard(night.eventId, token)).body).toMatchObject({ card: { last4: '0004' } });
    expectStatus(
      await call(`/events/${night.eventId}/customers/me/saved-card`, {
        method: 'DELETE',
        headers: customerHeaders(token),
      }),
      204,
    );
    await returnFrom(page.ref, 'ok', fields);
    await redsysPaid(page.order, 300, { payMethod: '3', extra: KEPT });
    expect((await savedCard(night.eventId, token)).body).toEqual({ card: null });

    const next = await placed(night, { saveCard: true, token });
    await redsysPaid(next.page.order, 300, {
      extra: { ...KEPT, Ds_Merchant_Identifier: 'other', Ds_Card_Number: '454881******1234' },
    });
    await returnFrom(page.ref, 'ok', fields);
    expect((await savedCard(night.eventId, token)).body).toMatchObject({ card: { last4: '1234' } });
  });

  it('never sends a forgotten card or its replacement through an outstanding bank challenge', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const { orderId } = await placed(night, { token });
    redsys.cardAnswers.push({ kind: 'confirm', why: 'challenge' });
    const page = await redirectOf((await paySaved(night.eventId, orderId, token)).body, 'redirect');
    await call(`/events/${night.eventId}/customers/me/saved-card`, {
      method: 'DELETE',
      headers: customerHeaders(token),
    });
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 302);
    const next = await placed(night, { saveCard: true, token });
    await redsysPaid(next.page.order, 300, { extra: { ...KEPT, Ds_Merchant_Identifier: 'other' } });
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 302);
    expect(redsys.forms).toEqual([]);
  });

  it('forgets it here and at Redsys, and again is harmless', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { token } = await keptCard(night);
    const forget = () =>
      call(`/events/${night.eventId}/customers/me/saved-card`, { method: 'DELETE', headers: customerHeaders(token) });
    expect((await forget()).status).toBe(204);
    expect(redsys.droppedCards).toEqual([REFERENCE]);
    expect(field((await savedCard(night.eventId, token)).body, 'card')).toBeNull();
    expect((await forget()).status).toBe(204);
    expect(redsys.droppedCards).toHaveLength(1);
  });

  it('forgets every card when the event closes', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const { page } = await placed(night, { saveCard: true });
    await redsysPaid(page.order, 300, { extra: KEPT });
    expect(await savedRows(night.eventId)).toBe(1);
    const closed = await call(`/events/${night.eventId}/close`, { method: 'POST', headers: night.owner.auth });
    expectStatus(closed, 200);
    expect(await savedRows(night.eventId)).toBe(0);
    const fields = await signedResult({ order: page.order, amount: 300, extra: KEPT });
    await returnFrom(page.ref, 'ok', fields);
    expect(await savedRows(night.eventId)).toBe(0);
    expectStatus(await call(`/events/${night.eventId}/reopen`, { method: 'POST', headers: night.owner.auth }), 200);
    await returnFrom(page.ref, 'ok', fields);
    expect(await savedRows(night.eventId)).toBe(0);
  });
});
