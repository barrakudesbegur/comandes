import type { Brand } from './brand.ts';

/**
 * Money: an integer number of euro cents, VAT included. It can be negative (a price change of an option, a cash
 * difference), so a field that must not be negative says so in its schema.
 */
export type Cents = Brand<number, 'Cents'>;

export const CURRENCY = 'eur';
export type Currency = typeof CURRENCY;

export function isCents(value: unknown): value is Cents {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Brands an integer as cents. Throws on fractions, NaN and unsafe integers, which would be a bug in the caller. */
export function cents(value: number): Cents {
  if (!isCents(value)) throw new RangeError(`Money must be an integer number of cents, got ${String(value)}`);
  return value;
}

export const ZERO_CENTS: Cents = cents(0);

export function addCents(a: Cents, b: Cents): Cents {
  return cents(a + b);
}

export function subtractCents(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

export function sumCents(values: Iterable<Cents>): Cents {
  let total = 0;
  for (const value of values) total += value;
  return cents(total);
}

/** A unit price times a whole quantity. */
export function multiplyCents(unit: Cents, quantity: number): Cents {
  if (!Number.isSafeInteger(quantity)) throw new RangeError(`A quantity must be an integer, got ${String(quantity)}`);
  return cents(unit * quantity);
}

export function minCents(a: Cents, b: Cents): Cents {
  return a <= b ? a : b;
}

export function maxCents(a: Cents, b: Cents): Cents {
  return a >= b ? a : b;
}

/** The non-breaking space Catalan puts between the amount and the euro sign. */
const NBSP = '\u00a0';

export interface FormatEurOptions {
  /** `always` (default) writes `5,00 €`; `whenNeeded` writes `5 €` and `5,50 €`. */
  readonly decimals?: 'always' | 'whenNeeded';
  /** Leave out the euro sign: `7,50`. */
  readonly symbol?: boolean;
}

/**
 * Formats cents as euros the Catalan way: `7,50 €`, `1.234,50 €`, `-0,50 €`. Matches `Intl.NumberFormat('ca-ES',
 * { style: 'currency', currency: 'EUR' })`, without depending on the device's ICU data (Hermes, old WebViews).
 */
export function formatEur(amount: Cents, options: FormatEurOptions = {}): string {
  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const euros = Math.floor(absolute / 100);
  const rest = absolute % 100;
  const grouped = String(euros).replaceAll(/\B(?=(\d{3})+(?!\d))/gu, '.');
  const showDecimals = options.decimals !== 'whenNeeded' || rest !== 0;
  const number = showDecimals ? `${grouped},${String(rest).padStart(2, '0')}` : grouped;
  const signed = negative ? `-${number}` : number;
  return options.symbol === false ? signed : `${signed}${NBSP}€`;
}

/**
 * Reads an amount a person typed: `7`, `7,5`, `7,50`, `7.50`, `1.234,50`, `7,50 €`. Returns `undefined` for anything
 * else, including negative amounts and more than two decimals.
 */
export function parseEur(input: string): Cents | undefined {
  const cleaned = input.replaceAll(/[\s€]/gu, '');
  if (cleaned === '') return undefined;
  // `1.234,50` or `1234,50`: a comma is the decimal separator and dots group thousands.
  const withComma = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/u.exec(cleaned);
  // `7.50`: a lone dot followed by one or two digits is a decimal point.
  const withDot = /^(\d+)\.(\d{1,2})$/u.exec(cleaned);
  const match = withDot ?? withComma;
  if (match === null) return undefined;
  const euros = Number((match[1] ?? '').replaceAll('.', ''));
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const value = euros * 100 + Number(fraction);
  return isCents(value) ? value : undefined;
}
