import { describe, expect, it } from 'vitest';

import {
  COUNT_DENOMINATIONS,
  countTotal,
  denominationLabel,
  difference,
  differenceLabel,
  differenceOf,
  hasSmallCoins,
  MAX_PIECES,
  NO_COUNTS,
  piecesFor,
  piecesOf,
  rowTotal,
  setPieces,
  stepPieces,
  type Counts,
} from '../src/features/manage/cash/count.ts';

/** The mockup's Barra: 6×50, 10×20, 8×10, 7×5, 9×2, 6×1, 5×0,50, 4×0,20, 2×0,10. */
function barra(): Counts {
  const rows: readonly (readonly [number, number])[] = [
    [5000, 6],
    [2000, 10],
    [1000, 8],
    [500, 7],
    [200, 9],
    [100, 6],
    [50, 5],
    [20, 4],
    [10, 2],
  ];
  return rows.reduce<Counts>((counts, [value, pieces]) => setPieces(counts, value, pieces), NO_COUNTS);
}

describe('the cash count calculator', () => {
  it('has the mockup’s notes and coins, the 100 € note, and the small coins last', () => {
    const values = COUNT_DENOMINATIONS.map((denomination) => denomination.valueCents);
    expect(values).toEqual([10_000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1]);
    expect(COUNT_DENOMINATIONS.filter((denomination) => denomination.small).map((d) => d.valueCents)).toEqual([
      5, 2, 1,
    ]);
    expect(COUNT_DENOMINATIONS.filter((denomination) => denomination.kind === 'note')).toHaveLength(5);
  });

  it('adds up every row', () => {
    expect(countTotal(NO_COUNTS)).toBe(0);
    // 300 + 200 + 80 + 35 + 18 + 6 + 2,50 + 0,80 + 0,20 = 642,50 €
    expect(countTotal(barra())).toBe(64_250);
    const twenty = COUNT_DENOMINATIONS.find((denomination) => denomination.valueCents === 2000);
    if (twenty === undefined) throw new Error('No 20 € note');
    expect(rowTotal(barra(), twenty)).toBe(20_000);
  });

  it('steps a row up and down, never below zero', () => {
    let counts = stepPieces(NO_COUNTS, 500, 1);
    counts = stepPieces(counts, 500, 1);
    expect(piecesOf(counts, 500)).toBe(2);
    counts = stepPieces(stepPieces(stepPieces(counts, 500, -1), 500, -1), 500, -1);
    expect(piecesOf(counts, 500)).toBe(0);
    expect(counts).toEqual({});
  });

  it('clamps what is typed to whole pieces up to the maximum', () => {
    expect(piecesOf(setPieces(NO_COUNTS, 100, 3.7), 100)).toBe(3);
    expect(piecesOf(setPieces(NO_COUNTS, 100, -4), 100)).toBe(0);
    expect(piecesOf(setPieces(NO_COUNTS, 100, 1e9), 100)).toBe(MAX_PIECES);
    expect(piecesOf(setPieces(NO_COUNTS, 100, Number.NaN), 100)).toBe(0);
  });

  it('counts small coins even when their rows are hidden', () => {
    const counts = setPieces(setPieces(NO_COUNTS, 5, 3), 1, 2);
    expect(hasSmallCoins(counts)).toBe(true);
    expect(hasSmallCoins(barra())).toBe(false);
    expect(countTotal(counts)).toBe(17);
  });

  it('reads the difference as even, over or short', () => {
    expect(difference(64_200, 64_200)).toEqual({ kind: 'even' });
    expect(difference(64_250, 64_200)).toEqual({ kind: 'over', amountCents: 50 });
    expect(difference(64_000, 64_200)).toEqual({ kind: 'short', amountCents: 200 });
    expect(differenceOf(-150)).toEqual({ kind: 'short', amountCents: 150 });
    expect(differenceLabel(difference(1, 1))).toBe('Quadra');
    expect(differenceLabel(difference(64_250, 64_200))).toBe('Sobren 0,50 €');
    expect(differenceLabel(difference(64_000, 64_200))).toBe('Falten 2,00 €');
  });

  it('labels notes without decimals and coins with them', () => {
    expect(denominationLabel(5000)).toBe('50 €');
    expect(denominationLabel(100)).toBe('1 €');
    expect(denominationLabel(50)).toBe('0,50 €');
    expect(denominationLabel(5)).toBe('0,05 €');
  });

  it('splits a total into the fewest pieces', () => {
    const counts = piecesFor(18_835);
    expect(countTotal(counts)).toBe(18_835);
    expect(piecesOf(counts, 50)).toBe(0);
    expect(piecesOf(counts, 10_000)).toBe(1);
    expect(piecesOf(counts, 5000)).toBe(1);
    expect(piecesOf(counts, 2000)).toBe(1);
    expect(piecesOf(counts, 1000)).toBe(1);
    expect(piecesOf(counts, 500)).toBe(1);
    expect(piecesOf(counts, 200)).toBe(1);
    expect(piecesOf(counts, 100)).toBe(1);
    expect(piecesOf(counts, 20)).toBe(1);
    expect(piecesOf(counts, 10)).toBe(1);
    expect(piecesOf(counts, 5)).toBe(1);
  });
});
