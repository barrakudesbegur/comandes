import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { billsFor, billsNote, billsTotal, NO_BILLS, withPiece } from '../src/lib/bills.ts';

/** Amounts are written with a no-break space before «€», as the app shows them. */
const nb = (text: string): string => text.replaceAll(' €', '\u00a0€');

describe('«Amb què pagaràs?»', () => {
  it('adds up the notes and coins picked', () => {
    let bills = withPiece(NO_BILLS, cents(2000), 1);
    bills = withPiece(bills, cents(2000), 1);
    bills = withPiece(bills, cents(50), 1);
    expect(billsTotal(bills)).toBe(4050);
    expect(billsTotal(withPiece(bills, cents(2000), -1))).toBe(2050);
    expect(withPiece(NO_BILLS, cents(500), -1)).toEqual({});
  });

  it('says the change, what’s missing, or that it’s exact', () => {
    expect(billsNote(cents(4000), cents(3250))).toBe(nb('Portes 40 €: et tornem 7,50 €'));
    expect(billsNote(cents(3000), cents(3250))).toBe(nb('Falten 2,50 €'));
    expect(billsNote(cents(3250), cents(3250))).toBe('Just, sense canvi');
    expect(billsNote(cents(0), cents(3250))).toBe('');
  });

  it('shows a total said earlier as the fewest pieces', () => {
    expect(billsFor(cents(4050))).toEqual({ 2000: 2, 50: 1 });
    expect(billsFor(cents(1325))).toEqual({});
    expect(billsFor(undefined)).toEqual({});
  });
});
