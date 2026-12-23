import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { CUSTOMER_APP } from './event-fixtures.ts';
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
  TO_TABLE,
} from './order-fixtures.ts';
import {
  type FakeRedsys,
  quietRedsys,
  redirectOf,
  redsysNight,
  redsysPaid,
  redsysRefused,
  refRow,
} from './redsys-fixtures.ts';

/**
 * A card typed on our own page (Redsys's inSite, ADR 0021), end to end against a fake Redsys: the form, the payment
 * recorded before it's charged, the customer's bank's check on our own routes, and every way it can go wrong without
 * charging twice or losing a charge.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  quietRedsys();
});

const OPERATION = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const CHECK = {
  kind: 'check',
  check: { acsUrl: 'https://acs.example.org/check', creq: 'eyJhIjoiYiJ9', protocolVersion: '2.2.0' },
} as const;
const BROWSER = { language: 'ca-ES', colorDepth: 24, screenWidth: 390, screenHeight: 844, timeZoneOffset: -60 };
const KEPT = {
  ds_order: '0412ABCDEFGH',
  ds_merchantcode: '999008881',
  ds_terminal: '1',
  ds_transactiontype: '0',
  ds_response: '0000',
  ds_merchant_identifier: 'b262b3ad394f57e327d507d01b336b77d5135611',
  ds_expirydate: '4912',
  ds_card_brand: '1',
  ds_card_number: '454881******0004',
};

async function cardForm(eventId: string): Promise<{ form: string; order: string }> {
  const made = await call(`/events/${eventId}/card-form`, { method: 'POST', headers: CUSTOMER_APP });
  expectStatus(made, 200);
  return { form: text(made.body, 'form'), order: text(made.body, 'order') };
}

async function placed(night: Night, token?: string): Promise<{ orderId: string; token: string }> {
  const result = await customerOrder(
    night.eventId,
    {
      lines: [line(night.cervesa, 1)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 300,
    },
    token,
  );
  expectStatus(result, 201);
  return { orderId: text(result.body, 'order', 'id'), token: token ?? text(result.body, 'customer', 'token') };
}

interface PayOptions {
  readonly form: string;
  readonly key?: string;
  readonly saveCard?: boolean;
}

function pay(night: Night, order: { orderId: string; token: string }, options: PayOptions): Promise<Call> {
  return call(`/events/${night.eventId}/orders/${order.orderId}/card-form-payment`, {
    method: 'POST',
    headers: {
      ...customerHeaders(order.token),
      'idempotency-key': options.key ?? idempotencyKey(),
      'user-agent': 'Mozilla/5.0 (iPhone)',
    },
    json: {
      form: options.form,
      operationId: OPERATION,
      browser: BROWSER,
      ...(options.saveCard === undefined ? {} : { saveCard: options.saveCard }),
    },
  });
}

async function read(night: Night, order: { orderId: string; token: string }): Promise<unknown> {
  const result = await call(`/events/${night.eventId}/orders/${order.orderId}`, {
    headers: customerHeaders(order.token),
  });
  expectStatus(result, 200);
  return result.body;
}

/** The bank's answer, as a customer's browser posts it from the bank's site. */
function answerCheck(ref: string, cres = 'eyJ0cmFuc1N0YXR1cyI6IlkifQ'): Promise<Call> {
  return call(`/redsys/check/${ref}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://acs.example.org' },
    body: new URLSearchParams({ cres }).toString(),
    redirect: 'manual',
  });
}

/** An order whose card is waiting for the bank's check. */
async function checking(night: Night, redsys: FakeRedsys, options: { readonly saveCard?: boolean } = {}) {
  const order = await placed(night);
  redsys.formAnswers.push(CHECK);
  const { form } = await cardForm(night.eventId);
  const asked = await pay(night, order, { form, ...options });
  expectStatus(asked, 200);
  expect(field(asked.body, 'outcome')).toBe('confirm');
  return { ...order, page: await redirectOf(asked.body, 'redirect') };
}

describe('The card form: showing it', () => {
  it('is offered where it’s on, and a var switches it off', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const shown = await call(`/events/${night.eventId}`, { headers: CUSTOMER_APP });
    expect(field(shown.body, 'redsys', 'cardForm')).toBe(true);
    const off: Record<string, string> = { REDSYS_CARD_FORM: 'off' };
    expect(config({ ...env, ...off }).redsys?.cardForm).toBe(false);
  });

  it('gives Redsys’s frame a new order number each time, and stores nothing', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const first = await call(`/events/${night.eventId}/card-form`, { method: 'POST', headers: CUSTOMER_APP });
    expect(first.body).toMatchObject({
      frameUrl: 'https://sis-t.redsys.es:25443/sis/getInputNC',
      merchantCode: '999008881',
      terminal: '1',
    });
    const second = await cardForm(night.eventId);
    expect(text(first.body, 'order')).toMatch(/^\d{4}[0-9A-Z]{8}$/u);
    expect(second.order).not.toBe(text(first.body, 'order'));
    const row = await env.DB.prepare('SELECT ref FROM redsys_refs WHERE redsys_order = ?').bind(second.order).first();
    expect(row).toBeNull();
  });
});

describe('The card form: paying', () => {
  it('pays with the card typed, on the number the form was opened with', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    const { form, order: number } = await cardForm(night.eventId);
    const paid = await pay(night, order, { form });
    expectStatus(paid, 200);
    expect(paid.body).toMatchObject({ outcome: 'paid', amountCents: 300, currency: 'eur' });
    expect(redsys.formPayments).toHaveLength(1);
    expect(redsys.formPayments[0]).toMatchObject({
      order: number,
      amountCents: 300,
      operationId: OPERATION,
      saveCard: false,
      merchantData: text(paid.body, 'paymentId'),
      merchantUrl: `${ORIGIN}/v1/redsys/notifications`,
      browser: { userAgent: 'Mozilla/5.0 (iPhone)', javaEnabled: false },
    });
    expect(await read(night, order)).toMatchObject({
      status: 'placed',
      paymentState: 'paid',
      payments: [{ status: 'cancelled' }, { status: 'succeeded', provider: 'redsys', redsysOrder: number }],
    });
    // Redsys's notification of the same payment changes nothing more.
    await redsysPaid(number, 300, { payMethod: '3', authCode: '702110' });
    expect(field(await read(night, order), 'money', 'paidCents')).toBe(300);
  });

  it('charges once for a repeated request, and never again with a form already used', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    const { form } = await cardForm(night.eventId);
    const key = idempotencyKey();
    const first = await pay(night, order, { form, key });
    expect((await pay(night, order, { form, key })).body).toEqual(first.body);
    const next = await placed(night, order.token);
    expectProblem(await pay(night, next, { form }), 400, 'validation');
    expect(redsys.formPayments).toHaveLength(1);
  });

  it('refuses a form of another event, or one we never made', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { night: other } = await redsysNight();
    const order = await placed(night);
    const { form } = await cardForm(other.eventId);
    expectProblem(await pay(night, order, { form }), 400, 'validation');
    expectProblem(await pay(night, order, { form: '0412ABCDEFGH' }), 400, 'validation');
    expect(redsys.formPayments).toEqual([]);
  });

  it('never pays another customer’s order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const theirs = await placed(night);
    const mine = await placed(night);
    const { form } = await cardForm(night.eventId);
    expectProblem(await pay(night, { orderId: theirs.orderId, token: mine.token }, { form }), 404, 'notFound');
    expect(redsys.formPayments).toEqual([]);
  });

  it('refused by the bank: the payment failed, and another form pays the same order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    redsys.formAnswers.push({ kind: 'refused', code: '0190' });
    expect((await pay(night, order, { form: (await cardForm(night.eventId)).form })).body).toEqual({
      outcome: 'refused',
    });
    expect(await read(night, order)).toMatchObject({ status: 'awaitingPayment' });
    const again = await pay(night, order, { form: (await cardForm(night.eventId)).form });
    expect(field(again.body, 'outcome')).toBe('paid');
  });

  it('a lost answer waits for Redsys’s word, and nothing else charges meanwhile', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    redsys.formAnswers.push('unclear');
    const { form, order: number } = await cardForm(night.eventId);
    const key = idempotencyKey();
    expect((await pay(night, order, { form, key })).body).toMatchObject({ outcome: 'pending', amountCents: 300 });
    // The same request again, and another card: neither reaches Redsys.
    expect((await pay(night, order, { form, key })).body).toMatchObject({ outcome: 'pending' });
    expectProblem(await pay(night, order, { form: (await cardForm(night.eventId)).form }), 409, 'conflict');
    expect(redsys.formPayments).toHaveLength(1);
    await redsysPaid(number, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('goes to Redsys’s page with a card that can’t be paid this way', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    redsys.formAnswers.push({ kind: 'bankPage', why: 'no 3-D Secure 2 data' });
    const { form, order: number } = await cardForm(night.eventId);
    const asked = await pay(night, order, { form });
    expect(field(asked.body, 'outcome')).toBe('confirm');
    const page = await redirectOf(asked.body, 'redirect');
    expect(page.order).not.toBe(number);
    const shown = await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' });
    expectStatus(shown, 200);
    expect(redsys.forms.at(-1)?.order).toBe(page.order);
    await redsysPaid(page.order, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('goes there too when Redsys notified its refusal before answering us', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    const { form, order: number } = await cardForm(night.eventId);
    redsys.whileCharging = () => redsysRefused(number, 300, '0195');
    redsys.formAnswers.push({ kind: 'bankPage', why: '0195' });
    const asked = await pay(night, order, { form });
    expect(field(asked.body, 'outcome')).toBe('confirm');
    await redsysPaid((await redirectOf(asked.body, 'redirect')).order, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('paid by the notification before the phone asked again: never says it was refused', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    const { form, order: number } = await cardForm(night.eventId);
    const key = idempotencyKey();
    redsys.whileCharging = async () => {
      await redsysPaid(number, 300, { payMethod: '3' });
      throw new Error('The answer never came');
    };
    expectStatus(await pay(night, order, { form, key }), 500);
    delete redsys.whileCharging;
    expect((await pay(night, order, { form, key })).body).toMatchObject({ outcome: 'pending' });
    expect(redsys.formPayments).toHaveLength(1);
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('after five refused cards, only Redsys’s page takes one', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    for (let tried = 0; tried < 5; tried += 1) {
      redsys.formAnswers.push({ kind: 'refused', code: '0190' });
      expectStatus(await pay(night, order, { form: (await cardForm(night.eventId)).form }), 200);
    }
    const sixth = await pay(night, order, { form: (await cardForm(night.eventId)).form });
    expectProblem(sixth, 503, 'featureDisabled');
    expect(redsys.formPayments).toHaveLength(5);
  });
});

describe('The card form: the bank’s check', () => {
  it('goes to the bank from our page, once, and the bank’s answer pays the order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, ...order } = await checking(night, redsys);
    expect(redsys.formPayments[0]?.notificationUrl).toBe(`${ORIGIN}/v1/redsys/check/${page.ref}`);
    const sealed = String((await refRow(page.ref))?.['card_check']);
    expect(sealed).toMatch(/^v1\./u);
    expect(sealed).not.toContain(OPERATION);
    const shown = await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' });
    expectStatus(shown, 200);
    expect(String(shown.body)).toContain('action="https://acs.example.org/check"');
    expect(String(shown.body)).toContain('name="creq" value="eyJhIjoiYiJ9"');
    // Redsys's own form is never posted for it, and the bank's only once.
    expect(redsys.forms).toEqual([]);
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 302);
    const back = await answerCheck(page.ref);
    expectStatus(back, 303);
    expect(back.headers.get('location')).toContain('payment=ok');
    expect(redsys.checks).toEqual([
      expect.objectContaining({
        order: page.order,
        amountCents: 300,
        operationId: OPERATION,
        protocolVersion: '2.2.0',
        cres: 'eyJ0cmFuc1N0YXR1cyI6IlkifQ',
      }),
    ]);
    expect(await read(night, order)).toMatchObject({ status: 'placed', paymentState: 'paid' });
    expect((await refRow(page.ref))?.['card_check']).toBeNull();
  });

  it('ends it once, however often the bank’s answer is posted', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page } = await checking(night, redsys);
    await Promise.all([answerCheck(page.ref), answerCheck(page.ref)]);
    const again = await answerCheck(page.ref);
    expect(again.headers.get('location')).toBe(`${ORIGIN}/v1/redsys/return/${page.ref}/back`);
    expect(redsys.checks).toHaveLength(1);
  });

  it('failed at the bank: refused, and another card pays the order', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, ...order } = await checking(night, redsys);
    redsys.checkAnswers.push({ kind: 'refused', code: 'SIS0593' });
    expect((await answerCheck(page.ref)).headers.get('location')).toContain('payment=ko');
    expect(await read(night, order)).toMatchObject({ status: 'awaitingPayment' });
    const again = await pay(night, order, { form: (await cardForm(night.eventId)).form });
    expect(field(again.body, 'outcome')).toBe('paid');
  });

  it('charges nothing for a payment another one replaced while the customer was at their bank', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, ...order } = await checking(night, redsys);
    // Another card, meanwhile, paid it.
    const other = await pay(night, order, { form: (await cardForm(night.eventId)).form });
    expect(field(other.body, 'outcome')).toBe('paid');
    expect((await answerCheck(page.ref)).headers.get('location')).toContain('payment=ko');
    expect(redsys.checks).toEqual([]);
    expectStatus(await call(`/redsys/pay/${page.ref}`, { redirect: 'manual' }), 302);
    expect(field(await read(night, order), 'money', 'paidCents')).toBe(300);
  });

  it('a lost answer sends them on to «Confirmant…», and Redsys’s notification pays it', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, ...order } = await checking(night, redsys);
    redsys.checkAnswers.push('unclear');
    expect((await answerCheck(page.ref)).headers.get('location')).toContain('payment=ok');
    expect(await read(night, order)).toMatchObject({ status: 'awaitingPayment' });
    await redsysPaid(page.order, 300, { payMethod: '3' });
    expect(await read(night, order)).toMatchObject({ paymentState: 'paid' });
  });

  it('a post without the bank’s answer, or for nothing of ours, charges nothing', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page } = await checking(night, redsys);
    expect((await answerCheck(page.ref, 'not base64 <script>')).headers.get('location')).toContain(`/${page.ref}/back`);
    expect((await answerCheck('RDS00000000000000000')).headers.get('location')).toBe(ORIGIN);
    expect(redsys.checks).toEqual([]);
  });
});

describe('The card form: keeping the card', () => {
  it('asks to keep it only when ticked, and keeps it after the bank’s check', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const { page, ...order } = await checking(night, redsys, { saveCard: true });
    expect(redsys.formPayments[0]?.saveCard).toBe(true);
    redsys.checkAnswers.push({ kind: 'paid', amountCents: cents(300), authCode: '1', fields: KEPT });
    await answerCheck(page.ref);
    expect(redsys.checks[0]?.saveCard).toBe(true);
    const saved = await call(`/events/${night.eventId}/customers/me/saved-card`, {
      headers: customerHeaders(order.token),
    });
    expect(saved.body).toEqual({ card: { brand: 'visa', last4: '0004', expiry: '2049-12' } });
  });

  it('keeps nothing for a payment that didn’t ask, whatever Redsys answers', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const order = await placed(night);
    redsys.formAnswers.push({ kind: 'paid', amountCents: cents(300), authCode: '1', fields: KEPT });
    await pay(night, order, { form: (await cardForm(night.eventId)).form });
    const saved = await call(`/events/${night.eventId}/customers/me/saved-card`, {
      headers: customerHeaders(order.token),
    });
    expect(saved.body).toEqual({ card: null });
  });
});

describe('The card form: a member’s pay QR', () => {
  it('pays the order, and comes back to the pay page after the bank’s check', async () => {
    fakeStripe();
    const { night, redsys } = await redsysNight();
    const made = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(made.body, 'order', 'id');
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    expectStatus(link, 201);
    const token = text(link.body, 'payToken');
    redsys.formAnswers.push(CHECK);
    const { form } = await cardForm(night.eventId);
    const asked = await call(`/events/${night.eventId}/pay/${token}/card-form-payment`, {
      method: 'POST',
      headers: { ...CUSTOMER_APP, 'idempotency-key': idempotencyKey() },
      json: { form, operationId: OPERATION, browser: BROWSER },
    });
    expectStatus(asked, 200);
    const page = await redirectOf(asked.body, 'redirect');
    const back = await answerCheck(page.ref);
    expect(back.headers.get('location')).toContain(`/pagar/${token}?payment=ok`);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ paymentState: 'paid' });
  });
});
