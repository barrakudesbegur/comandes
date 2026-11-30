import { describe, expect, it } from 'vitest';

import { applySuggestion, sheetSuggestions, suggestionPicked } from '../src/lib/suggestions.ts';
import { combinat, id, url } from './fixtures.ts';

const gin = id('variant', 1);
const rom = id('variant', 2);
const cola = id('option', 1);
const tonica = id('option', 2);
const redBull = id('option', 3);
const group = id('optionGroup', 1);

/** The fixture's Combinat with the menu's suggestions: «Gintònic», Rom + Coca-Cola, and Rom + Red Bull (sold out). */
const entry = combinat({
  suggestions: [
    { variantId: gin, optionIds: [tonica], label: 'Gintònic', illustration: url('combo-gin-tonica') },
    { variantId: rom, optionIds: [cola], label: 'Rom + Coca-Cola' },
    { variantId: rom, optionIds: [redBull], label: 'Rom + Red Bull' },
  ],
});

describe('the product sheet’s «Suggeriments»', () => {
  it('shows the menu’s suggestions still on sale, best first', () => {
    expect(sheetSuggestions(entry).map((suggestion) => suggestion.label)).toEqual(['Gintònic', 'Rom + Coca-Cola']);
    expect(sheetSuggestions(combinat())).toEqual([]);
  });

  it('picks a whole suggestion at once, and lets go when a pick changes by hand', () => {
    const [gintonic, romCola] = sheetSuggestions(entry);
    if (gintonic === undefined || romCola === undefined) throw new Error('Two suggestions');
    const start = { variantId: gin, picks: { [group]: [cola] } };
    expect(suggestionPicked(entry, start, gintonic)).toBe(false);

    const picked = applySuggestion(entry, start, gintonic);
    expect(picked).toEqual({ variantId: gin, picks: { [group]: [tonica] }, newlyPicked: new Set([tonica]) });
    expect(suggestionPicked(entry, picked, gintonic)).toBe(true);

    const other = applySuggestion(entry, picked, romCola);
    expect(other).toEqual({ variantId: rom, picks: { [group]: [cola] }, newlyPicked: new Set([cola, rom]) });
    expect(suggestionPicked(entry, { ...other, variantId: gin }, romCola)).toBe(false);
  });
});
