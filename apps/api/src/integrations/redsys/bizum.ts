import { z } from 'zod';

import type { Cents } from '@comandes/domain';

import type { RedsysConfig } from '../../env.ts';
import { RedsysApiError, restCall } from './client.ts';
import { EURO, plainDescription } from './form.ts';

/**
 * Bizum's request to pay over REST (Redsys's «Integración REST» for Bizum, guide RS.TE.CEL.MAN.0033 v2.6 §4.2):
 * comandes sends the customer's mobile with the try's order number, and Bizum pushes a payment request to their bank's
 * app. The answer only says whether the request went out; the payment's result comes later, as the usual notification
 * (and through the query). Checked on Sabadell's test terminal on 14 Dec 2026 (docs/plan-bizum-rtp.md › What sis-t
 * answers).
 *
 * No lookup first (`checkRtpUsuario`): the start's own answer says the same thing, one call sooner. `BIZ00202` is a
 * customer whose bank has Bizum but no requests to pay (the lookup's `KO` with `BIZ00000`), and `BIZ00009` a number
 * with no Bizum (the lookup's `KO` with `BIZ00009`). Neither pushes anything. Every start, even a refused one, uses
 * up its order number at Redsys (sis-t lists it as `F`/`9800`), so a fallback to Redsys's page makes a new try.
 */

export interface BizumStartInput {
  /** The try's order number (`Ds_Merchant_Order`). */
  readonly order: string;
  readonly amountCents: Cents;
  /** E.164 (`+34600000001`): `bizumPhone`. */
  readonly phone: string;
  /** Where the notification goes. */
  readonly merchantUrl: string;
  /** Echoed back in the notification: the payment's id. */
  readonly merchantData: string;
  /** What Redsys's panel shows: the event and the order. */
  readonly description: string;
}

/** What Bizum did with a request to pay. */
export type BizumStart =
  /** It's in the customer's bank app: wait for the notification. */
  | { readonly kind: 'sent' }
  /** Bizum wants its own confirmation (`BIZ00233`): Redsys's page, with this id, the same order number. */
  | { readonly kind: 'backup'; readonly idOper: string }
  /** The customer's bank has Bizum but takes no requests to pay (`BIZ00202`): Bizum on Redsys's page. */
  | { readonly kind: 'noRequestToPay'; readonly code: string }
  /** That number has no Bizum (`BIZ00009`). */
  | { readonly kind: 'notBizum'; readonly code: string }
  /**
   * Refused for another reason: a `BIZ` code, or the terminal itself (`SIS0xxx`, e.g. requests to pay not allowed
   * on it: `terminal`). Bizum on Redsys's page still works.
   */
  | { readonly kind: 'refused'; readonly code: string; readonly terminal: boolean };

/** Bizum's codes comandes tells apart (guide §4.2.3, «Códigos de error asociados»). */
export const BIZUM_CODES = {
  ok: 'BIZ00000',
  notBizum: 'BIZ00009',
  noRequestToPay: 'BIZ00202',
  backup: 'BIZ00233',
} as const;

/** `Ds_Response` while the request waits in the customer's app (guide §4.2.3: «9998»). */
const PENDING = 9998;

const StartAnswer = z.object({
  ds_response: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/u)
    .optional(),
  ds_rtpresponse: z
    .string()
    .trim()
    .regex(/^BIZ\d{5}$/u)
    .optional(),
  ds_bizum_idoper: z
    .string()
    .trim()
    .regex(/^[\w-]{1,64}$/u)
    .optional(),
});

/** What a start's signed answer means. Exported for the tests. */
export function readStart(fields: Readonly<Record<string, string>>): BizumStart {
  const parsed = StartAnswer.safeParse(fields);
  if (!parsed.success) {
    // Signed, so Redsys's, but not a start's answer: the request may have gone out.
    throw new RedsysApiError(200, undefined, 'A Bizum answer of an unexpected shape', true);
  }
  const { ds_response: response, ds_rtpresponse: rtp, ds_bizum_idoper: idOper } = parsed.data;
  switch (rtp) {
    case BIZUM_CODES.ok:
      return { kind: 'sent' };
    case BIZUM_CODES.backup:
      return idOper === undefined ? { kind: 'refused', code: rtp, terminal: false } : { kind: 'backup', idOper };
    case BIZUM_CODES.noRequestToPay:
      return { kind: 'noRequestToPay', code: rtp };
    case BIZUM_CODES.notBizum:
      return { kind: 'notBizum', code: rtp };
    case undefined:
      if (response !== undefined && Number(response) === PENDING) return { kind: 'sent' };
      return { kind: 'refused', code: response === undefined ? 'unknown' : response.padStart(4, '0'), terminal: false };
    default:
      return { kind: 'refused', code: rtp, terminal: false };
  }
}

/**
 * Sends the request to pay. A `RedsysApiError` with `unclear` (a timeout, a 5xx, an answer that doesn't check) means
 * it may have gone out: treat it as sent, and let the notification or the query say.
 */
export async function startBizumRequest(redsys: RedsysConfig, input: BizumStartInput): Promise<BizumStart> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new RangeError(`A Redsys amount must be a positive whole number of cents, got ${String(input.amountCents)}`);
  }
  let fields: Record<string, string>;
  try {
    fields = await restCall(
      redsys,
      {
        DS_MERCHANT_ORDER: input.order,
        DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
        DS_MERCHANT_TERMINAL: redsys.terminal,
        DS_MERCHANT_CURRENCY: EURO,
        DS_MERCHANT_AMOUNT: String(input.amountCents),
        DS_MERCHANT_TRANSACTIONTYPE: '0',
        DS_MERCHANT_PAYMETHODS: 'z',
        DS_MERCHANT_MERCHANTURL: input.merchantUrl,
        DS_MERCHANT_BIZUM_MOBILENUMBER: input.phone,
        DS_MERCHANT_MERCHANTDATA: input.merchantData,
        DS_MERCHANT_PRODUCTDESCRIPTION: plainDescription(input.description),
      },
      // The customer is waiting on our page: Redsys answered in under a second on sis-t.
      { url: redsys.hosts.rtp, timeoutMs: 15_000 },
    );
  } catch (error) {
    // `{ "errorCode": "SIS0xxx" }`: the terminal refused the request itself (not allowed, a bad field). Nothing went out.
    if (error instanceof RedsysApiError && !error.unclear && error.code !== undefined) {
      return { kind: 'refused', code: error.code, terminal: true };
    }
    throw error;
  }
  return readStart(fields);
}
