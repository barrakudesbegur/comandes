import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OrderId, PaymentId } from '@comandes/contract';
import { cents } from '@comandes/domain';

import { hashToken } from '../src/auth/crypto.ts';
import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { forgetRedsysProbes } from '../src/integrations/redsys/payments.ts';
import { callRoom } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf } from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  fakeStripe,
  line,
  type Night,
  pay as takePayment,
  PICKUP,
  runAlarm,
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
  rejectKey,
} from './redsys-fixtures.ts';

/**
 * Charging a card ourselves, typed on our page or kept (`features/payments/charge.ts`, `charging.ts`): the independent
 * review's findings of 23 Dec 2026, one by one. Money is never taken for what an order no longer owes, never twice, and
 * never lost, and the customer is never left waiting for a payment that isn't coming.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  vi.useRealTimers();
  quietRedsys();
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const OPERATION = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const CHECK = {
  kind: 'check',
  check: { acsUrl: 'https://acs.example.org/check', creq: 'eyJhIjoiYiJ9', protocolVersion: '2.2.0' },
} as const;
const BROWSER = { language: 'ca-ES', colorDepth: 24, screenWidth: 390, screenHeight: 844, timeZoneOffset: -60 };
const KEPT = {
  Ds_Merchant_Identifier: 'b262b3ad394f57e327d507d01b336b77d5135611',
  Ds_ExpiryDate: '4912',
  Ds_Card_Number: '454881******0004',
  Ds_Card_Brand: '1',
  Ds_Merchant_Cof_Txnid: '2512180000001',
};

interface Ordered {
  readonly orderId: string;
  readonly token: string;
}

/** A 3 € order: `payNow` waits for its money and expires in 15 minutes; `atHandover` is placed, and still owes it. */
async function ordered(
  night: Night,
  paymentChoice: 'payNow' | 'atHandover' = 'atHandover',
  token?: string,
): Promise<Ordered> {
  const result = await customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, 1)],
      handover: PICKUP,
      paymentChoice,
      expectedTotalCents: 300,
      ...(paymentChoice === 'payNow' ? { paymentProvider: 'redsys' } : {}),
    },
    token,
  );
  expectStatus(result, 201);
  return { orderId: text(result.body, 'order', 'id'), token: token ?? text(result.body, 'customer', 'token') };
}

function post(night: Night, order: Ordered, path: string, json?: object, key = idempotencyKey()): Promise<Call> {
  return call(`/events/${night.eventId}/orders/${order.orderId}/${path}`, {
    method: 'POST',
    headers: { ...customerHeaders(order.token), 'idempotency-key': key, 'user-agent': 'Mozilla/5.0 (iPhone)' },
    ...(json === undefined ? {} : { json }),
  });
}

async function newForm(night: Night): Promise<{ form: string; order: string }> {
  const made = await call(`/events/${night.eventId}/card-form`, { method: 'POST', headers: CUSTOMER_APP });
  expectStatus(made, 200);
  return { form: text(made.body, 'form'), order: text(made.body, 'order') };
}

/** Pays with a card typed in a new form. */
async function typed(night: Night, order: Ordered, options: { form?: string; key?: string } = {}): Promise<Call> {
  const form = options.form ?? (await newForm(night)).form;
  return post(night, order, 'card-form-payment', { form, operationId: OPERATION, browser: BROWSER }, options.key);
}

const kept = (night: Night, order: Ordered, key?: string) =>
  post(night, order, 'saved-card-payment', { browser: BROWSER }, key);

async function read(night: Night, order: Ordered): Promise<unknown> {
  const result = await call(`/events/${night.eventId}/orders/${order.orderId}`, {
    headers: customerHeaders(order.token),
  });
  expectStatus(result, 200);
  return result.body;
}

/** The order's payments, as its customer sees them. */
async function payments(night: Night, order: Ordered): Promise<Record<string, unknown>[]> {
  const list = field(await read(night, order), 'payments');
  if (!Array.isArray(list)) throw new Error('No payments');
  return list as Record<string, unknown>[]; // An array, checked just now; each test reads the fields it names.
}

/** An order whose typed card is at its bank's check. */
async function atTheBank(night: Night, redsys: FakeRedsys, order: Ordered) {
  redsys.formAnswers.push(CHECK);
  const asked = await typed(night, order);
  expect(field(asked.body, 'outcome')).toBe('confirm');
  return redirectOf(asked.body, 'redirect');
}

/** The bank's answer, as the customer's browser posts it: where it sends them. */
async function bankAnswers(ref: string): Promise<string> {
  const result = await call(`/redsys/check/${ref}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://acs.example.org' },
    body: new URLSearchParams({ cres: 'eyJ0cmFuc1N0YXR1cyI6IlkifQ' }).toString(),
    redirect: 'manual',
  });
  expectStatus(result, 303);
  return result.headers.get('location') ?? '';
}

const cash = (night: Night, order: Ordered, amountCents = 300) =>
  takePayment(night.owner, night.eventId, order.orderId, { method: 'cash', amountCents });

/** A customer who kept a card, by paying another order with it on Redsys's page. */
async function customerWithCard(night: Night): Promise<string> {
  const result = await customerOrder(night.eventId, {
    lines: [line(night.cervesa, 1)],
    handover: PICKUP,
    paymentChoice: 'payNow',
    paymentProvider: 'redsys',
    expectedTotalCents: 300,
    saveCard: true,
  });
  expectStatus(result, 201);
  await redsysPaid((await redirectOf(result.body, 'redirect')).order, 300, { payMethod: '3', extra: KEPT });
  return text(result.body, 'customer', 'token');
}

function moveClock(ms: number): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
}

/** Moves the clock and runs the room's alarm. */
async function later(night: Night, ms: number): Promise<void> {
  moveClock(ms);
  await runAlarm(night.eventId);
}

describe('1 · Never charged for what the order no longer owes', () => {
  it('a member takes cash while the customer is at their bank: approving it charges nothing', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    expectStatus(await cash(night, order), 201);
    expect(await bankAnswers(page.ref)).toContain(`/comanda/${order.orderId}?payment=ko`);
    expect(redsys.checks).toEqual([]);
    expect(field(await read(night, order), 'money')).toMatchObject({ paidCents: 300, balanceCents: 0 });
  });

  it('and our page no longer sends them to their bank', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    await cash(night, order);
    const shown = await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' });
    expect(shown.headers.get('location')).toContain(`/redsys/return/${page.ref}/back`);
  });

  it('a page of Redsys’s left open isn’t posted once a member took cash', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await redirectOf((await post(night, order, 'payment-redirect')).body);
    await cash(night, order);
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 302);
    expect(redsys.forms).toEqual([]);
  });

  it('cash between recording the payment and charging it: Redsys isn’t asked, and nothing stays waiting', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const { form } = await newForm(night);
    // The payment is recorded once its try has its page's address; the charge asks about our key again after it.
    const { pageUrl } = redsys;
    redsys.pageUrl = (ref) => {
      forgetRedsysProbes();
      redsys.whileProbing = () => cash(night, order);
      return pageUrl(ref);
    };
    expectProblem(await typed(night, order, { form }), 409, 'amountChanged');
    expect(redsys.formPayments).toEqual([]);
    expect((await payments(night, order)).map((payment) => payment['status'])).toEqual(
      expect.arrayContaining(['failed', 'succeeded']),
    );
  });

  it('if the room can’t say, nothing is charged', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const page = await atTheBank(night, redsys, await ordered(night));
    // An event whose room was never opened: it answers nothing.
    const row = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(night.eventId).first();
    const event: Record<string, unknown> = { ...row, id: `${night.eventId.slice(0, -4)}zzzz`, slug: 'enlloc' };
    const names = Object.keys(event);
    await env.DB.prepare(`INSERT INTO events (${names.join()}) VALUES (${names.map(() => '?').join()})`)
      .bind(...Object.values(event))
      .run();
    await env.DB.prepare('UPDATE redsys_refs SET event_id = ? WHERE ref = ?').bind(event['id'], page.ref).run();
    expect(await bankAnswers(page.ref)).toContain('payment=ko');
    expect(redsys.checks).toEqual([]);
  });
});

describe('2 · While a charge is unresolved, nothing else is', () => {
  it('refuses every other way of paying the order by phone, and says so on the order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'atHandover', await customerWithCard(night));
    redsys.formAnswers.push('unclear');
    const { form, order: number } = await newForm(night);
    expect((await typed(night, order, { form })).body).toMatchObject({ outcome: 'pending' });
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending', confirming: true });

    for (const asked of [
      await post(night, order, 'payment-redirect'),
      await post(night, order, 'online-payment'),
      await post(night, order, 'bizum-request', { phone: '700000000' }),
      await kept(night, order),
      await typed(night, order),
    ]) {
      expectProblem(asked, 409, 'conflict');
    }
    expect([redsys.formPayments, redsys.cardPayments, redsys.bizumRequests].map((sent) => sent.length)).toEqual([
      1, 0, 0,
    ]);

    // Redsys says it was refused: the order can be paid again, at once.
    await redsysRefused(number, 300);
    expect((await payments(night, order)).at(-1)).not.toHaveProperty('confirming');
    expect((await typed(night, order)).body).toMatchObject({ outcome: 'paid' });
  });

  it('is a new version of the order each time it comes or goes: a phone keeps the copy it has of one it knows', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const seen: { version: number; confirming: boolean }[] = [];
    const look = async () => {
      const now = await read(night, order);
      const last = (await payments(night, order)).at(-1);
      seen.push({ version: version(now), confirming: last?.['confirming'] === true });
    };
    await look();
    redsys.whileCharging = look;
    redsys.whileChecking = look;
    const page = await atTheBank(night, redsys, order);
    await look();
    redsys.checkAnswers.push('unclear');
    redsys.queryOff = true;
    await bankAnswers(page.ref);
    await later(night, 5 * MINUTE);
    await look();
    expect(seen.map((one) => one.confirming)).toEqual([false, true, false, true, false]);
    const versions = seen.map((one) => one.version);
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => a - b));
  });

  it('so do the pay QR’s ways, and its page knows', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const link = await call(`/events/${night.eventId}/orders/${order.orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    const token = text(link.body, 'payToken');
    redsys.formAnswers.push('unclear');
    await typed(night, order);
    const qr = (path: string, json?: object) =>
      call(`/events/${night.eventId}/pay/${token}${path}`, {
        method: json === undefined && path === '' ? 'GET' : 'POST',
        headers: { ...CUSTOMER_APP, ...(path === '' ? {} : { 'idempotency-key': idempotencyKey() }) },
        ...(json === undefined ? {} : { json }),
      });
    expect((await qr('')).body).toMatchObject({ confirming: true });
    const { form } = await newForm(night);
    for (const asked of [
      await qr('/online-payment'),
      await qr('/payment-redirect'),
      await qr('/bizum-request', { phone: '700000000' }),
      await qr('/card-form-payment', { form, operationId: OPERATION, browser: BROWSER }),
    ]) {
      expectProblem(asked, 409, 'conflict');
    }
  });

  it('a charge that fails before Redsys is asked lets go at once', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const { pageUrl } = redsys;
    // Redsys stops taking our key once the payment is recorded.
    redsys.pageUrl = (ref) => {
      rejectKey(redsys);
      return pageUrl(ref);
    };
    expectStatus(await typed(night, order), 409);
    expect(redsys.formPayments).toEqual([]);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'failed' });
    redsys.pageUrl = pageUrl;
    redsys.probeAnswer = 'ok';
    forgetRedsysProbes();
    expect((await typed(night, order)).body).toMatchObject({ outcome: 'paid' });
  });
});

describe('3 · The bank’s answer posted twice', () => {
  it('while the first is being charged: confirming, never refused, and charged once', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    let meanwhile: string[] = [];
    redsys.whileChecking = async () => {
      const reopened = await call(`/redsys/return/${page.ref}/back`, { redirect: 'manual' });
      meanwhile = [await bankAnswers(page.ref), reopened.headers.get('location') ?? ''];
      expect((await payments(night, order)).at(-1)).toMatchObject({ confirming: true });
      expectProblem(await post(night, order, 'payment-redirect'), 409, 'conflict');
    };
    expect(await bankAnswers(page.ref)).toContain('payment=ok');
    expect(meanwhile).toEqual([expect.stringContaining('payment=ok'), expect.stringContaining('payment=ok')]);
    expect(redsys.checks).toHaveLength(1);
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });
});

describe('4 · Too many refused cards', () => {
  it('five in an hour for a customer, whatever the order: cancelling and ordering again doesn’t start over', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const first = await ordered(night, 'payNow');
    const refused = async (order: Ordered) => {
      redsys.formAnswers.push({ kind: 'refused', code: '0190' });
      expect((await typed(night, order)).body).toEqual({ outcome: 'refused' });
    };
    for (let tried = 1; tried <= 4; tried += 1) await refused(first);
    const cancelled = await call(`/events/${night.eventId}/orders/${first.orderId}/cancel`, {
      method: 'POST',
      headers: { ...customerHeaders(first.token), 'if-match': `"${String(version(await read(night, first)))}"` },
    });
    expectStatus(cancelled, 200);
    const next = await ordered(night, 'atHandover', first.token);
    await refused(next);
    expectProblem(await typed(night, next), 503, 'featureDisabled');
    expect(redsys.formPayments).toHaveLength(5);
    // Redsys's page still takes one, and somebody else's card is typed as ever.
    expectStatus(await post(night, next, 'payment-redirect'), 200);
    expect((await typed(night, await ordered(night))).body).toMatchObject({ outcome: 'paid' });
    // An hour later they may type one again.
    moveClock(60 * MINUTE);
    expect((await typed(night, next)).body).toMatchObject({ outcome: 'paid' });
  });

  it('forty in ten minutes at the event: nobody types one for the next ten', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    // Somebody has the form open already.
    const next = await ordered(night);
    const { form } = await newForm(night);
    for (let tried = 1; tried <= 40; tried += 1) {
      redsys.formAnswers.push({ kind: 'refused', code: '0190' });
      expect((await typed(night, await ordered(night))).body).toEqual({ outcome: 'refused' });
    }
    expectProblem(await typed(night, next, { form }), 503, 'featureDisabled');
    moveClock(10 * MINUTE);
    expect((await typed(night, next)).body).toMatchObject({ outcome: 'paid' });
  }, 60_000);
});

describe('5 · A charge nobody hears of again', () => {
  it('fails once Redsys’s query says it never got it, and another card pays', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    redsys.formAnswers.push('unclear');
    await typed(night, order);
    // Redsys could still be working on it.
    await later(night, 46 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending', confirming: true });
    await later(night, 35 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'failed' });
    expect((await typed(night, order)).body).toMatchObject({ outcome: 'paid' });
    // Nobody's card was refused: it doesn't count against them.
    expect(redsys.formPayments).toHaveLength(2);
  });

  it('is paid as soon as the query says so', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    redsys.formAnswers.push('unclear');
    const { form, order: number } = await newForm(night);
    await typed(night, order, { form });
    redsys.statuses.set(number, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await later(night, 21 * SECOND);
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('with the query down, lets go after five minutes, and a late word still pays it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    redsys.formAnswers.push('unclear');
    const { form, order: number } = await newForm(night);
    await typed(night, order, { form });
    redsys.queryOff = true;
    await later(night, 4 * MINUTE);
    expectProblem(await typed(night, order), 409, 'conflict');
    await later(night, 61 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending' });
    expect((await payments(night, order)).at(-1)).not.toHaveProperty('confirming');
    await redsysPaid(number, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });
});

// The second review (23 Dec 2026) -----------------------------------------------------------------------------------

/** An order whose card is being charged, and whose answer was lost. */
async function lostCharge(night: Night, redsys: FakeRedsys, order: Ordered): Promise<string> {
  redsys.formAnswers.push('unclear');
  const { form, order: number } = await newForm(night);
  expect((await typed(night, order, { form })).body).toMatchObject({ outcome: 'pending' });
  return number;
}

const cancelOrder = async (night: Night, order: Ordered) =>
  call(`/events/${night.eventId}/orders/${order.orderId}/cancel`, {
    method: 'POST',
    headers: { ...customerHeaders(order.token), 'if-match': `"${String(version(await read(night, order)))}"` },
  });

describe('10 · An order that changes while its card is being charged', () => {
  it('switched to pay at handover: still waits for the charge, and nothing else is paid by phone', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'payNow');
    const number = await lostCharge(night, redsys, order);
    expectStatus(await post(night, order, 'pay-at-handover', {}), 200);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending', confirming: true });
    expectProblem(await post(night, order, 'payment-redirect'), 409, 'conflict');
    await redsysPaid(number, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ status: 'placed', paymentState: 'paid' });
  });

  it('cancelled: nobody waits for it, and money taken is found and given back, though nobody said for five minutes', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'payNow');
    const number = await lostCharge(night, redsys, order);
    expectStatus(await cancelOrder(night, order), 200);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'cancelled' });
    redsys.queryOff = true;
    for (const wait of [30 * SECOND, 90 * SECOND, 3 * MINUTE]) await later(night, wait);
    // Redsys answers again, and it had been charged.
    redsys.queryOff = false;
    redsys.statuses.set(number, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await later(night, 10 * MINUTE);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'succeeded' });
    expect(redsys.refunds).toEqual([expect.objectContaining({ order: number, amountCents: 300 })]);
  });

  it('closing the event doesn’t lose it either', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'payNow');
    const number = await lostCharge(night, redsys, order);
    redsys.queryOff = true;
    await later(night, 4 * MINUTE);
    const closed = await call(`/events/${night.eventId}/close`, { method: 'POST', headers: night.owner.auth });
    expectStatus(closed, 200);
    redsys.queryOff = false;
    redsys.statuses.set(number, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await later(night, 11 * MINUTE);
    expect(redsys.refunds).toEqual([expect.objectContaining({ order: number, amountCents: 300 })]);
  });

  it('a member can’t cancel the payment: only Redsys’s word settles it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    await lostCharge(night, redsys, order);
    const paymentId = text((await payments(night, order)).at(-1), 'id');
    const cancel = await call(`/events/${night.eventId}/orders/${order.orderId}/payments/${paymentId}/cancel`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    expectProblem(cancel, 409, 'conflict');
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending', confirming: true });
  });
});

describe('11 · The 15 minutes of an order whose card is being charged', () => {
  it('doesn’t expire until that’s settled, and then it’s paid', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'payNow');
    await later(night, 14 * MINUTE + 30 * SECOND);
    const number = await lostCharge(night, redsys, order);
    await later(night, 40 * SECOND);
    expect(await read(night, order)).toMatchObject({ status: 'awaitingPayment' });
    await redsysPaid(number, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ status: 'placed', paymentState: 'paid' });
    expect(redsys.refunds).toEqual([]);
  });

  it('and if it’s never settled, it expires all the same: no lock is left with nobody to end it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'payNow');
    await later(night, 14 * MINUTE + 30 * SECOND);
    await lostCharge(night, redsys, order);
    redsys.queryOff = true;
    await later(night, 4 * MINUTE);
    expect(await read(night, order)).toMatchObject({ status: 'awaitingPayment' });
    await later(night, 61 * SECOND);
    expect(await read(night, order)).toMatchObject({ status: 'expired' });
    expect((await payments(night, order)).at(-1)).not.toHaveProperty('confirming');
  });
});

describe('12 · After a charge fails, it’s still asked about', () => {
  it('two and five minutes on, as any payment: money found late counts', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const number = await lostCharge(night, redsys, order);
    await later(night, 81 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'failed' });
    // Its first word is «nothing» once more, a moment later; then it turns up.
    await later(night, 10 * SECOND);
    redsys.statuses.set(number, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await later(night, 30 * SECOND);
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });
});

describe('13 · The lock and the clock', () => {
  it('ends by itself a minute after the alarm should have ended it, and the payment is still found', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const number = await lostCharge(night, redsys, order);
    // The alarm never runs: it's busy with other payments.
    moveClock(6 * MINUTE - 10 * SECOND);
    expectProblem(await typed(night, order), 409, 'conflict');
    moveClock(20 * SECOND);
    expect((await payments(night, order)).at(-1)).not.toHaveProperty('confirming');
    expect((await typed(night, order)).body).toMatchObject({ outcome: 'paid' });
    // The first one had been taken after all: it goes back.
    redsys.statuses.set(number, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await runAlarm(night.eventId);
    expect(redsys.refunds).toEqual([expect.objectContaining({ amountCents: 300 })]);
    expect(field(await read(night, order), 'money', 'balanceCents')).toBe(0);
  });

  it('counts from when Redsys is asked, not from when the payment was recorded', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const { pageUrl } = redsys;
    // Seventy seconds go by between recording it and asking Redsys.
    redsys.pageUrl = (ref) => {
      forgetRedsysProbes();
      redsys.whileProbing = () => {
        delete redsys.whileProbing;
        moveClock(70 * SECOND);
        return Promise.resolve();
      };
      return pageUrl(ref);
    };
    let meanwhile: unknown;
    redsys.whileCharging = async () => {
      await later(night, 15 * SECOND);
      meanwhile = (await payments(night, order)).at(-1);
    };
    expect((await typed(night, order)).body).toMatchObject({ outcome: 'paid' });
    expect(meanwhile).toMatchObject({ status: 'pending', confirming: true });
  });

  it('paid, though the query doesn’t say how much', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const number = await lostCharge(night, redsys, order);
    redsys.statuses.set(number, { state: 'succeeded', refundedCents: [] });
    await later(night, 81 * SECOND);
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });
});

describe('14 · While the event’s typed cards are paused', () => {
  it('no form is handed out nor offered, and the log says when it starts', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const starts = () => warned.mock.calls.filter(([what]) => String(what).startsWith('Too many typed cards')).length;
    const offered = async () => {
      const event = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
      return field(event.body, 'redsys', 'cardForm');
    };
    // Somebody is at their bank already.
    const page = await atTheBank(night, redsys, await ordered(night));
    for (let tried = 1; tried <= 40; tried += 1) {
      expect([await offered(), starts()]).toEqual([true, 0]);
      redsys.formAnswers.push({ kind: 'refused', code: '0190' });
      expect((await typed(night, await ordered(night))).body).toEqual({ outcome: 'refused' });
    }
    expect([await offered(), starts()]).toEqual([false, 1]);
    // Refused there, it's one more, and no other start.
    redsys.checkAnswers.push({ kind: 'refused', code: '0190' });
    expect(await bankAnswers(page.ref)).toContain('payment=ko');
    expect(starts()).toBe(1);
    const asked = await call(`/events/${night.eventId}/card-form`, { method: 'POST', headers: CUSTOMER_APP });
    expectProblem(asked, 503, 'featureDisabled');
    moveClock(10 * MINUTE);
    expect(await offered()).toBe(true);
    expect((await typed(night, await ordered(night))).body).toMatchObject({ outcome: 'paid' });
    warned.mockRestore();
  }, 60_000);
});

describe('15 · Asking again for a payment that was let go', () => {
  it('says to start again, never that the amount changed', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const token = await customerWithCard(night);
    const { pageUrl } = redsys;
    for (const ask of [
      (order: Ordered, form: string, key: string) => typed(night, order, { form, key }),
      (order: Ordered, _form: string, key: string) => kept(night, order, key),
    ]) {
      const order = await ordered(night, 'atHandover', token);
      const { form } = await newForm(night);
      const key = idempotencyKey();
      redsys.pageUrl = (ref) => {
        rejectKey(redsys);
        return pageUrl(ref);
      };
      expectStatus(await ask(order, form, key), 409);
      redsys.pageUrl = pageUrl;
      redsys.probeAnswer = 'ok';
      forgetRedsysProbes();
      expectProblem(await ask(order, form, key), 400, 'validation');
      expect((await kept(night, order)).body).toMatchObject({ outcome: 'paid' });
    }
  });

  it('refused by the bank before the phone heard: refused, as it was', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const number = await lostCharge(night, redsys, order);
    await redsysRefused(number, 300);
    // The charge asked for once more, as after a crash that kept no answer to replay.
    const again = await callRoom(
      env,
      eventIdOf(night.eventId),
      'payments.chargeCardForm',
      {
        orderId: OrderId.parse(order.orderId),
        paymentId: PaymentId.parse((await payments(night, order)).at(-1)?.['id']),
        operationId: OPERATION,
        browser: { ...BROWSER, acceptHeader: '*/*', userAgent: 'x' },
      },
      {
        caller: {
          kind: 'customer',
          tokenHash: await hashToken(config(env).sessionPepper, order.token),
          ip: '198.51.100.7',
        },
        idempotencyKey: idempotencyKey(),
      },
    );
    expect(again.value).toEqual({ outcome: 'refused' });
    expect(redsys.formPayments).toHaveLength(1);
  });
});

describe('6 · What the order owes changed', () => {
  it('has its own code, on every way of paying', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const token = await customerWithCard(night);
    for (const ask of [
      (order: Ordered) => post(night, order, 'payment-redirect'),
      (order: Ordered, form: string) => typed(night, order, { form }),
      (order: Ordered) => kept(night, order),
    ]) {
      const order = await ordered(night, 'atHandover', token);
      const { form } = await newForm(night);
      // Half of it is paid in cash after the amount was read, and before the payment is recorded.
      forgetRedsysProbes();
      redsys.whileProbing = async () => {
        delete redsys.whileProbing;
        expectStatus(await cash(night, order, 150), 201);
      };
      expectProblem(await ask(order, form), 409, 'amountChanged');
    }
    expect([redsys.formPayments, redsys.cardPayments]).toEqual([[], []]);
  });
});

describe('8 · Checks nobody finished', () => {
  it('the alarm ends them, and D1 forgets what they kept', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    // Another card replaced this one: its check is over too.
    const replaced = await ordered(night);
    const old = await atTheBank(night, redsys, replaced);
    await typed(night, replaced);
    expect((await refRow(old.ref))?.['card_check']).not.toBeNull();
    await later(night, 15 * MINUTE + SECOND);
    expect((await refRow(page.ref))?.['card_check']).toBeNull();
    expect((await refRow(old.ref))?.['card_check']).toBeNull();
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'failed' });
  });

  it('an answer after the try’s time charges nothing, even before the alarm', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const page = await atTheBank(night, redsys, await ordered(night));
    moveClock(15 * MINUTE + SECOND);
    expect(await bankAnswers(page.ref)).toContain('payment=ko');
    expect(redsys.checks).toEqual([]);
  });
});

describe('9 · A kept card', () => {
  it('is recorded before Redsys is asked', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'atHandover', await customerWithCard(night));
    let before: unknown;
    redsys.whileCharging = async () => {
      before = (await payments(night, order)).at(-1);
    };
    expect((await kept(night, order)).body).toMatchObject({ outcome: 'paid' });
    expect(before).toMatchObject({ status: 'pending', confirming: true, amountCents: 300 });
  });

  it('charged, and then something broke before it was written: never charged again, and Redsys’s word pays it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night, 'atHandover', await customerWithCard(night));
    redsys.whileCharging = () => Promise.reject(new TypeError('The room went away'));
    const key = idempotencyKey();
    expect((await kept(night, order, key)).body).toMatchObject({ outcome: 'pending' });
    expect((await kept(night, order, key)).body).toMatchObject({ outcome: 'pending' });
    expectProblem(await kept(night, order), 409, 'conflict');
    expect(redsys.cardPayments).toHaveLength(1);
    const charged = redsys.cardPayments[0]?.order ?? '';
    redsys.statuses.set(charged, { state: 'succeeded', amountCents: cents(300), refundedCents: [] });
    await later(night, 21 * SECOND);
    expect(field(await read(night, order), 'money')).toMatchObject({ paidCents: 300, balanceCents: 0 });
  });
});

describe('The poll while the bank’s check is open', () => {
  it('can’t fail the payment, whoever says it was refused, and the approval still pays it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    redsys.statuses.set(page.order, { state: 'failed', failureReason: 'Redsys: 9998', refundedCents: [] });
    await later(night, 31 * SECOND);
    await redsysRefused(page.order, 300, '9998');
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending' });
    expect(await bankAnswers(page.ref)).toContain('payment=ok');
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('nor while the approval is being charged, though a refusal of that call is the last word', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await ordered(night);
    const page = await atTheBank(night, redsys, order);
    redsys.statuses.set(page.order, { state: 'failed', failureReason: 'Redsys: 9998', refundedCents: [] });
    redsys.checkAnswers.push('unclear');
    expect(await bankAnswers(page.ref)).toContain('payment=ok');
    await later(night, 21 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'pending', confirming: true });
    // Long after the call would have ended, Redsys still says no: that's its answer.
    await later(night, 61 * SECOND);
    expect((await payments(night, order)).at(-1)).toMatchObject({ status: 'failed' });
  });
});
