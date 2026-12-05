import { env } from 'cloudflare:workers';
import { expect } from 'vitest';

import { setPaycometGatewayForTests } from '../src/features/payments/gateway.ts';
import { PaycometApiError } from '../src/integrations/paycomet/client.ts';
import type { FormInput, PaycometPayments, PaycometStatus } from '../src/integrations/paycomet/payments.ts';
import { notificationHash } from '../src/integrations/paycomet/signature.ts';
import { call, type Call, expectStatus, field, text } from './helpers.ts';
import { type Night, openNight } from './order-fixtures.ts';

/**
 * PAYCOMET for the tests (ADR 0015): a fake of its calls (workerd can't reach it, and the room runs in the tests'
 * isolate), its signed notifications as it sends them, and an open event whose customers pay on its page.
 */

/** The test terminal (vitest.config.ts › bindings). */
export const PAYCOMET_TEST = {
  accountCode: 'test-account-code',
  terminal: 91234,
  password: 'test-paycomet-password',
} as const;

/** Where PAYCOMET's notifications come from (one of its documented IPs). */
export const PAYCOMET_IP = '99.81.26.182';

export interface FakePaycomet extends PaycometPayments {
  readonly forms: FormInput[];
  readonly infos: string[];
  readonly refunds: { ref: string; amountCents: number; authCode: string }[];
  /** What `/info` answers per reference (default `pending`). */
  readonly statuses: Map<string, PaycometStatus>;
  /** Makes the next forms fail (PAYCOMET down). */
  failForms: boolean;
  /** `unclear`: the refund goes through at PAYCOMET but the answer is lost; `refused`: PAYCOMET says no for good. */
  failRefunds: 'unclear' | 'refused' | false;
  /**
   * What the next refund calls do, one each, before `failRefunds`: `ok`, `unclear`, `refused`, or `down` (PAYCOMET
   * unreachable: nothing happens there).
   */
  readonly refundOutcomes: ('ok' | 'unclear' | 'refused' | 'down')[];
}

export function fakePaycomet(): FakePaycomet {
  const fake: FakePaycomet = {
    forms: [],
    infos: [],
    refunds: [],
    statuses: new Map(),
    failForms: false,
    failRefunds: false,
    refundOutcomes: [],
    createForm(input) {
      if (fake.failForms) return Promise.reject(new PaycometApiError(503, undefined, 'PAYCOMET is down', true));
      fake.forms.push(input);
      return Promise.resolve({ url: `https://paycomet.test/pay/${input.ref}` });
    },
    info(ref) {
      fake.infos.push(ref);
      return Promise.resolve(fake.statuses.get(ref) ?? { state: 'pending', refundedCents: [] });
    },
    refund(input) {
      const outcome = fake.refundOutcomes.shift() ?? (fake.failRefunds === false ? 'ok' : fake.failRefunds);
      if (outcome === 'down') return Promise.reject(new PaycometApiError(503, undefined, 'PAYCOMET is down', false));
      if (outcome === 'refused') {
        return Promise.reject(new PaycometApiError(422, 1027, 'Total refunds cannot exceed original payment', false));
      }
      const status = fake.statuses.get(input.ref) ?? { state: 'succeeded', refundedCents: [] };
      fake.statuses.set(input.ref, { ...status, refundedCents: [...status.refundedCents, input.amountCents] });
      if (outcome === 'unclear') {
        return Promise.reject(new PaycometApiError(0, undefined, 'The operation was aborted due to timeout', true));
      }
      fake.refunds.push(input);
      return Promise.resolve();
    },
  };
  setPaycometGatewayForTests(fake);
  return fake;
}

/** The reference of a page the fake made (`https://paycomet.test/pay/{ref}`). */
export function refOf(url: unknown): string {
  if (typeof url !== 'string') throw new Error(`Not a URL: ${JSON.stringify(url)}`);
  const ref = /\/pay\/([A-Za-z0-9]+)$/u.exec(url)?.[1];
  if (ref === undefined) throw new Error(`Not a fake PAYCOMET page: ${url}`);
  return ref;
}

/** Makes an event's customers pay on PAYCOMET's page (a manager's switch). */
export async function usePaycomet(night: Pick<Night, 'owner' | 'eventId'>, provider = 'paycomet'): Promise<Call> {
  const result = await call(`/events/${night.eventId}`, {
    method: 'PATCH',
    headers: night.owner.auth,
    json: { onlinePaymentProvider: provider },
  });
  return result;
}

/** An open night whose customers pay on PAYCOMET's page. */
export async function paycometNight(): Promise<Night> {
  const night = await openNight();
  expectStatus(await usePaycomet(night), 200);
  return night;
}

export interface NotificationFields {
  readonly TransactionType?: string;
  readonly Order: string;
  readonly Amount: string;
  readonly Currency?: string;
  readonly BankDateTime?: string;
  readonly Response?: string;
  readonly AuthCode?: string;
  readonly ErrorID?: string;
  readonly ErrorDescription?: string;
  readonly DateTime?: string;
}

let clock = 0;

/** PAYCOMET's notification as a form body, signed with the test terminal (or a wrong hash). */
export async function notificationBody(
  fields: NotificationFields,
  options: { readonly badHash?: boolean } = {},
): Promise<string> {
  clock += 1;
  const all = {
    TransactionType: '1',
    Currency: 'EUR',
    BankDateTime: `20261227200000${String(clock).padStart(3, '0')}`,
    Response: 'OK',
    AccountCode: PAYCOMET_TEST.accountCode,
    TpvID: String(PAYCOMET_TEST.terminal),
    ...fields,
  };
  const hash =
    all.TransactionType === '107'
      ? await notificationHash(PAYCOMET_TEST, {
          transactionType: '107',
          order: all.Order,
          dateTime: all.DateTime ?? '',
        })
      : await notificationHash(PAYCOMET_TEST, {
          transactionType: all.TransactionType,
          order: all.Order,
          amount: all.Amount,
          currency: all.Currency,
          bankDateTime: all.BankDateTime,
          response: all.Response,
        });
  const params = new URLSearchParams({
    ...all,
    NotificationHash: options.badHash === true ? hash.replace(/^./u, (c) => (c === 'a' ? 'b' : 'a')) : hash,
  });
  return params.toString();
}

/** Posts a notification body as PAYCOMET does. */
export function postNotification(body: string, ip = PAYCOMET_IP): Promise<Call> {
  return call('/paycomet/notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip },
    body,
  });
}

/** PAYCOMET says the attempt was paid (TransactionType 1, OK). */
export async function paycometPaid(ref: string, amountCents: number, extra: Partial<NotificationFields> = {}) {
  const result = await postNotification(
    await notificationBody({ Order: ref, Amount: String(amountCents), AuthCode: '492541', ...extra }),
  );
  expectStatus(result, 200);
  return result;
}

/** PAYCOMET says the attempt was refused (TransactionType 1, KO). */
export async function paycometRefused(ref: string, amountCents: number) {
  const result = await postNotification(
    await notificationBody({
      Order: ref,
      Amount: String(amountCents),
      Response: 'KO',
      ErrorID: '190',
      ErrorDescription: 'Operación denegada',
    }),
  );
  expectStatus(result, 200);
  return result;
}

/** The PAYCOMET reference row in D1. */
export async function refRow(ref: string): Promise<Record<string, unknown> | null> {
  return env.DB.prepare('SELECT * FROM paycomet_refs WHERE ref = ?').bind(ref).first();
}

/** A redirect in an answer: its page's reference and the payment. */
export function redirectOf(body: unknown, ...path: string[]): { ref: string; paymentId: string; url: string } {
  const redirect = path.length === 0 ? body : field(body, ...path);
  const url = text(redirect, 'url');
  expect(field(redirect, 'provider')).toBe('paycomet');
  return { ref: refOf(url), paymentId: text(redirect, 'paymentId'), url };
}
