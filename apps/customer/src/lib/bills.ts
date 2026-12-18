import { type Cents, cents, changeToBring, sumCents } from '@comandes/domain';

import { eur } from './format.ts';

/**
 * «Amb què pagaràs?» (the user, 18 Dec): the notes and coins a customer paying cash will hand over, picked one by one,
 * so the member comes with the change. Only their total is sent (`cashCents`): the member needs the change, not the
 * notes. Pure, so it's tested on its own.
 */
export const NOTES: readonly Cents[] = [500, 1000, 2000, 5000].map((value) => cents(value));
export const COINS: readonly Cents[] = [50, 100, 200].map((value) => cents(value));
const PIECES: readonly Cents[] = [...NOTES, ...COINS];

/** How many of each piece, by its value in cents. */
export type Bills = Readonly<Record<number, number>>;

export const NO_BILLS: Bills = {};

/** The most of one piece anybody hands over. */
export const MAX_OF_ONE = 20;

export function billsTotal(bills: Bills): Cents {
  return sumCents(PIECES.map((piece) => cents(piece * (bills[piece] ?? 0))));
}

/** One more, or one less, of a piece; never below none nor above `MAX_OF_ONE`. */
export function withPiece(bills: Bills, piece: Cents, delta: 1 | -1): Bills {
  const next = Math.min(MAX_OF_ONE, Math.max(0, (bills[piece] ?? 0) + delta));
  const { [piece]: _old, ...rest } = bills;
  return next === 0 ? rest : { ...rest, [piece]: next };
}

/**
 * The pieces a total said earlier is most likely made of, largest first: what the picker shows again on the order's
 * page, or after a reload. Undefined for a total no mix of these pieces makes.
 */
export function billsFor(total: Cents | undefined): Bills {
  if (total === undefined) return NO_BILLS;
  let left: number = total;
  const bills: Record<number, number> = {};
  for (const piece of [...PIECES].sort((a, b) => b - a)) {
    const count = Math.floor(left / piece);
    if (count > 0) {
      bills[piece] = count;
      left -= count * piece;
    }
  }
  return left === 0 ? bills : NO_BILLS;
}

/** A piece's name: «20 €», «0,50 €». */
export function pieceLabel(piece: Cents): string {
  return eur(piece).replace(',00', '');
}

/** What the line under the picker says: what they bring, and the change, or what's missing. Empty with nothing. */
export function billsNote(total: Cents, owedCents: Cents): string {
  if (total === 0) return '';
  const change = changeToBring({ method: 'cash', cashCents: total }, owedCents);
  if (change === undefined) return `Falten ${eur(cents(owedCents - total))}`;
  if (change === 0) return 'Just, sense canvi';
  return `Portes ${pieceLabel(total)}: et tornem ${eur(change)}`;
}
