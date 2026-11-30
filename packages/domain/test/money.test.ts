import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  addCents,
  cents,
  DEFAULT_VAT_RATE,
  formatEur,
  isCents,
  isVatRate,
  multiplyCents,
  parseEur,
  splitVat,
  sumCents,
  vatBreakdown,
  vatRate,
} from '../src/index.ts';

describe('cents', () => {
  it('are whole, safe numbers', () => {
    expect(isCents(750)).toBe(true);
    expect(isCents(-20)).toBe(true);
    expect(isCents(7.5)).toBe(false);
    expect(isCents(Number.NaN)).toBe(false);
    expect(isCents(2 ** 60)).toBe(false);
    expect(isCents('750')).toBe(false);
    expect(() => cents(0.1)).toThrow(RangeError);
  });

  it('add, sum and multiply exactly', () => {
    expect(addCents(cents(10), cents(20))).toBe(30);
    expect(sumCents([cents(1), cents(2), cents(3)])).toBe(6);
    expect(sumCents([])).toBe(0);
    expect(multiplyCents(cents(350), 3)).toBe(1050);
    expect(() => multiplyCents(cents(350), 1.5)).toThrow(RangeError);
  });
});

describe('formatEur', () => {
  const intl = new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' });

  it('writes euros the Catalan way', () => {
    expect(formatEur(cents(750))).toBe('7,50\u00a0€');
    expect(formatEur(cents(5))).toBe('0,05\u00a0€');
    expect(formatEur(cents(123_450))).toBe('1.234,50\u00a0€');
    expect(formatEur(cents(-50))).toBe('-0,50\u00a0€');
    expect(formatEur(cents(0))).toBe('0,00\u00a0€');
  });

  it('can leave out zero cents and the symbol', () => {
    expect(formatEur(cents(500), { decimals: 'whenNeeded' })).toBe('5\u00a0€');
    expect(formatEur(cents(550), { decimals: 'whenNeeded' })).toBe('5,50\u00a0€');
    expect(formatEur(cents(750), { symbol: false })).toBe('7,50');
  });

  it('matches Intl’s ca-ES currency format for any amount', () => {
    fc.assert(
      fc.property(fc.integer({ min: -100_000_000, max: 100_000_000 }), (value) => {
        expect(formatEur(cents(value))).toBe(intl.format(value / 100));
      }),
    );
  });
});

describe('parseEur', () => {
  it('reads what people type', () => {
    expect(parseEur('7')).toBe(700);
    expect(parseEur('7,5')).toBe(750);
    expect(parseEur('7,50')).toBe(750);
    expect(parseEur('7.50')).toBe(750);
    expect(parseEur('0,05')).toBe(5);
    expect(parseEur('1.234,50')).toBe(123_450);
    expect(parseEur('1.234')).toBe(123_400);
    expect(parseEur('7,50 €')).toBe(750);
    expect(parseEur(' 20 ')).toBe(2000);
  });

  it('refuses anything else', () => {
    for (const input of ['', '€', '-5', '7,505', '7,5,0', 'abc', '1.23.4', '7.']) {
      expect(parseEur(input)).toBeUndefined();
    }
  });

  it('reads back what formatEur writes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000 }), (value) => {
        expect(parseEur(formatEur(cents(value)))).toBe(value);
      }),
    );
  });
});

describe('VAT', () => {
  it('is a percentage with at most two decimals', () => {
    expect(isVatRate(10)).toBe(true);
    expect(isVatRate(21)).toBe(true);
    expect(isVatRate(5.5)).toBe(true);
    expect(isVatRate(0)).toBe(true);
    expect(isVatRate(10.005)).toBe(false);
    expect(isVatRate(-1)).toBe(false);
    expect(isVatRate(101)).toBe(false);
    expect(DEFAULT_VAT_RATE).toBe(10);
  });

  it('splits a VAT-included price into base and VAT', () => {
    expect(splitVat(cents(1100), vatRate(10))).toEqual({ baseCents: 1000, vatCents: 100 });
    expect(splitVat(cents(300), vatRate(10))).toEqual({ baseCents: 273, vatCents: 27 });
    expect(splitVat(cents(121), vatRate(21))).toEqual({ baseCents: 100, vatCents: 21 });
    expect(splitVat(cents(-300), vatRate(10))).toEqual({ baseCents: -273, vatCents: -27 });
    expect(splitVat(cents(500), vatRate(0))).toEqual({ baseCents: 500, vatCents: 0 });
  });

  it('breaks totals down per rate, adding up exactly', () => {
    const rows = vatBreakdown([
      { totalCents: cents(300), vatRate: vatRate(21) },
      { totalCents: cents(300), vatRate: vatRate(10) },
      { totalCents: cents(300), vatRate: vatRate(10) },
    ]);
    expect(rows).toEqual([
      { vatRate: 10, grossCents: 600, baseCents: 545, vatCents: 55 },
      { vatRate: 21, grossCents: 300, baseCents: 248, vatCents: 52 },
    ]);
    fc.assert(
      fc.property(
        fc.array(fc.record({ totalCents: fc.integer({ min: 0, max: 100_000 }), rate: fc.constantFrom(0, 4, 10, 21) })),
        (items) => {
          const breakdown = vatBreakdown(
            items.map((item) => ({ totalCents: cents(item.totalCents), vatRate: vatRate(item.rate) })),
          );
          const gross = items.reduce((total, item) => total + item.totalCents, 0);
          expect(breakdown.reduce((total, row) => total + row.baseCents + row.vatCents, 0)).toBe(gross);
        },
      ),
    );
  });
});
