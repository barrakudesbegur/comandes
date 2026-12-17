import { type Cents, cents } from './money.ts';

/** Euro notes and coins, largest first. The 500 € note is left out: nobody pays a bar with one. */
export const EURO_DENOMINATIONS: readonly { readonly valueCents: Cents; readonly kind: 'note' | 'coin' }[] = [
  { valueCents: cents(20_000), kind: 'note' },
  { valueCents: cents(10_000), kind: 'note' },
  { valueCents: cents(5000), kind: 'note' },
  { valueCents: cents(2000), kind: 'note' },
  { valueCents: cents(1000), kind: 'note' },
  { valueCents: cents(500), kind: 'note' },
  { valueCents: cents(200), kind: 'coin' },
  { valueCents: cents(100), kind: 'coin' },
  { valueCents: cents(50), kind: 'coin' },
  { valueCents: cents(20), kind: 'coin' },
  { valueCents: cents(10), kind: 'coin' },
  { valueCents: cents(5), kind: 'coin' },
  { valueCents: cents(2), kind: 'coin' },
  { valueCents: cents(1), kind: 'coin' },
];

export interface ChangePiece {
  readonly valueCents: Cents;
  readonly kind: 'note' | 'coin';
  readonly count: number;
}

export interface Change {
  readonly changeCents: Cents;
  /** Which notes and coins to hand back, largest first, in the fewest pieces. */
  readonly pieces: readonly ChangePiece[];
}

/**
 * The change for a cash payment and which notes and coins make it up. The euro's denominations are a canonical
 * system, so taking the largest piece that fits each time gives the fewest pieces.
 * Returns `undefined` when less than the amount was tendered.
 */
export function calculateChange(amountCents: Cents, tenderedCents: Cents): Change | undefined {
  if (tenderedCents < amountCents) return undefined;
  let left = tenderedCents - amountCents;
  const pieces: ChangePiece[] = [];
  for (const { valueCents, kind } of EURO_DENOMINATIONS) {
    const count = Math.floor(left / valueCents);
    if (count > 0) {
      pieces.push({ valueCents, kind, count });
      left -= count * valueCents;
    }
  }
  return { changeCents: cents(tenderedCents - amountCents), pieces };
}

/** The quick buttons for what the customer hands over: the exact amount, then each note that covers it (5, 10, 20, 50 €). */
export function quickTenders(amountCents: Cents): readonly Cents[] {
  const notes = [500, 1000, 2000, 5000].map((value) => cents(value)).filter((value) => value > amountCents);
  return [amountCents, ...notes];
}

/** The notes people pay a bar with. A 5 € note is left out: with one, the change is coins any member has. */
const WALLET_NOTES = [1000, 2000, 5000] as const;

/**
 * What a customer who pays cash at handover is likely to pay with, besides the exact amount: one note or two that cover
 * it, with neither to spare (22 € → 30, 40 or 50). At most three, smallest first; none above 100 €, where the member
 * asks.
 */
export function likelyCash(amountCents: Cents): readonly Cents[] {
  const sums = new Set<number>();
  for (const note of WALLET_NOTES) {
    if (note > amountCents) sums.add(note);
    for (const other of WALLET_NOTES) {
      const sum = note + other;
      if (other <= note && sum > amountCents && note <= amountCents && other <= amountCents) sums.add(sum);
    }
  }
  return [...sums]
    .sort((a, b) => a - b)
    .slice(0, 3)
    .map((value) => cents(value));
}
