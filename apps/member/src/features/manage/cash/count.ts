import { cents, formatEur, type Cents } from '@comandes/domain';

import { cashStrings } from './strings.ts';

/**
 * The cash count calculator (CloseEvent.dc.html › COUNT CALCULATOR): how many of each note and coin a box holds,
 * what that adds up to, and how it compares with what the box should hold. Free of React Native, so it's unit tested
 * (test/cash-count.test.ts).
 *
 * Denominations: the mockup's 50, 20, 10 and 5 € notes and 2, 1, 0,50, 0,20 and 0,10 € coins, plus:
 * - the 100 € note, because a customer can pay with one and the change float is sometimes handed over in them; the
 *   200 € and 500 € notes are left out, as in the domain's change (nobody pays a bar with them);
 * - the 5, 2 and 1 cent coins, as "small coins": prices go in 10-cent steps, so they only turn up by accident (a
 *   customer emptying a pocket). They're hidden until asked for, but a count that has them still adds them up.
 */
export interface Denomination {
  readonly valueCents: Cents;
  readonly kind: 'note' | 'coin';
  /** The 5, 2 and 1 cent coins, shown only on request. */
  readonly small: boolean;
}

export const COUNT_DENOMINATIONS: readonly Denomination[] = [
  { valueCents: cents(10_000), kind: 'note', small: false },
  { valueCents: cents(5000), kind: 'note', small: false },
  { valueCents: cents(2000), kind: 'note', small: false },
  { valueCents: cents(1000), kind: 'note', small: false },
  { valueCents: cents(500), kind: 'note', small: false },
  { valueCents: cents(200), kind: 'coin', small: false },
  { valueCents: cents(100), kind: 'coin', small: false },
  { valueCents: cents(50), kind: 'coin', small: false },
  { valueCents: cents(20), kind: 'coin', small: false },
  { valueCents: cents(10), kind: 'coin', small: false },
  { valueCents: cents(5), kind: 'coin', small: true },
  { valueCents: cents(2), kind: 'coin', small: true },
  { valueCents: cents(1), kind: 'coin', small: true },
];

/** The most pieces of one kind a row takes: four digits, more than any box holds. */
export const MAX_PIECES = 9999;

/** How many pieces of each denomination, by its value in cents. Missing means none. */
export type Counts = Readonly<Record<string, number>>;

export const NO_COUNTS: Counts = {};

export function piecesOf(counts: Counts, valueCents: number): number {
  return counts[String(valueCents)] ?? 0;
}

/** Sets one row, as a whole number from 0 to `MAX_PIECES`. Anything else (a stray minus, a fraction) is clamped. */
export function setPieces(counts: Counts, valueCents: number, pieces: number): Counts {
  const clean = Number.isFinite(pieces) ? Math.min(MAX_PIECES, Math.max(0, Math.trunc(pieces))) : 0;
  const key = String(valueCents);
  if (clean === 0) {
    const { [key]: _removed, ...rest } = counts;
    return rest;
  }
  return { ...counts, [key]: clean };
}

/** One more (or, with `-1`, one fewer) of a denomination. Never below 0. */
export function stepPieces(counts: Counts, valueCents: number, by: 1 | -1): Counts {
  return setPieces(counts, valueCents, piecesOf(counts, valueCents) + by);
}

/** What one row is worth: pieces × value. */
export function rowTotal(counts: Counts, denomination: Denomination): Cents {
  return cents(piecesOf(counts, denomination.valueCents) * denomination.valueCents);
}

/** What the box holds, adding up every row (small coins included, shown or not). */
export function countTotal(counts: Counts): Cents {
  let total = 0;
  for (const denomination of COUNT_DENOMINATIONS) total += rowTotal(counts, denomination);
  return cents(total);
}

/** Whether the count has any small coins, so the screen shows their rows even if they were hidden. */
export function hasSmallCoins(counts: Counts): boolean {
  return COUNT_DENOMINATIONS.some(
    (denomination) => denomination.small && piecesOf(counts, denomination.valueCents) > 0,
  );
}

export type Difference =
  | { readonly kind: 'even' }
  | { readonly kind: 'over'; readonly amountCents: Cents }
  | { readonly kind: 'short'; readonly amountCents: Cents };

/** counted − expected, read as «Quadra», «Sobren X» or «Falten X». */
export function difference(countedCents: number, expectedCents: number): Difference {
  const delta = countedCents - expectedCents;
  if (delta === 0) return { kind: 'even' };
  return delta > 0 ? { kind: 'over', amountCents: cents(delta) } : { kind: 'short', amountCents: cents(-delta) };
}

/** The same, from a recorded `differenceCents` (counted − expected). */
export function differenceOf(differenceCents: number): Difference {
  return difference(differenceCents, 0);
}

export function differenceLabel(value: Difference): string {
  switch (value.kind) {
    case 'even':
      return cashStrings.even;
    case 'over':
      return cashStrings.over(value.amountCents);
    case 'short':
      return cashStrings.short(value.amountCents);
  }
}

/** «50 €», «2 €», «0,50 €», «0,05 €»: notes and whole euros without decimals, as on the notes themselves. */
export function denominationLabel(valueCents: number): string {
  return formatEur(cents(valueCents), { decimals: 'whenNeeded' });
}

/** The pieces of a total, from the largest note down: for a count started from a typed amount. */
export function piecesFor(totalCents: number): Counts {
  let left = Math.max(0, Math.trunc(totalCents));
  let counts: Counts = NO_COUNTS;
  for (const denomination of COUNT_DENOMINATIONS) {
    const pieces = Math.floor(left / denomination.valueCents);
    if (pieces > 0) {
      counts = setPieces(counts, denomination.valueCents, pieces);
      left -= pieces * denomination.valueCents;
    }
  }
  return counts;
}
