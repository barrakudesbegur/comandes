import type { Brand } from './brand.ts';
import { type Cents, cents, sumCents } from './money.ts';

/**
 * A VAT rate as a percentage, e.g. `10` or `21`, with at most two decimals. Prices include VAT, so the rate is only
 * used to split a total into its base and its VAT. Every order line stores its rate (ADR 0008).
 */
export type VatRate = Brand<number, 'VatRate'>;

export function isVatRate(value: unknown): value is VatRate {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-9
  );
}

export function vatRate(value: number): VatRate {
  if (!isVatRate(value)) throw new RangeError(`A VAT rate is a percentage from 0 to 100, got ${String(value)}`);
  return value;
}

/** Drinks and food for consumption on site (LIVA art. 91). The gestor confirms per event; set per menu entry. */
export const DEFAULT_VAT_RATE: VatRate = vatRate(10);

/** Splits a VAT-included amount into base and VAT. The base is rounded to the nearest cent, half away from zero. */
export function splitVat(gross: Cents, rate: VatRate): { readonly baseCents: Cents; readonly vatCents: Cents } {
  const basisPoints = Math.round(rate * 100);
  const absolute = Math.abs(gross);
  const base = Math.round((absolute * 10_000) / (10_000 + basisPoints));
  const signedBase = gross < 0 ? -base : base;
  return { baseCents: cents(signedBase), vatCents: cents(gross - signedBase) };
}

export interface VatBreakdownRow {
  readonly vatRate: VatRate;
  readonly grossCents: Cents;
  readonly baseCents: Cents;
  readonly vatCents: Cents;
}

/**
 * The VAT breakdown of some amounts: one row per rate, lowest rate first. Each rate's VAT is worked out on that rate's
 * total, as a simplified invoice would, so the rows add up exactly to the gross total.
 */
export function vatBreakdown(
  amounts: Iterable<{ readonly totalCents: Cents; readonly vatRate: VatRate }>,
): readonly VatBreakdownRow[] {
  const byRate = new Map<number, Cents[]>();
  for (const { totalCents, vatRate: rate } of amounts) {
    const list = byRate.get(rate) ?? [];
    list.push(totalCents);
    byRate.set(rate, list);
  }
  return [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, totals]) => {
      const rateValue = vatRate(rate);
      const grossCents = sumCents(totals);
      return { vatRate: rateValue, grossCents, ...splitVat(grossCents, rateValue) };
    });
}
