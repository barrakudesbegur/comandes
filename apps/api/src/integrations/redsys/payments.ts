import { z } from 'zod';

import type { Cents } from '@comandes/domain';

import type { Config, RedsysConfig } from '../../env.ts';
import { type BizumStart, type BizumStartInput, startBizumRequest } from './bizum.ts';
import {
  type CardPaymentInput,
  type CardStart,
  dropCard,
  finishCheck,
  type FormPaid,
  type FormPaymentInput,
  type FormStart,
  payWithCard,
  payWithForm,
} from './cards.ts';
import {
  authorised,
  monitor,
  REDSYS_CODES,
  RedsysApiError,
  type RedsysOperation,
  responseCode,
  restCall,
} from './client.ts';
import { fakeRedsysPayments } from './fake.ts';
import { EURO, type FormInput, type RedsysForm, signedForm } from './form.ts';

export { authorised, responseCode } from './client.ts';
export type { FormInput, RedsysForm } from './form.ts';
export type { BizumStart, BizumStartInput } from './bizum.ts';
export type {
  CardBrowser,
  CardCheck,
  CardPaymentInput,
  CardStart,
  FormPaid,
  FormPaymentInput,
  FormStart,
} from './cards.ts';

/**
 * The Redsys calls the payments make (ADR 0017):
 * - the signed form for one try (no network: the customer's browser posts it, from comandes' page);
 * - a try's state, from the query service (`Monitor`): the return, the alarm's polling, the outbox before a retry;
 * - refunds, over REST (type 3, the original order number);
 * - a probe that the key, merchant code and terminal work.
 * Redsys has no idempotency key and refuses an order number twice, so every try gets a new number, and nothing that
 * may already have happened is done again without asking the query first.
 */

export interface RedsysStatus {
  /** `succeeded`: authorised. `failed`: refused. `pending`: unfinished, or never posted. */
  readonly state: 'succeeded' | 'failed' | 'pending';
  readonly amountCents?: Cents;
  readonly authCode?: string;
  readonly failureReason?: string;
  /** The amounts of the refunds of it that went through. */
  readonly refundedCents: readonly Cents[];
}

export interface RefundInput {
  /** The original payment's order number. */
  readonly order: string;
  readonly amountCents: Cents;
}

/** Whether the key, merchant code and terminal work: `unknown` when Redsys couldn't say. */
export type RedsysProbe = 'ok' | 'rejected' | 'unknown';

export interface RedsysPayments {
  /**
   * comandes' page for a try (`/v1/redsys/pay/{ref}`), which posts its form to Redsys. https only, as
   * `PaymentRedirect.url` is: it throws on an http origin, so the try falls back to Stripe.
   */
  pageUrl: (ref: string) => string;
  form: (input: FormInput) => Promise<RedsysForm>;
  /** The try's state. An order Redsys never saw (the page was never posted) is `pending`. */
  status: (order: string, options?: { readonly timeoutMs?: number }) => Promise<RedsysStatus>;
  /** A full or partial refund. It went through when this returns; a `RedsysApiError` says why not. */
  refund: (input: RefundInput) => Promise<void>;
  /**
   * Bizum's request to pay, pushed to the customer's bank app (./bizum.ts). A `RedsysApiError` with `unclear` means it
   * may have gone out.
   */
  bizumRequest: (input: BizumStartInput) => Promise<BizumStart>;
  /**
   * A payment with a kept card, on our own page (./cards.ts). A `RedsysApiError` with `unclear` means it may have been
   * paid: the query will tell.
   */
  cardPayment: (input: CardPaymentInput) => Promise<CardStart>;
  /** A payment with a card typed in our own form (./cards.ts, ADR 0021). `unclear` as for `cardPayment`. */
  formPayment: (input: FormPaymentInput) => Promise<FormStart>;
  /** Ends one after the customer's bank's check. `unclear` as for `cardPayment`. */
  finishCheck: (input: Parameters<typeof finishCheck>[1]) => Promise<FormPaid | { kind: 'refused'; code: string }>;
  /** Drops a kept card's reference at Redsys, with an order number of its own. */
  dropCard: (order: string, reference: string) => Promise<void>;
  probe: () => Promise<RedsysProbe>;
}

/** The Redsys calls for this config, the local fake's when it's on, or `undefined` while Redsys is off. */
export function redsysPayments(config: Config): RedsysPayments | undefined {
  const redsys = config.redsys;
  if (redsys === undefined) return undefined;
  return redsys.fake ? fakeRedsysPayments(redsys, config.publicOrigin) : redsysWith(redsys, config.publicOrigin);
}

/** An order number that can't exist (its first four characters digits, as the query requires): the probe's. */
export const PROBE_ORDER = '0000PROBE000';
/**
 * The V2 probe's order number: a refund of it can never refund anything, since ours are digits and capitals
 * (`newRedsysOrder`) and this has small letters. Redsys answers `SIS0054` (no such order) with a good key.
 */
export const PROBE_V2_ORDER = '0000v2probe';
const PROBE_TIMEOUT_MS = 3_000;

const PAYMENT = '0';
const REFUND = '3';

/** A refund's signed answer (`trataPeticionREST`, type 3): `Ds_Response` 0900 when it went through. */
const RefundAnswer = z.object({
  ds_response: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/u),
  ds_order: z.string().max(12).optional(),
  ds_amount: z
    .string()
    .regex(/^\d{1,12}$/u)
    .optional(),
});

/** What the query says about a try. An authorisation anywhere among its operations wins. */
export function statusOf(operations: readonly RedsysOperation[]): RedsysStatus {
  const refundedCents = operations
    .filter((op) => op.transactionType === REFUND && op.state === 'F' && responseCode(op.response) === 900)
    .flatMap((op) => (op.amountCents === undefined ? [] : [op.amountCents]));
  const payments = operations.filter((op) => op.transactionType === PAYMENT);
  const paid = payments.find((op) => op.state === 'F' && authorised(op.response));
  if (paid !== undefined) {
    return {
      state: 'succeeded',
      ...(paid.amountCents === undefined ? {} : { amountCents: paid.amountCents }),
      ...(paid.authCode === undefined || paid.authCode.trim() === '' ? {} : { authCode: paid.authCode.trim() }),
      refundedCents,
    };
  }
  const refused = payments.find((op) => op.state === 'F' && op.response !== undefined);
  if (refused?.response !== undefined) {
    return { state: 'failed', failureReason: `Redsys: ${refused.response}`, refundedCents };
  }
  return { state: 'pending', refundedCents };
}

/** A final state, as the room command's `outcome`. */
export interface StatusOutcome {
  readonly response: 'OK' | 'KO';
  readonly amountCents?: Cents;
  readonly currency?: string;
  readonly authCode?: string;
  readonly failureReason?: string;
}

/**
 * A final state from the query as an outcome, or `undefined` while it's unfinished. `askedCents` is what the try asked
 * for: the amount of one that's paid when Redsys doesn't repeat it, since it charges no other.
 */
export function outcomeOf(status: RedsysStatus, askedCents: Cents): StatusOutcome | undefined {
  switch (status.state) {
    case 'succeeded':
      return {
        response: 'OK',
        amountCents: status.amountCents ?? askedCents,
        currency: 'EUR',
        ...(status.authCode === undefined ? {} : { authCode: status.authCode }),
      };
    case 'failed':
      return { response: 'KO', ...(status.failureReason === undefined ? {} : { failureReason: status.failureReason }) };
    case 'pending':
      return undefined;
  }
}

/** The probe's reading of the query's answer for an order that can't exist. */
export async function probeWith(ask: () => Promise<readonly RedsysOperation[]>): Promise<RedsysProbe> {
  try {
    await ask();
    return 'ok';
  } catch (error) {
    if (error instanceof RedsysApiError && error.code !== undefined) {
      return REDSYS_CODES.rejected.some((code) => code === error.code) ? 'rejected' : 'unknown';
    }
    return 'unknown';
  }
}

/**
 * The V2 key's probe: a V2-signed refund of 1 cent of an order that can't exist. `SIS0042` (the signature) means the
 * SHA-512 key is wrong; anything else tells nothing (`SIS0054`, no such order, is what a good key gets).
 */
export async function probeV2With(refund: () => Promise<unknown>): Promise<'rejected' | 'unknown'> {
  try {
    await refund();
    return 'unknown';
  } catch (error) {
    return error instanceof RedsysApiError && error.code === 'SIS0042' ? 'rejected' : 'unknown';
  }
}

/**
 * Both keys' probes: the query's (`Monitor`, signed with the 3DES key) and a V2 refund that can't refund anything
 * (signed with the SHA-512 key). A V2 key Redsys refuses makes Redsys unavailable only while the form and REST sign
 * with V2; otherwise it's logged.
 */
export async function probeBoth(
  redsys: Pick<RedsysConfig, 'signatureVersion'>,
  v1: () => Promise<RedsysProbe>,
  v2: () => Promise<'rejected' | 'unknown'>,
): Promise<RedsysProbe> {
  const [query, sha512] = await Promise.all([v1(), v2()]);
  if (query === 'rejected') return 'rejected';
  if (sha512 === 'rejected') {
    if (redsys.signatureVersion === 'HMAC_SHA512_V2') {
      console.error('Redsys refuses our SHA-512 key (HMAC_SHA512_V2): check REDSYS_SECRET_KEY_SHA512.');
      return 'rejected';
    }
    console.warn('Redsys refuses our SHA-512 key; unused while REDSYS_SIGNATURE_VERSION is HMAC_SHA256_V1.');
  }
  return query;
}

/** comandes' page for a try, on an https origin. */
export function redsysPageUrl(publicOrigin: string, ref: string): string {
  if (!publicOrigin.startsWith('https://')) {
    throw new Error(`Redsys needs comandes on https (its page and return), not ${publicOrigin}`);
  }
  return `${publicOrigin}/v1/redsys/pay/${ref}`;
}

export function redsysWith(redsys: RedsysConfig, publicOrigin: string): RedsysPayments {
  return {
    pageUrl: (ref) => redsysPageUrl(publicOrigin, ref),
    form: (input) => signedForm(redsys, redsys.hosts.form, input),

    async status(order, options = {}) {
      return statusOf(await monitor(redsys, order, options));
    },

    async refund(input) {
      checkAmount(input.amountCents);
      const answer = await restCall(redsys, {
        DS_MERCHANT_ORDER: input.order,
        DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
        DS_MERCHANT_TERMINAL: redsys.terminal,
        DS_MERCHANT_TRANSACTIONTYPE: REFUND,
        DS_MERCHANT_CURRENCY: EURO,
        DS_MERCHANT_AMOUNT: String(input.amountCents),
      });
      const parsed = RefundAnswer.safeParse(answer);
      if (!parsed.success) {
        // Signed, so Redsys's, but not what a refund's answer is: it may well have done it.
        throw new RedsysApiError(200, undefined, 'A refund answer of an unexpected shape', true);
      }
      const response = parsed.data.ds_response;
      if (responseCode(response) !== 900) {
        throw new RedsysApiError(200, response.padStart(4, '0'), 'the refund wasn’t authorised', false);
      }
    },

    bizumRequest: (input) => startBizumRequest(redsys, input),
    cardPayment: (input) => payWithCard(redsys, input),
    formPayment: (input) => payWithForm(redsys, input),
    finishCheck: (input) => finishCheck(redsys, input),
    dropCard: (order, reference) => dropCard(redsys, order, reference),

    probe: () =>
      probeBoth(
        redsys,
        () => probeWith(() => monitor(redsys, PROBE_ORDER, { timeoutMs: PROBE_TIMEOUT_MS })),
        () =>
          probeV2With(() =>
            restCall(
              redsys,
              {
                DS_MERCHANT_ORDER: PROBE_V2_ORDER,
                DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
                DS_MERCHANT_TERMINAL: redsys.terminal,
                DS_MERCHANT_TRANSACTIONTYPE: REFUND,
                DS_MERCHANT_CURRENCY: EURO,
                DS_MERCHANT_AMOUNT: '1',
              },
              { version: 'HMAC_SHA512_V2', timeoutMs: PROBE_TIMEOUT_MS },
            ),
          ),
      ),
  };
}

function checkAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`A Redsys amount must be a positive whole number of cents, got ${String(amountCents)}`);
  }
}

// Whether the key works ------------------------------------------------------------------------------------------

/** How long a probe's answer is trusted. */
export const PROBE_TTL_MS = 10 * 60 * 1000;

/** Per terminal and key, in this isolate's memory: a changed key is probed afresh. */
const health = new Map<string, { readonly probe: RedsysProbe; readonly at: number }>();
/** A probe on its way, so concurrent requests share it. */
const inflight = new Map<string, Promise<RedsysProbe>>();

function healthKey(redsys: RedsysConfig): string {
  return `${redsys.merchantCode}:${redsys.terminal}:${String(redsys.livemode)}:${redsys.secretKey}:${redsys.sha512Key}`;
}

/** The last probe's answer while it's fresh, or `undefined`. */
export function cachedProbe(redsys: RedsysConfig, nowMs: number): RedsysProbe | undefined {
  const known = health.get(healthKey(redsys));
  return known !== undefined && nowMs - known.at < PROBE_TTL_MS ? known.probe : undefined;
}

/**
 * Whether Redsys takes our key, asked at most every 10 minutes per isolate (ADR 0017): starting a payment calls
 * nothing at Redsys, so a wrong key (or a test key on production) would only show on Redsys's own page, after the
 * customer left. `rejected` makes Redsys unavailable here, so Stripe takes the payments.
 */
export async function checkRedsys(redsys: RedsysConfig, payments: RedsysPayments, nowMs: number): Promise<RedsysProbe> {
  const cached = cachedProbe(redsys, nowMs);
  if (cached !== undefined) return cached;
  const key = healthKey(redsys);
  const running = inflight.get(key);
  if (running !== undefined) return running;
  const asking = payments
    .probe()
    .then((probe) => {
      health.set(key, { probe, at: nowMs });
      if (probe === 'rejected') {
        console.error(
          'Redsys refuses our key, merchant code or terminal: Redsys is unavailable, and Stripe takes payments.',
        );
      }
      return probe;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, asking);
  return asking;
}

/** Forgets every probe's answer (tests). */
export function forgetRedsysProbes(): void {
  health.clear();
  inflight.clear();
}
