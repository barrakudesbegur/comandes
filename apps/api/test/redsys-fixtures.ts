import { env } from 'cloudflare:workers';
import { expect } from 'vitest';

import { REDSYS_TEST_HOSTS, type RedsysConfig } from '../src/env.ts';
import { setRedsysGatewayForTests } from '../src/features/payments/gateway.ts';
import { RedsysApiError } from '../src/integrations/redsys/client.ts';
import { type FormInput, signedForm } from '../src/integrations/redsys/form.ts';
import {
  type BizumStart,
  type BizumStartInput,
  type CardPaymentInput,
  type CardStart,
  type FormPaid,
  type FormPaymentInput,
  type FormStart,
  forgetRedsysProbes,
  type RedsysPayments,
  type RedsysProbe,
  type RedsysStatus,
  type RefundInput,
} from '../src/integrations/redsys/payments.ts';
import { encodeParameters, sign } from '../src/integrations/redsys/signature.ts';
import { call, type Call, expectStatus, field, text } from './helpers.ts';
import { type Night, openNight } from './order-fixtures.ts';

/**
 * Redsys for the tests (ADR 0017): a fake of its calls (workerd can't reach it, and the room runs in the tests'
 * isolate), its signed notifications and returns as it sends them, and an open event whose customers pay on its page.
 * The bindings (vitest.config.ts) are Redsys's public test terminal, so the signatures are Redsys's own.
 */

/** Redsys's public test terminal (vitest.config.ts › bindings; pagosonline.redsys.es › Tarjetas y entornos de prueba). */
export const REDSYS_TEST: RedsysConfig = {
  merchantCode: '999008881',
  terminal: '1',
  secretKey: 'sq7HjrUOBfKmC576ILgskD5srU870gJ7',
  sha512Key: 'sq7HjrUOBfKmC576ILgskD5srU870gJ7',
  livemode: false,
  signatureVersion: 'HMAC_SHA512_V2',
  hosts: REDSYS_TEST_HOSTS,
  bizumRequest: true,
  savedCards: true,
  lowValueExemption: true,
  cardForm: true,
  fake: false,
};

/** Where the fake hands out comandes' page: https, as `PaymentRedirect.url` must be (the tests' origin is http). */
export const PAGE_ORIGIN = 'https://comandes.test';

export interface FakeRedsys extends RedsysPayments {
  readonly forms: FormInput[];
  /** The order numbers the query was asked about. */
  readonly asked: string[];
  readonly refunds: RefundInput[];
  /** What the query answers per order number (default `pending`). */
  readonly statuses: Map<string, RedsysStatus>;
  /** What the probe answers. */
  probeAnswer: RedsysProbe;
  /** The query service is off for this merchant (`XML0041`). */
  queryOff: boolean;
  /**
   * What the next refund calls do, one each: `ok`; `unclear` (it goes through, the answer is lost); `refused`
   * (`SIS0057`); `duplicate` (`SIS0295`, nothing happens); `down` (Redsys unreachable: nothing happens).
   */
  readonly refundOutcomes: ('ok' | 'unclear' | 'refused' | 'duplicate' | 'down')[];
  /** The Bizum requests to pay it was asked to send. */
  readonly bizumRequests: BizumStartInput[];
  /**
   * What the next Bizum requests answer, one each (default `sent`): a `BizumStart`, or `unclear` (a timeout: it may
   * have gone out).
   */
  readonly bizumAnswers: (BizumStart | 'unclear')[];
  /** The payments with a kept card it was asked for. */
  readonly cardPayments: CardPaymentInput[];
  /** What the next ones answer, one each (default paid): a `CardStart`, or `unclear` (a timeout: it may be paid). */
  readonly cardAnswers: (CardStart | 'unclear')[];
  /** The payments with a card typed in our form it was asked for, and what the next answer (default paid). */
  readonly formPayments: FormPaymentInput[];
  readonly formAnswers: (FormStart | 'unclear')[];
  /** What happens while Redsys has the card (typed or kept), before its answer. */
  whileCharging?: () => Promise<unknown>;
  /** What happens while Redsys ends a payment after the bank's check. */
  whileChecking?: () => Promise<unknown>;
  /** What happens while comandes asks whether Redsys takes our key, which it asks again once `forgetRedsysProbes`. */
  whileProbing?: () => Promise<unknown>;
  /** The checks it was asked to end, and what the next answer (default paid). */
  readonly checks: Parameters<RedsysPayments['finishCheck']>[0][];
  readonly checkAnswers: (FormPaid | { kind: 'refused'; code: string } | 'unclear')[];
  /** The references it was asked to drop. */
  readonly droppedCards: string[];
}

function authorised(amountCents: FormPaid['amountCents']): FormPaid {
  return { kind: 'paid', amountCents, authCode: '702110', fields: {} };
}

/** An answer, or the timeout that loses it. */
function answered<A extends object>(answer: A | 'unclear'): Promise<A> {
  return answer === 'unclear'
    ? Promise.reject(new RedsysApiError(0, undefined, 'The operation was aborted due to timeout', true))
    : Promise.resolve(answer);
}

export function fakeRedsys(): FakeRedsys {
  forgetRedsysProbes();
  const fake: FakeRedsys = {
    forms: [],
    asked: [],
    refunds: [],
    statuses: new Map(),
    probeAnswer: 'ok',
    queryOff: false,
    refundOutcomes: [],
    bizumRequests: [],
    bizumAnswers: [],
    cardPayments: [],
    cardAnswers: [],
    droppedCards: [],
    formPayments: [],
    formAnswers: [],
    checks: [],
    checkAnswers: [],
    async formPayment(input) {
      fake.formPayments.push(input);
      await fake.whileCharging?.();
      return answered(fake.formAnswers.shift() ?? authorised(input.amountCents));
    },
    async finishCheck(input) {
      fake.checks.push(input);
      await fake.whileChecking?.();
      return answered(fake.checkAnswers.shift() ?? authorised(input.amountCents));
    },
    async cardPayment(input) {
      fake.cardPayments.push(input);
      await fake.whileCharging?.();
      return answered(fake.cardAnswers.shift() ?? { kind: 'paid', amountCents: input.amountCents, authCode: '149646' });
    },
    dropCard(_order, reference) {
      fake.droppedCards.push(reference);
      return Promise.resolve();
    },
    pageUrl: (ref) => `${PAGE_ORIGIN}/v1/redsys/pay/${ref}`,
    bizumRequest(input) {
      fake.bizumRequests.push(input);
      const answer = fake.bizumAnswers.shift() ?? { kind: 'sent' };
      if (answer === 'unclear') {
        return Promise.reject(new RedsysApiError(0, undefined, 'The operation was aborted due to timeout', true));
      }
      return Promise.resolve(answer);
    },
    form(input) {
      fake.forms.push(input);
      return signedForm(REDSYS_TEST, REDSYS_TEST.hosts.form, input);
    },
    status(order) {
      fake.asked.push(order);
      if (fake.queryOff) return Promise.reject(new RedsysApiError(200, 'XML0041', 'the query is off', false));
      return Promise.resolve(fake.statuses.get(order) ?? { state: 'pending', refundedCents: [] });
    },
    refund(input) {
      const outcome = fake.refundOutcomes.shift() ?? 'ok';
      if (outcome === 'down') return Promise.reject(new RedsysApiError(0, undefined, 'Redsys is down', true));
      if (outcome === 'duplicate') return Promise.reject(new RedsysApiError(200, 'SIS0295', 'refused', false));
      if (outcome === 'refused') return Promise.reject(new RedsysApiError(200, 'SIS0057', 'refused', false));
      const status = fake.statuses.get(input.order) ?? { state: 'succeeded', refundedCents: [] };
      fake.statuses.set(input.order, { ...status, refundedCents: [...status.refundedCents, input.amountCents] });
      if (outcome === 'unclear') {
        return Promise.reject(new RedsysApiError(0, undefined, 'The operation was aborted due to timeout', true));
      }
      fake.refunds.push(input);
      return Promise.resolve();
    },
    async probe() {
      await fake.whileProbing?.();
      return fake.probeAnswer;
    },
  };
  setRedsysGatewayForTests(fake);
  return fake;
}

/**
 * Every test file starts with Redsys set up and quiet (test/setup.ts): the default, as on an environment with Redsys's
 * secrets, without ever reaching Redsys. Tests that look at Redsys make their own fake.
 */
export function quietRedsys(): void {
  fakeRedsys();
}

/** Redsys refuses our key from now on: the probe says so, and the answer cached before is forgotten. */
export function rejectKey(redsys: FakeRedsys): void {
  redsys.probeAnswer = 'rejected';
  forgetRedsysProbes();
}

/** Redsys switched off here: events without a choice default to Stripe, as before Redsys. */
export function noRedsys(): void {
  forgetRedsysProbes();
  setRedsysGatewayForTests(undefined);
}

/** Our key in a page the fake made (`https://comandes.test/v1/redsys/pay/{ref}`). */
export function refOf(url: unknown): string {
  if (typeof url !== 'string') throw new Error(`Not a URL: ${JSON.stringify(url)}`);
  const ref = /\/v1\/redsys\/pay\/(RDS[0-9A-Z]{17})$/u.exec(url)?.[1];
  if (ref === undefined) throw new Error(`Not comandes’ Redsys page: ${url}`);
  return ref;
}

/** A Redsys redirect in an answer: our key, the payment and Redsys's order number (from D1). */
export async function redirectOf(
  body: unknown,
  ...path: string[]
): Promise<{ ref: string; paymentId: string; url: string; order: string }> {
  const redirect = path.length === 0 ? body : field(body, ...path);
  const url = text(redirect, 'url');
  expect(field(redirect, 'provider')).toBe('redsys');
  const ref = refOf(url);
  const row = await refRow(ref);
  return { ref, paymentId: text(redirect, 'paymentId'), url, order: String(row?.['redsys_order']) };
}

/** A manager sets the event's provider. */
export function useProvider(night: Pick<Night, 'owner' | 'eventId'>, provider: string): Promise<Call> {
  return call(`/events/${night.eventId}`, {
    method: 'PATCH',
    headers: night.owner.auth,
    json: { onlinePaymentProvider: provider },
  });
}

/** An open night on Redsys, by the default (no choice stored), with a fresh fake. */
export async function redsysNight(): Promise<{ night: Night; redsys: FakeRedsys }> {
  const redsys = fakeRedsys();
  const night = await openNight();
  return { night, redsys };
}

/** The Redsys try's row in D1. */
export async function refRow(ref: string): Promise<Record<string, unknown> | null> {
  return env.DB.prepare('SELECT * FROM redsys_refs WHERE ref = ?').bind(ref).first();
}

export interface ResultFields {
  readonly order: string;
  readonly amount: number;
  readonly response?: string;
  readonly type?: string;
  readonly authCode?: string;
  readonly payMethod?: string;
  readonly merchantCode?: string;
  readonly terminal?: string;
  readonly merchantData?: string;
  /** More fields, as Redsys adds them (`Ds_Control_<ms>`). */
  readonly extra?: Readonly<Record<string, string>>;
}

/** A signature with its first character changed. */
export function flipped(signature: string): string {
  return `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
}

/** Redsys's three signed fields for a result, as its notification and return carry them. */
export async function signedResult(
  fields: ResultFields,
  options: { readonly version?: 'HMAC_SHA512_V2' | 'HMAC_SHA256_V1'; readonly badSignature?: boolean } = {},
): Promise<Record<string, string>> {
  const version = options.version ?? 'HMAC_SHA512_V2';
  const parameters: Record<string, string> = {
    Ds_Date: '27%2F12%2F2026',
    Ds_Hour: '21%3A05',
    Ds_SecurePayment: '1',
    Ds_Amount: String(fields.amount),
    Ds_Currency: '978',
    Ds_Order: fields.order,
    Ds_MerchantCode: fields.merchantCode ?? REDSYS_TEST.merchantCode,
    Ds_Terminal: fields.terminal ?? REDSYS_TEST.terminal,
    Ds_Response: fields.response ?? '0000',
    Ds_MerchantData: fields.merchantData ?? '',
    Ds_TransactionType: fields.type ?? '0',
    Ds_ConsumerLanguage: '3',
    Ds_AuthorisationCode: fields.authCode ?? ((fields.response ?? '0000') === '0000' ? '492541' : ''),
    ...(fields.payMethod === undefined ? {} : { Ds_ProcessedPayMethod: fields.payMethod }),
    ...fields.extra,
  };
  const merchantParameters = encodeParameters(version, parameters);
  const signature = await sign(version, REDSYS_TEST.secretKey, fields.order, merchantParameters);
  return {
    Ds_SignatureVersion: version,
    Ds_MerchantParameters: merchantParameters,
    Ds_Signature: options.badSignature === true ? flipped(signature) : signature,
  };
}

/** Posts a notification as Redsys does (a form). */
export async function postResult(fields: Record<string, string>): Promise<Call> {
  return call('/redsys/notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
}

/** Redsys says the try was paid. */
export async function redsysPaid(order: string, amount: number, extra: Partial<ResultFields> = {}): Promise<Call> {
  const result = await postResult(await signedResult({ order, amount, ...extra }));
  expectStatus(result, 200);
  return result;
}

/** Redsys says the try was refused. */
export async function redsysRefused(order: string, amount: number, response = '0190'): Promise<Call> {
  const result = await postResult(await signedResult({ order, amount, response }));
  expectStatus(result, 200);
  return result;
}

/** Comes back from Redsys's page (`ok`, `ko`, or `back` from comandes' page), with signed fields or none. */
export function returnFrom(ref: string, result: 'ok' | 'ko' | 'back', fields?: Record<string, string>): Promise<Call> {
  const query = fields === undefined ? '' : `?${new URLSearchParams(fields).toString()}`;
  return call(`/redsys/return/${ref}/${result}${query}`, { redirect: 'manual' });
}
