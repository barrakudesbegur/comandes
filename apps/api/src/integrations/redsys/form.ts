import { type Cents, LOW_VALUE_MAX_CENTS } from '@comandes/domain';

import type { RedsysConfig } from '../../env.ts';
import { encodeParameters, keyFor, sign } from './signature.ts';

/**
 * The signed form of one Redsys try (ADR 0017): what comandes' page posts to Redsys's `realizarPago` (or the local
 * fake's). No network: the customer's browser sends it. Fields from Redsys's parameters page
 * (pagosonline.redsys.es › Parámetros de entrada y salida).
 */

export interface FormInput {
  /** The try's order number (`Ds_Merchant_Order`). */
  readonly order: string;
  readonly amountCents: Cents;
  /** What Redsys's page shows: the event and the order. */
  readonly description: string;
  /** Echoed back in the notification: the payment's id. */
  readonly merchantData: string;
  readonly urlOk: string;
  readonly urlKo: string;
  /** Where the notification goes. */
  readonly merchantUrl: string;
  /**
   * Bizum only (`DS_MERCHANT_PAYMETHODS` `z`): the page opens straight on Bizum. Left out, the page offers every method
   * the terminal has, Bizum among them.
   */
  readonly bizum?: {
    /** The customer's mobile (E.164), filled in on Bizum's page. */
    readonly phone?: string;
    /** Bizum's own confirmation of a request to pay it asked to back up (`BIZ00233`): `Ds_Bizum_IdOper`. */
    readonly idOper?: string;
  };
  /** A kept card's part (Redsys's pay-by-reference): keep the card paid with, or pay with one kept. */
  readonly card?: CardForm;
}

/**
 * Kept cards on the form (Redsys › Tokenización CIT, «Opción 1. Integración gestionada por Redsys»):
 * - `save`: the first payment asks Redsys for a reference (`IDENTIFIER` `REQUIRED`) as a stored credential's first use
 *   (`COF_INI` `S`, `COF_TYPE` `C`, «otras»: a one-click payment). Redsys makes the customer's bank check it (SCA).
 * - `use`: a payment with the reference. Redsys's page then shows no card form, only the bank's check.
 */
export type CardForm =
  | { readonly kind: 'save' }
  | { readonly kind: 'use'; readonly reference: string; readonly cofTxnid?: string | undefined };

/** The kept card's fields, on the form and over REST. */
export function cardFields(card: CardForm | undefined): Record<string, string> {
  if (card === undefined) return {};
  if (card.kind === 'save') {
    return { DS_MERCHANT_IDENTIFIER: 'REQUIRED', DS_MERCHANT_COF_INI: 'S', DS_MERCHANT_COF_TYPE: 'C' };
  }
  return {
    DS_MERCHANT_IDENTIFIER: card.reference,
    DS_MERCHANT_COF_INI: 'N',
    DS_MERCHANT_COF_TYPE: 'C',
    ...(card.cofTxnid === undefined ? {} : { DS_MERCHANT_COF_TXNID: card.cofTxnid }),
  };
}

/**
 * Whether the form asks for the low-value exemption (`LWV`): the customer's bank may then skip its check. Redsys asks it
 * within 3-D Secure, so a bank that refuses shows its check there and then, and the payment goes on (Sabadell ›
 * Solicitudes de exención a SCA). Only for a payment of 30 € or less that doesn't touch a kept card:
 * - keeping a card always gets the check, exemption or not (sis-t, 23 Dec);
 * - a payment with a kept card is here because its bank already asked for the check;
 * - Bizum is confirmed in the customer's bank app, whatever the form says.
 */
export function asksLowValue(
  redsys: Pick<RedsysConfig, 'lowValueExemption'>,
  input: Pick<FormInput, 'amountCents' | 'bizum' | 'card'>,
): boolean {
  return (
    redsys.lowValueExemption &&
    input.bizum === undefined &&
    input.card === undefined &&
    input.amountCents <= LOW_VALUE_MAX_CENTS
  );
}

export interface RedsysForm {
  /** Where the form posts: Redsys's `realizarPago`, or the local fake's page. */
  readonly action: string;
  readonly fields: {
    readonly Ds_SignatureVersion: string;
    readonly Ds_MerchantParameters: string;
    readonly Ds_Signature: string;
  };
}

/** Redsys's language codes: 3 is Catalan (Redsys's 2016 migration guide, p.41). */
export const CATALAN = '3';
/** Euros, ISO 4217's number. */
export const EURO = '978';
const MAX_DESCRIPTION = 125;
/**
 * What Redsys's page shows: plain ASCII letters, digits and a few signs, at most 125 (Redsys advises against accents,
 * `ñ` and `ç`). The `·` between the event and the order becomes `-`.
 */
export function plainDescription(text: string): string {
  const plain = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('·', '-')
    .replace(/[^A-Za-z0-9 .,:;()/-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_DESCRIPTION)
    .trim();
  return plain === '' ? 'Barrakudes' : plain;
}

/** The signed form for one try. Its JSON's keys and values are strings, as Redsys's examples send them. */
export async function signedForm(redsys: RedsysConfig, action: string, input: FormInput): Promise<RedsysForm> {
  checkAmount(input.amountCents);
  const version = redsys.signatureVersion;
  const parameters = {
    DS_MERCHANT_AMOUNT: String(input.amountCents),
    DS_MERCHANT_ORDER: input.order,
    DS_MERCHANT_MERCHANTCODE: redsys.merchantCode,
    DS_MERCHANT_CURRENCY: EURO,
    DS_MERCHANT_TRANSACTIONTYPE: '0',
    DS_MERCHANT_TERMINAL: redsys.terminal,
    DS_MERCHANT_MERCHANTURL: input.merchantUrl,
    DS_MERCHANT_URLOK: input.urlOk,
    DS_MERCHANT_URLKO: input.urlKo,
    DS_MERCHANT_CONSUMERLANGUAGE: CATALAN,
    DS_MERCHANT_PRODUCTDESCRIPTION: plainDescription(input.description),
    DS_MERCHANT_MERCHANTDATA: input.merchantData,
    ...(input.bizum === undefined ? {} : { DS_MERCHANT_PAYMETHODS: 'z' }),
    ...(input.bizum?.phone === undefined ? {} : { DS_MERCHANT_BIZUM_MOBILENUMBER: input.bizum.phone }),
    ...(input.bizum?.idOper === undefined ? {} : { DS_MERCHANT_BIZUM_IDOPER: input.bizum.idOper }),
    ...(input.bizum === undefined ? cardFields(input.card) : {}),
    ...(asksLowValue(redsys, input) ? { DS_MERCHANT_EXCEP_SCA: 'LWV' } : {}),
  };
  const merchantParameters = encodeParameters(version, parameters);
  return {
    action,
    fields: {
      Ds_SignatureVersion: version,
      Ds_MerchantParameters: merchantParameters,
      Ds_Signature: await sign(version, keyFor(redsys, version), input.order, merchantParameters),
    },
  };
}

function checkAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`A Redsys amount must be a positive whole number of cents, got ${String(amountCents)}`);
  }
}
