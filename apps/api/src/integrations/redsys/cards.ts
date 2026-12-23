import { z } from 'zod';

import { type Cents, cents, lowValueExemption } from '@comandes/domain';

import type { RedsysConfig } from '../../env.ts';
import { authorised, RedsysApiError, responseCode, restCall } from './client.ts';
import { cardFields, EURO, plainDescription } from './form.ts';

/**
 * Paying with a kept card over REST (Redsys's pay-by-reference with EMV 3-D Secure 2: REST manual v4.0.1, §6.5; Redsys ›
 * Tokenización CIT). A later payment the customer makes is customer-initiated, so it needs their bank's check or an
 * exemption (REST manual p.38): no `DIRECTPAYMENT`.
 *
 * 1. `iniciaPeticionREST` with the reference: the card's 3-D Secure version and transaction id, and which exemptions
 *    the terminal may ask for (`DS_MERCHANT_EXCEP_SCA` `Y` → `Ds_Excep_SCA`, e.g. `LWV;TRA[30.0];COR`).
 * 2. `trataPeticionREST` with the reference, the browser's data and, up to 30 € where the terminal allows it, the
 *    low-value exemption (`LWV`). Sent with 3-D Secure data, an exemption the customer's bank refuses comes back as a
 *    challenge, not a refusal (REST manual p.36: «SE RECOMIENDA ESTA OPCIÓN»).
 *
 * The answer: paid at once (frictionless, or the exemption taken), or the bank wants its check (`confirm`), or refused.
 * The check isn't done here: the caller sends the customer to Redsys's page with the reference, which shows no card
 * form, only the bank's check, and the usual return and notification follow. No 3DS Method iframe either: without it
 * `threeDSCompInd` is `N` (REST manual p.25), which only makes a check a little likelier.
 *
 * No card number ever passes through comandes: only Redsys's reference (Sabadell › Credenciales en archivo: «no tendrás
 * que preocuparte de cumplir PCI-DSS para almacenar las referencias»).
 */

/** The customer's browser, for their bank's check (EMV 3DS 2 browser data, REST manual p.26). */
export interface CardBrowser {
  readonly acceptHeader: string;
  readonly userAgent: string;
  readonly language: string;
  readonly colorDepth: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  /** `Date.getTimezoneOffset()`, in minutes. */
  readonly timeZoneOffset: number;
  readonly javaEnabled: boolean;
}

export interface CardPaymentInput {
  /** The try's order number (`Ds_Merchant_Order`), new for each payment. */
  readonly order: string;
  readonly amountCents: Cents;
  readonly reference: string;
  readonly cofTxnid?: string | undefined;
  readonly description: string;
  /** Echoed back in a notification: the payment's id. */
  readonly merchantData: string;
  /** Where a notification goes. */
  readonly merchantUrl: string;
  /** Where the customer's bank would post its check's result: required, though the check happens on Redsys's page. */
  readonly notificationUrl: string;
  readonly browser: CardBrowser;
}

/** What became of a payment with a kept card. */
export type CardStart =
  | { readonly kind: 'paid'; readonly amountCents: Cents; readonly authCode?: string }
  /** The customer's bank wants its check (a challenge), or the card can't go this way: Redsys's page. */
  | { readonly kind: 'confirm'; readonly why: string }
  /** Refused. `forget`: the reference is no use any more (expired card, unknown or dropped reference). */
  | { readonly kind: 'refused'; readonly code: string; readonly forget: boolean };

/**
 * Codes after which the kept card is forgotten: the reference isn't ours or was dropped (`SIS0321`, `SIS0467`), or the
 * card has expired (`Ds_Response` 0101).
 */
const FORGET_CODES = new Set(['SIS0321', 'SIS0467', '0101']);

/** `Ds_Response` 0195: «Requiere autenticación SCA» (parameters page). */
const NEEDS_CHECK = 195;

/** EMV 3DS's colour depths; a browser's other values go to the nearest one below. */
const COLOR_DEPTHS = [1, 4, 8, 15, 16, 24, 32, 48] as const;

export function colorDepth(depth: number): string {
  const fits = COLOR_DEPTHS.filter((value) => value <= depth);
  return String(fits.at(-1) ?? 1);
}

const Emv3ds = z
  .string()
  .transform((text): unknown => JSON.parse(text))
  .pipe(
    z.object({
      threeDSInfo: z.string().optional(),
      protocolVersion: z.string().max(20).optional(),
      threeDSServerTransID: z.string().max(64).optional(),
    }),
  );

const StartAnswer = z.object({ ds_emv3ds: Emv3ds.optional(), ds_excep_sca: z.string().max(80).optional() });

const PayAnswer = z.object({
  ds_response: z.string().trim().max(10).optional(),
  ds_amount: z
    .string()
    .regex(/^\d{1,12}$/u)
    .optional(),
  ds_authorisationcode: z.string().max(64).optional(),
  ds_emv3ds: Emv3ds.optional(),
});

function refusal(error: RedsysApiError): CardStart {
  const code = error.code ?? 'SIS';
  return { kind: 'refused', code, forget: FORGET_CODES.has(code) };
}

/** Pays with a kept card. A `RedsysApiError` with `unclear` means it may have been paid: ask the query. */
export async function payWithCard(redsys: RedsysConfig, input: CardPaymentInput): Promise<CardStart> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new RangeError(`A Redsys amount must be a positive whole number of cents, got ${String(input.amountCents)}`);
  }
  const base = {
    DS_MERCHANT_ORDER: input.order,
    DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
    DS_MERCHANT_TERMINAL: redsys.terminal,
    DS_MERCHANT_TRANSACTIONTYPE: '0',
    DS_MERCHANT_CURRENCY: EURO,
    DS_MERCHANT_AMOUNT: String(input.amountCents),
  };
  let started: z.output<typeof StartAnswer>;
  try {
    const answer = await restCall(
      redsys,
      {
        ...base,
        DS_MERCHANT_IDENTIFIER: input.reference,
        DS_MERCHANT_EXCEP_SCA: 'Y',
        DS_MERCHANT_EMV3DS: { threeDSInfo: 'CardData' },
      },
      { url: redsys.hosts.restStart, timeoutMs: 15_000 },
    );
    started = StartAnswer.parse(answer);
  } catch (error) {
    // Nothing is paid by this step, whatever went wrong.
    if (error instanceof RedsysApiError && !error.unclear && error.code !== undefined) return refusal(error);
    return { kind: 'confirm', why: `iniciaPeticion: ${String(error)}` };
  }
  const emv = started.ds_emv3ds;
  if (emv?.protocolVersion === undefined || emv.threeDSServerTransID === undefined) {
    // A card without 3-D Secure 2 here: Redsys's page knows what to do with it.
    return { kind: 'confirm', why: 'no 3-D Secure 2 data' };
  }
  // What the bank lets this terminal ask for: the way to see, on the live one, whether it switched `LWV` on.
  console.info('Redsys’s exemptions for this terminal', { allowed: started.ds_excep_sca ?? 'none' });
  const { browser } = input;
  let answer: Record<string, string>;
  try {
    answer = await restCall(redsys, {
      ...base,
      ...cardFields({ kind: 'use', reference: input.reference, cofTxnid: input.cofTxnid }),
      DS_MERCHANT_MERCHANTURL: input.merchantUrl,
      DS_MERCHANT_MERCHANTDATA: input.merchantData,
      DS_MERCHANT_PRODUCTDESCRIPTION: plainDescription(input.description),
      ...(lowValueExemption(started.ds_excep_sca, input.amountCents) ? { DS_MERCHANT_EXCEP_SCA: 'LWV' } : {}),
      DS_MERCHANT_EMV3DS: {
        threeDSInfo: 'AuthenticationData',
        protocolVersion: emv.protocolVersion,
        browserAcceptHeader: browser.acceptHeader.slice(0, 2048),
        browserUserAgent: browser.userAgent.slice(0, 2048),
        browserJavaEnabled: String(browser.javaEnabled),
        browserJavascriptEnabled: 'true',
        browserLanguage: browser.language.slice(0, 8),
        browserColorDepth: colorDepth(browser.colorDepth),
        browserScreenHeight: String(browser.screenHeight),
        browserScreenWidth: String(browser.screenWidth),
        browserTZ: String(browser.timeZoneOffset),
        threeDSServerTransID: emv.threeDSServerTransID,
        notificationURL: input.notificationUrl,
        threeDSCompInd: 'N',
      },
    });
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear) return refusal(error);
    throw error;
  }
  const parsed = PayAnswer.safeParse(answer);
  if (!parsed.success) throw new RedsysApiError(200, undefined, 'A payment answer of an unexpected shape', true);
  const { ds_response: response, ds_emv3ds: emvAnswer } = parsed.data;
  if (response === undefined || response === '') {
    if (emvAnswer?.threeDSInfo === 'ChallengeRequest') return { kind: 'confirm', why: 'challenge' };
    throw new RedsysApiError(200, undefined, 'A payment answer with neither a result nor a challenge', true);
  }
  if (authorised(response)) {
    const amount = parsed.data.ds_amount === undefined ? input.amountCents : cents(Number(parsed.data.ds_amount));
    const authCode = parsed.data.ds_authorisationcode?.trim();
    return {
      kind: 'paid',
      amountCents: amount,
      ...(authCode === undefined || authCode === '' ? {} : { authCode }),
    };
  }
  const code = responseCode(response);
  if (code === NEEDS_CHECK) return { kind: 'confirm', why: '0195' };
  const padded = code === undefined ? response : String(code).padStart(4, '0');
  return { kind: 'refused', code: padded, forget: FORGET_CODES.has(padded) };
}

/**
 * Drops a reference at Redsys (`Ds_Merchant_TransactionType` 44, Redsys › Tokenización CIT). One that's already gone
 * (`SIS0321`, `SIS0467`) counts as dropped. Throws when Redsys couldn't say.
 */
export async function dropCard(redsys: RedsysConfig, order: string, reference: string): Promise<void> {
  try {
    const answer = await restCall(
      redsys,
      {
        DS_MERCHANT_ORDER: order,
        DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
        DS_MERCHANT_TERMINAL: redsys.terminal,
        DS_MERCHANT_TRANSACTIONTYPE: '44',
        DS_MERCHANT_IDENTIFIER: reference,
      },
      { timeoutMs: 10_000 },
    );
    const response = answer['ds_response'];
    if (response !== undefined && !authorised(response)) {
      throw new RedsysApiError(200, response, 'the reference wasn’t dropped', false);
    }
  } catch (error) {
    if (error instanceof RedsysApiError && error.code !== undefined && FORGET_CODES.has(error.code)) return;
    throw error;
  }
}
