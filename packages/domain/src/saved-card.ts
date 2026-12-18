import type { Cents } from './money.ts';

/**
 * A kept card (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards): a customer who paid by card on
 * Redsys's page and asked to keep it pays their later orders at the event with one tap. Redsys keeps the card and
 * hands comandes a reference; comandes keeps the reference and what the customer needs to recognise the card. The
 * rules that don't need Redsys: how the bank's fields read, when a card is past its date, and when the low-value
 * exemption may be asked for.
 */

export const CARD_BRANDS = ['visa', 'mastercard', 'amex', 'diners', 'jcb', 'unionpay'] as const;
export type CardBrand = (typeof CARD_BRANDS)[number];

/**
 * Redsys's card brand codes (`Ds_Card_Brand`, parameters page: «No se debe hacer una validación cerrada sobre estos
 * valores»): 1 Visa, 2 Mastercard, 6 Diners, 8 Amex, 9 JCB, 22 UnionPay. Any other is no brand.
 */
const BRAND_CODES: Readonly<Record<string, CardBrand>> = {
  '1': 'visa',
  '2': 'mastercard',
  '6': 'diners',
  '8': 'amex',
  '9': 'jcb',
  '22': 'unionpay',
};

export function cardBrand(code: string | undefined): CardBrand | undefined {
  if (code === undefined) return undefined;
  return BRAND_CODES[String(Number(code.trim()))];
}

/** A card's expiry as Redsys sends it (`Ds_ExpiryDate`, `YYMM`) as `YYYY-MM`, or `undefined` when it isn't one. */
export function cardExpiry(yymm: string | undefined): string | undefined {
  const match = /^(\d{2})(0[1-9]|1[0-2])$/u.exec(yymm?.trim() ?? '');
  if (match === null) return undefined;
  const [, year, month] = match;
  return `20${year ?? ''}-${month ?? ''}`;
}

/** Whether a card is past its last month (`YYYY-MM`) at `nowMs`: it works until that month ends, in UTC. */
export function cardExpired(expiry: string, nowMs: number): boolean {
  const match = /^(\d{4})-(\d{2})$/u.exec(expiry);
  if (match === null) return true;
  const year = Number(match[1]);
  const month = Number(match[2]);
  // Day 1 of the month after, 00:00 UTC.
  return nowMs >= Date.UTC(year, month, 1);
}

/**
 * The last four digits to show: Redsys's `Ds_Card_Last4` when it's there (a card paid through a wallet's token, whose
 * number isn't the card's), else the end of the masked number (`454881******0003`), else none.
 */
export function cardLast4(masked: string | undefined, last4: string | undefined): string | undefined {
  if (last4 !== undefined && /^\d{4}$/u.test(last4.trim())) return last4.trim();
  const end = /(\d{4})$/u.exec(masked?.trim() ?? '');
  return end?.[1];
}

/** The most the low-value exemption covers (PSD2 RTS art. 16; Redsys's REST manual p.35): 30 €. */
export const LOW_VALUE_MAX_CENTS = 3000;

/**
 * Whether to ask for the low-value exemption (`LWV`): the terminal allows it (Redsys's `Ds_Excep_SCA`, a list such as
 * `LWV;TRA[30.0];COR`) and the amount is at most 30 €. The customer's bank may still refuse it and ask for its check.
 */
export function lowValueExemption(allowed: string | undefined, amountCents: Cents): boolean {
  if (amountCents > LOW_VALUE_MAX_CENTS) return false;
  return (allowed ?? '').split(/[;,]/u).some((item) => item.trim().toUpperCase() === 'LWV');
}
