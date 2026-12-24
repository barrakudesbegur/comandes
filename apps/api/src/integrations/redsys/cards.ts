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
      // Whatever they are, the answer is still a challenge: `Check` (a typed card's) decides whether we can run it. A
      // kept card's is Redsys's page's to run, so it never looks at them.
      acsURL: z.string().optional().catch(undefined),
      creq: z.string().optional().catch(undefined),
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

function refusal(error: RedsysApiError): { readonly kind: 'refused'; readonly code: string; readonly forget: boolean } {
  const code = error.code ?? 'SIS';
  return { kind: 'refused', code, forget: FORGET_CODES.has(code) };
}

type Parameters = Readonly<Record<string, string>>;

/** What every call about one payment says of it. */
function paymentBase(redsys: RedsysConfig, input: { readonly order: string; readonly amountCents: Cents }): Parameters {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new RangeError(`A Redsys amount must be a positive whole number of cents, got ${String(input.amountCents)}`);
  }
  return {
    DS_MERCHANT_ORDER: input.order,
    DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
    DS_MERCHANT_TERMINAL: redsys.terminal,
    DS_MERCHANT_TRANSACTIONTYPE: '0',
    DS_MERCHANT_CURRENCY: EURO,
    DS_MERCHANT_AMOUNT: String(input.amountCents),
  };
}

interface Started {
  readonly kind: 'started';
  readonly protocolVersion: string;
  readonly threeDSServerTransID: string;
  /** What the terminal may ask for (`Ds_Excep_SCA`). */
  readonly exemptions: string | undefined;
}

/**
 * Step 1, `iniciaPeticionREST`: the card's 3-D Secure version and transaction id, and the exemptions the terminal may
 * ask for. Nothing is paid by it, whatever goes wrong: `refused` when Redsys says no to the card, else `unready` (no
 * 3-D Secure 2 data, or Redsys couldn't say), and then only Redsys's page can take the card.
 */
async function startCard(
  redsys: RedsysConfig,
  base: Parameters,
  card: Parameters,
): Promise<Started | { readonly kind: 'unready'; readonly why: string } | ReturnType<typeof refusal>> {
  let started: z.output<typeof StartAnswer>;
  try {
    const answer = await restCall(
      redsys,
      { ...base, ...card, DS_MERCHANT_EXCEP_SCA: 'Y', DS_MERCHANT_EMV3DS: { threeDSInfo: 'CardData' } },
      { url: redsys.hosts.restStart, timeoutMs: 15_000 },
    );
    started = StartAnswer.parse(answer);
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear && error.code !== undefined) return refusal(error);
    return { kind: 'unready', why: `iniciaPeticion: ${String(error)}` };
  }
  const emv = started.ds_emv3ds;
  if (emv?.protocolVersion === undefined || emv.threeDSServerTransID === undefined) {
    // A card without 3-D Secure 2 here: Redsys's page knows what to do with it.
    return { kind: 'unready', why: 'no 3-D Secure 2 data' };
  }
  // What the bank lets this terminal ask for: the way to see, on the live one, whether it switched `LWV` on.
  console.info('Redsys’s exemptions for this terminal', { allowed: started.ds_excep_sca ?? 'none' });
  return {
    kind: 'started',
    protocolVersion: emv.protocolVersion,
    threeDSServerTransID: emv.threeDSServerTransID,
    exemptions: started.ds_excep_sca,
  };
}

/** Step 2's 3-D Secure data: the browser's, and where the customer's bank would post its check's result. */
function authenticationData(started: Started, browser: CardBrowser, notificationUrl: string): Parameters {
  return {
    threeDSInfo: 'AuthenticationData',
    protocolVersion: started.protocolVersion,
    browserAcceptHeader: browser.acceptHeader.slice(0, 2048),
    browserUserAgent: browser.userAgent.slice(0, 2048),
    browserJavaEnabled: String(browser.javaEnabled),
    browserJavascriptEnabled: 'true',
    browserLanguage: browser.language.slice(0, 8),
    browserColorDepth: colorDepth(browser.colorDepth),
    browserScreenHeight: String(browser.screenHeight),
    browserScreenWidth: String(browser.screenWidth),
    browserTZ: String(browser.timeZoneOffset),
    threeDSServerTransID: started.threeDSServerTransID,
    notificationURL: notificationUrl,
    threeDSCompInd: 'N',
  };
}

type Answered =
  | { readonly kind: 'paid'; readonly amountCents: Cents; readonly authCode?: string }
  /** The customer's bank wants its check: `emv` says where. */
  | { readonly kind: 'challenge'; readonly emv: NonNullable<z.output<typeof PayAnswer>['ds_emv3ds']> }
  | { readonly kind: 'needsCheck' }
  | { readonly kind: 'refused'; readonly code: string };

/** What a payment's answer says. An answer that says nothing throws `unclear`: it may have been paid. */
function readAnswer(answer: Record<string, string>, amountCents: Cents): Answered {
  const parsed = PayAnswer.safeParse(answer);
  if (!parsed.success) throw new RedsysApiError(200, undefined, 'A payment answer of an unexpected shape', true);
  const { ds_response: response, ds_emv3ds: emv } = parsed.data;
  if (response === undefined || response === '') {
    if (emv?.threeDSInfo === 'ChallengeRequest') return { kind: 'challenge', emv };
    throw new RedsysApiError(200, undefined, 'A payment answer with neither a result nor a challenge', true);
  }
  if (authorised(response)) {
    const authCode = parsed.data.ds_authorisationcode?.trim();
    return {
      kind: 'paid',
      amountCents: parsed.data.ds_amount === undefined ? amountCents : cents(Number(parsed.data.ds_amount)),
      ...(authCode === undefined || authCode === '' ? {} : { authCode }),
    };
  }
  const code = responseCode(response);
  if (code === NEEDS_CHECK) return { kind: 'needsCheck' };
  return { kind: 'refused', code: code === undefined ? response : String(code).padStart(4, '0') };
}

/** Pays with a kept card. A `RedsysApiError` with `unclear` means it may have been paid: ask the query. */
export async function payWithCard(redsys: RedsysConfig, input: CardPaymentInput): Promise<CardStart> {
  const base = paymentBase(redsys, input);
  const started = await startCard(redsys, base, { DS_MERCHANT_IDENTIFIER: input.reference });
  if (started.kind === 'refused') return started;
  if (started.kind === 'unready') return { kind: 'confirm', why: started.why };
  let answer: Record<string, string>;
  try {
    answer = await restCall(redsys, {
      ...base,
      ...cardFields({ kind: 'use', reference: input.reference, cofTxnid: input.cofTxnid }),
      DS_MERCHANT_MERCHANTURL: input.merchantUrl,
      DS_MERCHANT_MERCHANTDATA: input.merchantData,
      DS_MERCHANT_PRODUCTDESCRIPTION: plainDescription(input.description),
      ...(lowValueExemption(started.exemptions, input.amountCents) ? { DS_MERCHANT_EXCEP_SCA: 'LWV' } : {}),
      DS_MERCHANT_EMV3DS: authenticationData(started, input.browser, input.notificationUrl),
    });
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear) return refusal(error);
    throw error;
  }
  const answered = readAnswer(answer, input.amountCents);
  switch (answered.kind) {
    case 'paid':
      return answered;
    case 'challenge':
      return { kind: 'confirm', why: 'challenge' };
    case 'needsCheck':
      return { kind: 'confirm', why: '0195' };
    case 'refused':
      return { ...answered, forget: FORGET_CODES.has(answered.code) };
  }
}

// A card typed in our own form (ADR 0021) ---------------------------------------------------------------------------

/**
 * Redsys's one-frame card form on our page (inSite) hands the page an operation id for the card typed in it, good for one
 * payment with the order number the frame was opened with, and only with our key. It takes the card's place in the same
 * REST calls (Redsys › inSite; REST manual §6.5). Unlike a kept card, the bank's check is ours to run: Redsys's page
 * would ask for the card again. The page posts `creq` to the customer's bank, the bank posts `cres` back to us, and
 * `finishCheck` ends the payment with it. Redsys asks the bank itself, so a made-up `cres` pays nothing (`SIS0593`), and
 * the operation id ends with that call (`SIS0329` after it).
 */
export interface FormPaymentInput extends Omit<CardPaymentInput, 'reference' | 'cofTxnid'> {
  /** Redsys's id for the card typed (`idOper`). */
  readonly operationId: string;
  /** Ask Redsys to keep the card (`REQUIRED`): the customer ticked it. The bank always checks it then. */
  readonly saveCard: boolean;
}

/** The customer's bank's check: what our page posts to it, and what the payment ends with. */
export interface CardCheck {
  readonly acsUrl: string;
  readonly creq: string;
  readonly protocolVersion: string;
}

export interface FormPaid {
  readonly kind: 'paid';
  readonly amountCents: Cents;
  readonly authCode?: string;
  /** Redsys's answer, which has the kept card when it was asked for (`keptCardOf`). */
  readonly fields: Readonly<Record<string, string>>;
}

export type FormStart =
  | FormPaid
  | { readonly kind: 'check'; readonly check: CardCheck }
  /** This card can't be paid this way (no 3-D Secure 2): Redsys's page. */
  | { readonly kind: 'bankPage'; readonly why: string }
  | { readonly kind: 'refused'; readonly code: string };

const Check = z.object({
  acsURL: z.url({ protocol: /^https$/u }).max(2048),
  creq: z
    .string()
    .regex(/^[A-Za-z0-9+/_=-]+$/u)
    .max(16_384),
  protocolVersion: z.string().min(1).max(20),
});

function formFields(redsys: RedsysConfig, input: Omit<FormPaymentInput, 'browser' | 'notificationUrl'>): Parameters {
  return {
    ...paymentBase(redsys, input),
    DS_MERCHANT_IDOPER: input.operationId,
    ...(input.saveCard ? cardFields({ kind: 'save' }) : {}),
    DS_MERCHANT_MERCHANTURL: input.merchantUrl,
    DS_MERCHANT_MERCHANTDATA: input.merchantData,
    DS_MERCHANT_PRODUCTDESCRIPTION: plainDescription(input.description),
  };
}

/**
 * Pays with a card typed in our form. The low-value exemption is asked for whenever the terminal lists it, as for a kept
 * card: `REDSYS_LOW_VALUE_EXEMPTION` is only for Redsys's page, which can't ask first. Never when keeping the card.
 * A `RedsysApiError` with `unclear` means it may have been paid.
 */
export async function payWithForm(redsys: RedsysConfig, input: FormPaymentInput): Promise<FormStart> {
  const started = await startCard(redsys, paymentBase(redsys, input), { DS_MERCHANT_IDOPER: input.operationId });
  if (started.kind === 'refused') return { kind: 'refused', code: started.code };
  if (started.kind === 'unready') return { kind: 'bankPage', why: started.why };
  const exempt = !input.saveCard && lowValueExemption(started.exemptions, input.amountCents);
  let answer: Record<string, string>;
  try {
    answer = await restCall(redsys, {
      ...formFields(redsys, input),
      ...(exempt ? { DS_MERCHANT_EXCEP_SCA: 'LWV' } : {}),
      DS_MERCHANT_EMV3DS: authenticationData(started, input.browser, input.notificationUrl),
    });
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear) return { kind: 'refused', code: error.code ?? 'SIS' };
    throw error;
  }
  const answered = readAnswer(answer, input.amountCents);
  switch (answered.kind) {
    case 'paid':
      return { ...answered, fields: answer };
    case 'challenge': {
      const check = Check.safeParse(answered.emv);
      // Nothing is paid until the check ends it, so an odd one only means another way to pay.
      if (!check.success) return { kind: 'bankPage', why: 'a check of an unexpected shape' };
      const { acsURL, creq, protocolVersion } = check.data;
      return { kind: 'check', check: { acsUrl: acsURL, creq, protocolVersion } };
    }
    case 'needsCheck':
      return { kind: 'bankPage', why: '0195' };
    case 'refused':
      return answered;
  }
}

/** Ends a payment after the bank's check, with its answer (`cres`). `unclear` as above. */
export async function finishCheck(
  redsys: RedsysConfig,
  input: Omit<FormPaymentInput, 'browser' | 'notificationUrl'> & {
    readonly protocolVersion: string;
    readonly cres: string;
  },
): Promise<FormPaid | { readonly kind: 'refused'; readonly code: string }> {
  let answer: Record<string, string>;
  try {
    answer = await restCall(redsys, {
      ...formFields(redsys, input),
      DS_MERCHANT_EMV3DS: {
        threeDSInfo: 'ChallengeResponse',
        protocolVersion: input.protocolVersion,
        cres: input.cres,
      },
    });
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear) return { kind: 'refused', code: error.code ?? 'SIS' };
    throw error;
  }
  const answered = readAnswer(answer, input.amountCents);
  switch (answered.kind) {
    case 'paid':
      return { ...answered, fields: answer };
    case 'refused':
      return answered;
    case 'challenge':
    case 'needsCheck':
      return { kind: 'refused', code: '0195' };
  }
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
