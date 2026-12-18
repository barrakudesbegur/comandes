import { describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import { cents, formatEur, parseEur, vatRate } from '@comandes/domain';

import type { Menu } from '../src/api/types.ts';
import { draftOf, newOption, newVariant, toInput, type DraftMessages } from '../src/features/admin/catalog/draft.ts';
import type { Product } from '../src/features/manage/data/types.ts';
import { entryStickers } from '../src/features/manage/menu/model.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import { entryTiles, hiddenFromCustomers, stepChoices, tileLabel } from '../src/features/selling/menu/board.ts';
import { entryCard } from '../src/features/selling/menu/menu-view.ts';

/** A menu entry as the member app reads it. */
type MenuEntry = Menu['entries'][number];

/** Members only (ADR 0019): what customers never see, which members still sell, and how the member app says it. */

// draft.ts reaches React Native through these two; the draft's logic needs neither.
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
}));
vi.mock('../src/features/admin/parts.tsx', () => ({
  moneyText: (amount: number | undefined) =>
    amount === undefined ? '' : formatEur(cents(Math.round(amount)), { symbol: false }),
  readMoney: (text: string) => parseEur(text.trim()),
}));

const messages: DraftMessages = {
  needName: 'name',
  needVariant: 'variant',
  needOption: 'option',
  badPrice: 'price',
  needArt: 'art',
  lineNameNeedsBoth: 'both',
  lineNameTooLong: 'long',
};

const gin = exampleId('variant', 1);
const vermut = exampleId('variant', 2);
const tonica = exampleId('option', 1);
const redBull = exampleId('option', 2);

/** A combinat whose second variant and second option only members sell. */
function combinat(): Product {
  return {
    id: exampleId('product'),
    name: 'Combinat',
    categoryId: exampleId('category'),
    alcohol: true,
    defaultVatRate: vatRate(10),
    customerVisible: true,
    allowNotes: false,
    archived: false,
    variants: [
      { id: gin, name: 'Gin', defaultPriceCents: cents(500) },
      { id: vermut, name: 'Vermut', defaultPriceCents: cents(300), customerVisible: false },
    ],
    optionGroups: [
      {
        id: exampleId('optionGroup', 1),
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { id: tonica, name: 'Tònica', defaultPriceDeltaCents: cents(0) },
          { id: redBull, name: 'Red Bull', defaultPriceDeltaCents: cents(100), customerVisible: false },
        ],
      },
    ],
    combinations: [],
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
  };
}

function inputOf(product: Product) {
  const result = toInput(draftOf(product), messages);
  if ('errors' in result) throw new Error(`Unexpected errors: ${JSON.stringify(result.errors)}`);
  return result.input;
}

describe('the catalog editor’s «Només membres»', () => {
  it('loads it from the variants and options that say customerVisible: false', () => {
    const draft = draftOf(combinat());
    expect(draft.variants.map((variant) => variant.membersOnly)).toStrictEqual([false, true]);
    expect(draft.groups[0]?.options.map((option) => option.membersOnly)).toStrictEqual([false, true]);
  });

  it('saves customerVisible: false for a members-only row, and leaves the key out for the rest', () => {
    const input = inputOf(combinat());
    expect(input.variants[0]).not.toHaveProperty('customerVisible');
    expect(input.variants[1]?.customerVisible).toBe(false);
    expect(input.optionGroups[0]?.options[0]).not.toHaveProperty('customerVisible');
    expect(input.optionGroups[0]?.options[1]?.customerVisible).toBe(false);
  });

  it('keeps it through a save and a reload', () => {
    const saved = inputOf(combinat());
    // The product as the API stores what was saved: only the marks the input sent.
    const marks = (sent: { readonly customerVisible?: boolean } | undefined) =>
      sent?.customerVisible === false ? { customerVisible: false } : {};
    const product = combinat();
    const reloaded: Product = {
      ...product,
      variants: product.variants.map(({ customerVisible: _was, ...variant }, index) => ({
        ...variant,
        ...marks(saved.variants[index]),
      })),
      optionGroups: product.optionGroups.map((group, at) => ({
        ...group,
        options: group.options.map(({ customerVisible: _was, ...option }, index) => ({
          ...option,
          ...marks(saved.optionGroups[at]?.options[index]),
        })),
      })),
    };
    expect(reloaded.variants[1]?.customerVisible).toBe(false);
    expect(reloaded.optionGroups[0]?.options[1]?.customerVisible).toBe(false);
    expect(inputOf(reloaded)).toStrictEqual(saved);
  });

  it('turns off and on with the draft, and new rows start visible', () => {
    const draft = draftOf(combinat());
    const shown = {
      ...draft,
      variants: draft.variants.map((variant) => ({ ...variant, membersOnly: false })),
      groups: draft.groups.map((group) => ({
        ...group,
        options: group.options.map((option) => ({ ...option, membersOnly: option.id === tonica })),
      })),
    };
    const result = toInput(shown, messages);
    if ('errors' in result) throw new Error('Unexpected errors');
    expect(result.input.variants.every((variant) => !('customerVisible' in variant))).toBe(true);
    expect(result.input.optionGroups[0]?.options.map((option) => option.customerVisible)).toStrictEqual([
      false,
      undefined,
    ]);
    expect(newVariant().membersOnly).toBe(false);
    expect(newOption().membersOnly).toBe(false);
  });
});

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name} in the fake menu`);
  return found;
}

describe('the selling screens’ «Només membres»', () => {
  it('marks what customers never see: the entry, the tile’s variant or the option it fixes', () => {
    expect(hiddenFromCustomers({ customerVisible: true })).toBe(false);
    expect(hiddenFromCustomers({ customerVisible: false })).toBe(true);
    expect(hiddenFromCustomers({ customerVisible: true }, { customerVisible: false })).toBe(true);
    expect(hiddenFromCustomers({ customerVisible: true }, {}, { customerVisible: false })).toBe(true);
    expect(hiddenFromCustomers({ customerVisible: true }, {}, {})).toBe(false);
  });

  it('puts the mark on a members-only entry’s tile, and says it to screen readers', () => {
    const [tile] = entryTiles(entry(fakeMenu(), 'Vermut'), 'mix');
    expect(tile?.membersOnly).toBe(true);
    if (tile === undefined) throw new Error('No tile');
    expect(tileLabel(tile, 0)).toContain('només membres');
    const [aigua] = entryTiles(entry(fakeMenu(), 'Aigua'), 'drink');
    expect(aigua?.membersOnly).toBe(false);
    expect(aigua === undefined ? '' : tileLabel(aigua, 0)).not.toContain('només membres');
  });

  it('marks a tile per hidden option, and a second step’s hidden choice only', () => {
    const xarrup = entry(fakeMenu(), 'Xarrup');
    const hiddenRom: MenuEntry = {
      ...xarrup,
      optionGroups: xarrup.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((option) =>
          option.name === 'Rom' ? { ...option, customerVisible: false } : option,
        ),
      })),
    };
    const tiles = entryTiles(hiddenRom, 'mix');
    expect(tiles.filter((tile) => tile.membersOnly).map((tile) => tile.label)).toStrictEqual(['Rom']);

    const combinat = entryTiles(entry(fakeMenu(), 'Combinat'), 'mix');
    expect(combinat.some((tile) => tile.membersOnly)).toBe(false);
    const first = combinat[0];
    if (first === undefined) throw new Error('No tile');
    expect(
      stepChoices(first)
        .filter((choice) => choice.membersOnly)
        .map((choice) => choice.label),
    ).toStrictEqual(['Red Bull']);
  });

  it('gives a members-only entry’s card the «Només membres» sticker', () => {
    const menu = fakeMenu();
    const card = entryCard(entry(menu, 'Vermut'), menu.categories);
    expect(card.tags).toContainEqual(expect.objectContaining({ label: 'Només membres', ink: 'info' }));
    expect(card.accessibilityLabel).toContain('només membres');
    const combinat = entryCard(entry(menu, 'Combinat'), menu.categories);
    expect(combinat.tags.map((tag) => tag.label)).not.toContain('Només membres');
  });
});

describe('the manager’s menu list', () => {
  it('names each members-only variant and option', () => {
    const combinat = entry(fakeMenu(), 'Combinat');
    const labels = entryStickers(combinat).map((sticker) => sticker.label);
    expect(labels).toContain('Només membres: Red Bull');
    expect(labels).not.toContain('Amagat als clients');
  });

  it('says «Amagat als clients» once for a hidden entry, without naming its parts again', () => {
    const combinat = entry(fakeMenu(), 'Combinat');
    const labels = entryStickers({ ...combinat, customerVisible: false }).map((sticker) => sticker.label);
    expect(labels).toContain('Amagat als clients');
    expect(labels.filter((label) => label.startsWith('Només membres'))).toHaveLength(0);
  });
});
