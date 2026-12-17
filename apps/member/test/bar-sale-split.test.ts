import { describe, expect, it } from 'vitest';

import { cents, isTableId, type MenuEntry, type MenuEntryId, type TableId } from '@comandes/domain';

import type { Menu } from '@/api';
import { chooseAll, hasLater, splitLines, splitSale, startsAs } from '@/features/bar/sale-split';
import type { CartLine } from '@/features/selling/cart/cart';
import { saleHandoff } from '@/features/selling/charge/sale';
import { fakeMenu } from '@/features/selling/fake/fake-menu';

/** «Venda», split between what's handed over now and what comes later (screens.md › Counter sale). */

const menu: Menu = fakeMenu();
const entryOf = (id: MenuEntryId): MenuEntry | undefined => menu.entries.find((entry) => entry.id === id);

function entryIn(tone: string): MenuEntry {
  const category = menu.categories.find((candidate) => candidate.tone === tone);
  const entry = menu.entries.find((candidate) => candidate.categoryId === category?.id);
  if (entry === undefined) throw new Error(`No entry in ${tone}`);
  return entry;
}

function lineOf(entry: MenuEntry): CartLine {
  const variant = entry.variants[0];
  if (variant === undefined) throw new Error('No variant');
  return {
    kind: 'menuEntry',
    key: entry.id,
    menuEntryId: entry.id,
    variantId: variant.id,
    optionIds: [],
    quantity: 1,
    lineName: { one: entry.name, other: entry.name },
    detail: '',
    unitCents: variant.priceCents,
    alcohol: entry.alcohol,
  };
}

function tableId(value: string): TableId {
  if (!isTableId(value)) throw new Error(value);
  return value;
}

const drink = lineOf(entryIn('drink'));
const food = lineOf(entryIn('food'));
const amount: CartLine = {
  kind: 'customAmount',
  key: 'custom',
  description: 'Got',
  amountCents: cents(100),
  quantity: 1,
};
const B3 = { kind: 'table', tableId: tableId('b3b3b'), label: 'B3' } as const;

const split = (lines: readonly CartLine[], choices = {}) => splitLines(lines, choices, entryOf, menu.categories);

describe('a sale at the counter', () => {
  it('starts food as later and the rest as now', () => {
    expect(startsAs(drink, entryOf, menu.categories)).toBe('now');
    expect(startsAs(food, entryOf, menu.categories)).toBe('later');
    expect(startsAs(amount, entryOf, menu.categories)).toBe('now');
    expect(startsAs(food, undefined, menu.categories)).toBe('now'); // The menu isn't here yet: nothing to sell either.
  });

  it('of drinks alone is on the spot, with nothing to ask', () => {
    const lines = split([drink, amount]);
    expect(hasLater(lines)).toBe(false);
    expect(splitSale(lines, undefined)).toEqual({ ok: true, handover: { kind: 'onTheSpot' }, handOverNow: [] });
  });

  it('of drinks and food hands the drinks over now, and asks where the food goes', () => {
    const lines = split([drink, food]);
    expect(splitSale(lines, undefined)).toEqual({ ok: false });
    expect(splitSale(lines, B3)).toEqual({
      ok: true,
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'b3b3b' } },
      handOverNow: [drink.key],
    });
    expect(splitSale(lines, { kind: 'pickup' })).toEqual({
      ok: true,
      handover: { kind: 'pickup' },
      handOverNow: [drink.key],
    });
    expect(splitSale(lines, { kind: 'place', place: '  ' })).toEqual({ ok: false });
  });

  it('goes all now or all later in one tap, but for an amount typed in', () => {
    const lines = split([drink, food, amount]);
    const now = split([drink, food, amount], chooseAll(lines, 'now'));
    expect(splitSale(now, B3)).toMatchObject({ handover: { kind: 'onTheSpot' } });
    const later = split([drink, food, amount], chooseAll(lines, 'later'));
    expect(later.map((line) => line.when)).toEqual(['later', 'later', 'now']);
    expect(splitSale(later, B3)).toMatchObject({ handover: { kind: 'delivery' }, handOverNow: ['custom'] });
  });

  it('keeps what the member said for a line, whatever it is', () => {
    expect(split([drink, food], { [drink.key]: 'later', [food.key]: 'now' }).map((line) => line.when)).toEqual([
      'later',
      'now',
    ]);
  });
});

describe('what to tell the customer once it’s charged', () => {
  it('is their table, or the number they’ll be called by; nothing on the spot', () => {
    const table = {
      kind: 'delivery',
      destination: { kind: 'table', tableId: tableId('b3b3b'), tableLabel: 'B3' },
    } as const;
    expect(saleHandoff({ handover: table, number: 47 })).toEqual({
      label: 'Taula B3',
      detail: "L'hi portem · comanda 47",
    });
    expect(saleHandoff({ handover: { kind: 'pickup' }, number: 47 })?.label).toBe('Comanda 47');
    expect(saleHandoff({ handover: { kind: 'onTheSpot' } })).toBeUndefined();
    expect(saleHandoff(undefined)).toBeUndefined();
  });
});
