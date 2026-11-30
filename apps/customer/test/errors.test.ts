import { describe, expect, it } from 'vitest';

import { ApiProblem } from '../src/lib/api/index.ts';
import { errorMessage } from '../src/lib/errors.ts';
import { id } from './fixtures.ts';

const refresc = id('menuEntry', 5);
const nesteaCan = id('variant', 21);
const nesteaMixer = id('option', 4);
const names = new Map<string, string>([
  [refresc, 'Refresc'],
  [nesteaCan, 'Nestea'],
  [nesteaMixer, 'Nestea'],
]);
const nameOf = (key: string) => names.get(key);

const problem = (code: 'soldOut' | 'optionSoldOut', data: Record<string, unknown>) =>
  new ApiProblem(409, code, 'Sold out', { code, status: 409, title: 'Sold out', menuEntryId: refresc, ...data });

describe('the toast for an order refused for stock', () => {
  it('names the variant whose stock item ran out', () => {
    const gone = problem('soldOut', { variantId: nesteaCan, remaining: 0, requested: 1 });
    expect(errorMessage(gone, nameOf)).toBe('Ja no queda Nestea');
    const few = problem('soldOut', { variantId: nesteaCan, remaining: 1, requested: 2 });
    expect(errorMessage(few, nameOf)).toBe('Nestea: només en queda 1');
  });

  it('names the option, with how many are left when the stock item says', () => {
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer, remaining: 0 }), nameOf)).toBe(
      'Ja no queda Nestea',
    );
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer, remaining: 2 }), nameOf)).toBe(
      'Nestea: només en queden 2',
    );
    // Sold out by hand: no count.
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer }), nameOf)).toBe('Ja no queda Nestea');
  });

  it('keeps the entry-level words when the variant or option is unknown', () => {
    expect(errorMessage(problem('soldOut', { remaining: 0, requested: 1 }), nameOf)).toBe("Refresc s'ha esgotat");
    expect(errorMessage(problem('soldOut', { remaining: 3, requested: 4 }), nameOf)).toBe('Refresc: només en queden 3');
    expect(errorMessage(problem('optionSoldOut', { optionId: id('option', 9) }), nameOf)).toBe(
      "Refresc: una opció s'ha esgotat",
    );
    expect(errorMessage(problem('soldOut', { variantId: nesteaCan, remaining: 0, requested: 1 }))).toBe(
      "Un producte s'ha esgotat",
    );
  });
});
