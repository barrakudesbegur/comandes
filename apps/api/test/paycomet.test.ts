import { createHash } from 'node:crypto';

import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import { app } from '../src/app.ts';
import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { PaycometApiError, PaycometClient } from '../src/integrations/paycomet/client.ts';
import { fakePaycometPayments } from '../src/integrations/paycomet/fake.ts';
import { merchantDescriptor, paycometWith, statusOf } from '../src/integrations/paycomet/payments.ts';
import { newRef } from '../src/integrations/paycomet/refs.ts';
import { returnLocation } from '../src/integrations/paycomet/return.ts';
import { md5Hex, notificationHash, sha512Hex } from '../src/integrations/paycomet/signature.ts';
import { CUSTOMER_APP } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, ORIGIN, text } from './helpers.ts';
import { stubFetch } from './integrations-host.ts';
import { customerHeaders, customerOrder, fakeStripe, line, PICKUP } from './order-fixtures.ts';
import {
  fakePaycomet,
  notificationBody,
  PAYCOMET_TEST,
  paycometNight,
  postNotification,
  redirectOf,
  refRow,
} from './paycomet-fixtures.ts';

/**
 * PAYCOMET's integration (ADR 0015): the config, the notification's signature, the REST client, the notification
 * and return routes, and the local fake. PAYCOMET is stubbed at the fetch level for the client, and replaced by a
 * fake for the room (test/paycomet-fixtures.ts).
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
});

async function callApp(path: string, init: RequestInit, environment: Env) {
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`${ORIGIN}/v1${path}`, init), environment, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, headers: response.headers, body: await response.text(), response };
}

const PAYCOMET_ENV = {
  PAYCOMET_API_TOKEN: 'test-paycomet-api-token',
  PAYCOMET_TERMINAL: '91234',
  PAYCOMET_ACCOUNT_CODE: 'test-account-code',
  PAYCOMET_PASSWORD: 'test-paycomet-password',
} as const;

describe('the config', () => {
  it('turns PAYCOMET on with its four secrets, and says whether it moves real money', () => {
    const on = config({ ...env, ...PAYCOMET_ENV, PAYCOMET_LIVEMODE: 'true' });
    expect(on.paycomet).toEqual({
      apiToken: 'test-paycomet-api-token',
      terminal: 91234,
      accountCode: 'test-account-code',
      password: 'test-paycomet-password',
      livemode: true,
      fake: false,
    });
    expect(config({ ...env, ...PAYCOMET_ENV, PAYCOMET_LIVEMODE: 'false' }).paycomet?.livemode).toBe(false);
  });

  it('leaves it off with a secret missing or disabled, or a terminal that isn’t a number', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(config({ ...env, ...PAYCOMET_ENV, PAYCOMET_PASSWORD: 'disabled' }).paycomet).toBeUndefined();
    expect(error).toHaveBeenCalledWith('PAYCOMET is off: PAYCOMET_PASSWORD is missing.');
    expect(config({ ...env, ...PAYCOMET_ENV, PAYCOMET_TERMINAL: 'wrangler secret put' }).paycomet).toBeUndefined();
    error.mockClear();
    expect(
      config({
        ...env,
        PAYCOMET_API_TOKEN: 'disabled',
        PAYCOMET_TERMINAL: 'disabled',
        PAYCOMET_ACCOUNT_CODE: 'disabled',
        PAYCOMET_PASSWORD: 'disabled',
      }).paycomet,
    ).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('allows the local fake only on a local Worker on localhost, never on staging or production', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = { ...env, ...PAYCOMET_ENV, PAYCOMET_API_TOKEN: 'fake' };
    expect(config({ ...fake, PAYCOMET_LIVEMODE: 'true' }).paycomet).toMatchObject({ fake: true, livemode: false });
    const staging = config({
      ...fake,
      ENVIRONMENT: 'staging',
      PUBLIC_ORIGIN: 'https://comandes-staging.barrakudesbegur.org',
    });
    expect(staging.paycomet).toBeUndefined();
    const production = config({
      ...fake,
      ENVIRONMENT: 'production',
      PUBLIC_ORIGIN: 'https://comandes.barrakudesbegur.org',
    });
    expect(production.paycomet).toBeUndefined();
    // A local config deployed by mistake, on a real origin.
    expect(config({ ...fake, PUBLIC_ORIGIN: 'https://comandes.barrakudesbegur.org' }).paycomet).toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'PAYCOMET_API_TOKEN=fake works only on a local Worker on localhost: PAYCOMET is off.',
    );
  });
});

describe('the notification’s signature', () => {
  it('has MD5 in Workers’ WebCrypto (a non-standard digest), as Node computes it', async () => {
    expect(await md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(await md5Hex('test-paycomet-password')).toBe(
      createHash('md5').update('test-paycomet-password').digest('hex'),
    );
    expect(await sha512Hex('abc')).toBe(createHash('sha512').update('abc').digest('hex'));
  });

  it('is SHA-512 of AccountCode, TpvID, TransactionType, Order, Amount, Currency, md5(password), BankDateTime and Response', async () => {
    const password = createHash('md5').update(PAYCOMET_TEST.password).digest('hex');
    const expected = createHash('sha512')
      .update(`test-account-code912341CMDABC1250EUR${password}20261227201530OK`)
      .digest('hex');
    expect(
      await notificationHash(PAYCOMET_TEST, {
        transactionType: '1',
        order: 'CMDABC',
        amount: '1250',
        currency: 'EUR',
        bankDateTime: '20261227201530',
        response: 'OK',
      }),
    ).toBe(expected);
    // A tokenization (107) signs its DateTime instead.
    expect(
      await notificationHash(PAYCOMET_TEST, { transactionType: '107', order: 'CMDABC', dateTime: '20261227201530' }),
    ).toBe(createHash('sha512').update(`test-account-code91234107CMDABC20261227201530${password}`).digest('hex'));
  });
});

describe('the PAYCOMET client', () => {
  const paycomet = { ...PAYCOMET_TEST, apiToken: 'test-token', livemode: false, fake: false };

  it('asks for the page of one attempt: operation 1, the amount in cents as text, EUR, 3-D Secure, our return', async () => {
    const captured = stubFetch('https://rest.paycomet.com/', () =>
      Response.json({ errorCode: 0, challengeUrl: 'https://api.paycomet.com/gateway/form.php?x=1' }),
    );
    const payments = paycometWith(new PaycometClient('test-token'), paycomet);
    const form = await payments.createForm({
      ref: 'CMD0123456789ABCDEFG',
      amountCents: cents(1250),
      description: 'Quina Musical · comanda',
      merchantDescriptor: 'Barrakudes Begur (prova)',
      originalIp: '203.0.113.7',
      returnUrl: 'https://comandes.example.org/v1/paycomet/return/CMD0123456789ABCDEFG',
    });
    expect(form.url).toBe('https://api.paycomet.com/gateway/form.php?x=1');
    expect(captured).toHaveLength(1);
    const [request] = captured;
    expect(request?.url).toBe('https://rest.paycomet.com/v1/form');
    expect(request?.headers.get('paycomet-api-token')).toBe('test-token');
    expect(JSON.parse(request?.body ?? '')).toEqual({
      operationType: 1,
      language: 'ca',
      terminal: 91234,
      payment: {
        terminal: 91234,
        order: 'CMD0123456789ABCDEFG',
        amount: '1250',
        currency: 'EUR',
        originalIp: '203.0.113.7',
        secure: 1,
        userInteraction: 1,
        productDescription: 'Quina Musical · comanda',
        merchantDescriptor: 'Barrakudes Begur prova',
        urlOk: 'https://comandes.example.org/v1/paycomet/return/CMD0123456789ABCDEFG?r=ok',
        urlKo: 'https://comandes.example.org/v1/paycomet/return/CMD0123456789ABCDEFG?r=ko',
      },
    });
  });

  it('turns PAYCOMET’s errorCode into an error, whatever the HTTP status', async () => {
    stubFetch('https://rest.paycomet.com/', () =>
      Response.json({ errorCode: 1004, error: { message: 'Forbidden access', detail: [] } }, { status: 200 }),
    );
    const payments = paycometWith(new PaycometClient('test-token'), paycomet);
    const failed = payments.createForm({
      ref: 'CMDX',
      amountCents: cents(100),
      description: 'x',
      merchantDescriptor: 'x',
      originalIp: '127.0.0.1',
      returnUrl: 'https://comandes.example.org/v1/paycomet/return/CMDX',
    });
    await expect(failed).rejects.toBeInstanceOf(PaycometApiError);
    await expect(failed).rejects.toMatchObject({ errorCode: 1004, retryable: false });
  });

  it('reads /info: an unknown reference is pending, an authorization in its history is paid, its refunds counted', async () => {
    let answer: unknown = { errorCode: 153, error: { message: 'Cannot find requested data' } };
    const captured = stubFetch('https://rest.paycomet.com/', () =>
      Response.json(answer, {
        status: typeof answer === 'object' && answer !== null && 'errorCode' in answer ? 422 : 200,
      }),
    );
    const payments = paycometWith(new PaycometClient('test-token'), paycomet);
    expect(await payments.info('CMDABC')).toEqual({ state: 'pending', refundedCents: [] });
    expect(captured[0]?.url).toBe('https://rest.paycomet.com/v1/payments/CMDABC/info');
    expect(JSON.parse(captured[0]?.body ?? '')).toEqual({ payment: { terminal: 91234, order: 'CMDABC' } });
    answer = {
      payment: {
        order: 'CMDABC',
        operationType: 1,
        state: 0,
        response: 'KO',
        amount: '1250',
        currency: 'EUR',
        history: [
          { operationType: 1, state: 0, response: 'KO', amount: '1250' },
          { operationType: 1, state: 1, response: 'OK', amount: '1250', currency: 'EUR', authCode: '492541' },
          { operationType: 2, state: 1, response: 'OK', amount: '250' },
        ],
      },
    };
    expect(await payments.info('CMDABC')).toEqual({
      state: 'succeeded',
      amountCents: 1250,
      currency: 'EUR',
      authCode: '492541',
      refundedCents: [250],
    });
    expect(statusOf({ state: 0, response: 'KO', errorCode: 190, errorDescription: 'Operación denegada' })).toEqual({
      state: 'failed',
      failureReason: 'PAYCOMET: Operación denegada',
      refundedCents: [],
    });
  });

  it('refunds with the amount, the authorization code and notification on', async () => {
    const captured = stubFetch('https://rest.paycomet.com/', () =>
      Response.json({ errorCode: 0, amount: '250', currency: 'EUR', order: 'CMDABC', authCode: 'R1' }),
    );
    const payments = paycometWith(new PaycometClient('test-token'), paycomet);
    await payments.refund({ ref: 'CMDABC', amountCents: cents(250), authCode: '492541' });
    expect(captured[0]?.url).toBe('https://rest.paycomet.com/v1/payments/CMDABC/refund');
    expect(JSON.parse(captured[0]?.body ?? '')).toEqual({
      payment: {
        terminal: 91234,
        amount: '250',
        currency: 'EUR',
        authCode: '492541',
        originalIp: '127.0.0.1',
        notifyDirectPayment: 1,
      },
    });
  });

  it('makes references PAYCOMET takes, and descriptors of plain characters', () => {
    const refs = new Set(Array.from({ length: 50 }, () => newRef()));
    expect(refs.size).toBe(50);
    for (const ref of refs) expect(ref).toMatch(/^CMD[0-9A-Z]{17}$/u);
    expect(merchantDescriptor('Associació Barrakudes Begur · Quina')).toBe('Associacio Barrakudes Beg');
    expect(merchantDescriptor('···')).toBe('Barrakudes');
  });
});

describe('the notification route', () => {
  it('refuses a bad hash with 400, changing nothing', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'paycomet',
      expectedTotalCents: 150,
    });
    expectStatus(placed, 201);
    const { ref } = redirectOf(placed.body, 'redirect');
    expect(paycomet.forms).toHaveLength(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = await postNotification(await notificationBody({ Order: ref, Amount: '150' }, { badHash: true }));
    expect(bad.status).toBe(400);
    expect(warn).toHaveBeenCalledWith('A PAYCOMET notification with a bad hash', expect.anything());
    const order = await call(`/events/${night.eventId}/orders/${text(placed.body, 'order', 'id')}`, {
      headers: customerHeaders(text(placed.body, 'customer', 'token')),
    });
    expect(order.body).toMatchObject({ status: 'awaitingPayment', payments: [{ status: 'pending' }] });
    // Not a notification at all.
    const junk = await postNotification('hello=world');
    expect(junk.status).toBe(400);
  });

  it('acknowledges what isn’t ours: an unknown reference, a tokenization, and logs an IP off PAYCOMET’s list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unknown = await postNotification(await notificationBody({ Order: 'CMDNOTOURS', Amount: '100' }));
    expectStatus(unknown, 200);
    expect(await unknown.response.text()).toBe('OK (ignored)');
    const tokenization = await postNotification(
      await notificationBody({ TransactionType: '107', Order: 'CMDNOTOURS', Amount: '', DateTime: '20261227201530' }),
    );
    expectStatus(tokenization, 200);
    const elsewhere = await postNotification(
      await notificationBody({ Order: 'CMDNOTOURS', Amount: '100' }),
      '198.51.100.9',
    );
    expectStatus(elsewhere, 200);
    expect(warn).toHaveBeenCalledWith('A PAYCOMET notification from an IP not on its list', { ip: '198.51.100.9' });
  });

  it('answers 503 while PAYCOMET is off', async () => {
    const off = await callApp(
      '/paycomet/notifications',
      { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'Order=x' },
      { ...env, PAYCOMET_API_TOKEN: 'disabled' },
    );
    expect(off.status).toBe(503);
  });
});

describe('the return route', () => {
  it('sends an unknown reference to the home page', async () => {
    const result = await call('/paycomet/return/CMDNOTOURS?r=ok', { redirect: 'manual' });
    expect(result.status).toBe(302);
    expect(result.headers.get('location')).toBe(ORIGIN);
  });

  it('adds payment and orderId to the return URL, keeping its own query', () => {
    expect(returnLocation('https://quina.example.org/comanda?table=5#top', 'ok', 'ord_1')).toBe(
      'https://quina.example.org/comanda?table=5&payment=ok&orderId=ord_1#top',
    );
  });
});

describe('the local fake', () => {
  it('is a 404 wherever the fake is off', async () => {
    const page = await call('/paycomet/fake/CMDNOTOURS');
    expect(page.status).toBe(404);
    const pay = await call('/paycomet/fake/CMDNOTOURS', {
      method: 'POST',
      body: new URLSearchParams({ result: 'ok' }),
    });
    expect(pay.status).toBe(404);
  });

  it('needs an https origin, as PAYCOMET’s page', async () => {
    const fake = fakePaycometPayments({ publicOrigin: 'http://localhost:8787' });
    await expect(
      fake.createForm({
        ref: 'CMDX',
        amountCents: cents(100),
        description: 'x',
        merchantDescriptor: 'x',
        originalIp: '127.0.0.1',
        returnUrl: 'http://localhost:8787/v1/paycomet/return/CMDX',
      }),
    ).rejects.toThrow(/https/u);
  });

  it('shows the amount, and «Pagar» pays through a signed notification and returns like PAYCOMET', async () => {
    fakeStripe();
    setPaycometGatewayForTests(fakePaycometPayments({ publicOrigin: 'https://localhost:8787' }));
    const night = await paycometNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'paycomet',
      expectedTotalCents: 600,
    });
    expectStatus(placed, 201);
    const url = text(placed.body, 'redirect', 'url');
    expect(url).toMatch(/^https:\/\/localhost:8787\/v1\/paycomet\/fake\/CMD[0-9A-Z]{17}$/u);
    const ref = url.slice(url.lastIndexOf('/') + 1);
    const fakeEnv = { ...env, PAYCOMET_API_TOKEN: 'fake' };
    const page = await callApp(`/paycomet/fake/${ref}`, {}, fakeEnv);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.body).toMatch(/>6,00\s€</u);
    expect(page.body).toContain('>Pagar<');
    expect(page.body).toContain('>Fallar<');
    const paid = await callApp(
      `/paycomet/fake/${ref}`,
      { method: 'POST', body: new URLSearchParams({ result: 'ok' }), headers: { origin: ORIGIN } },
      fakeEnv,
    );
    expect(paid.status).toBe(303);
    expect(paid.headers.get('location')).toBe(`${ORIGIN}/v1/paycomet/return/${ref}?r=ok`);
    const order = await call(`/events/${night.eventId}/orders/${text(placed.body, 'order', 'id')}`, {
      headers: customerHeaders(text(placed.body, 'customer', 'token')),
    });
    expect(order.body).toMatchObject({
      status: 'placed',
      paymentState: 'paid',
      payments: [{ status: 'succeeded', provider: 'paycomet', paycometOrder: ref }],
    });
    expect(await refRow(ref)).toMatchObject({ amount_cents: 600 });
  });
});

describe('the reference in D1', () => {
  it('keeps the return URL sealed, never in clear', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const placed = await call(`/events/${night.eventId}/orders`, {
      method: 'POST',
      headers: { ...CUSTOMER_APP, 'idempotency-key': idempotencyKey() },
      json: {
        lines: [line(night.aigua)],
        handover: PICKUP,
        paymentChoice: 'payNow',
        paymentProvider: 'paycomet',
        returnUrl: `${ORIGIN}/somewhere?x=1`,
        expectedTotalCents: 150,
      },
    });
    expectStatus(placed, 201);
    const { ref, paymentId } = redirectOf(placed.body, 'redirect');
    const row = await refRow(ref);
    expect(row).toMatchObject({
      event_id: night.eventId,
      order_id: text(placed.body, 'order', 'id'),
      payment_id: paymentId,
      amount_cents: 150,
    });
    expect(String(field(row, 'return_url'))).toMatch(/^v1\./u);
    expect(String(field(row, 'return_url'))).not.toContain('somewhere');
  });
});
