import { describe, expect, it } from 'vitest';

import {
  isSuggestionPicked,
  MAX_SUGGESTIONS,
  type OptionId,
  type PickCount,
  pickKey,
  type SuggestableEntry,
  suggestCombinations,
  SUGGESTION_MIN_ORDERS,
  wholePick,
} from '../src/index.ts';
import { id } from './fixtures.ts';

/** A line name with no plural of its own: enough for labels, which use the singular. */
function same(one: string) {
  return { one, other: one };
}

// The Quina's Combinat: one variant, «Alcohol» (1 of 5) and «Amb què?» (1 of 6).
const variant = id('variant');
const ginebra = id('option');
const ron = id('option');
const vodka = id('option');
const whisky = id('option');
const jager = id('option');
const cola = id('option');
const zero = id('option');
const taronja = id('option');
const llimona = id('option');
const tonica = id('option');
const redBull = id('option');

const NAMES = new Map<OptionId, string>([
  [ginebra, 'Ginebra'],
  [ron, 'Ron'],
  [vodka, 'Vodka'],
  [whisky, 'Whisky'],
  [jager, 'Jägermeister'],
  [cola, 'Coca-Cola'],
  [zero, 'Coca-Cola Zero'],
  [taronja, 'Fanta Taronja'],
  [llimona, 'Fanta Llimona'],
  [tonica, 'Tònica'],
  [redBull, 'Red Bull'],
]);

function options(ids: readonly OptionId[], soldOut: ReadonlySet<OptionId>, art: ReadonlyMap<OptionId, string>) {
  return ids.map((optionId) => ({
    id: optionId,
    name: NAMES.get(optionId) ?? '?',
    soldOut: soldOut.has(optionId),
    ...(art.has(optionId) ? { illustration: art.get(optionId) ?? '' } : {}),
  }));
}

function combinat(
  soldOut: ReadonlySet<OptionId> = new Set(),
  overrides: Partial<SuggestableEntry<string>> = {},
): SuggestableEntry<string> {
  const art = new Map<OptionId, string>([
    [cola, 'cola.svg'],
    [llimona, 'llimona.svg'],
    [redBull, 'red-bull.svg'],
  ]);
  return {
    illustration: 'combinat.svg',
    variants: [{ id: variant, name: 'Combinat' }],
    optionGroups: [
      { name: 'Alcohol', min: 1, max: 1, options: options([ginebra, ron, vodka, whisky, jager], soldOut, art) },
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: options([cola, zero, taronja, llimona, tonica, redBull], soldOut, art),
      },
    ],
    combinations: [
      { optionIds: [ginebra, tonica], illustration: 'gintonic.svg', lineName: same('Gintònic') },
      { optionIds: [ron, cola], illustration: 'roncola.svg', lineName: same('Roncola') },
      { optionIds: [vodka, llimona], illustration: 'llimona.svg', lineName: same('Vodka llimona') },
      { optionIds: [whisky, cola], illustration: 'cola.svg', lineName: same('Whisky-cola') },
      { optionIds: [vodka, redBull], illustration: 'red-bull.svg', lineName: same('Vodka Red Bull') },
      { optionIds: [jager, redBull], illustration: 'red-bull.svg', lineName: same('Jäger Red Bull') },
    ],
    ...overrides,
  };
}

function count(optionIds: readonly OptionId[], units: number, orders = units): PickCount {
  return { variantId: variant, optionIds, units, orders };
}

const labels = (list: readonly { readonly label: string }[]) => list.map((suggestion) => suggestion.label);

describe('suggestCombinations', () => {
  it('starts with the catalog’s named combinations, in their order, at most 4', () => {
    const suggestions = suggestCombinations(combinat(), []);
    expect(MAX_SUGGESTIONS).toBe(4);
    expect(labels(suggestions)).toEqual(['Gintònic', 'Roncola', 'Vodka llimona', 'Whisky-cola']);
    expect(suggestions[0]).toEqual({ optionIds: [ginebra, tonica], label: 'Gintònic', illustration: 'gintonic.svg' });
  });

  it('labels a named combination with its line name’s singular', () => {
    const entry = combinat(new Set(), {
      combinations: [
        {
          optionIds: [ginebra, tonica],
          illustration: 'gintonic.svg',
          lineName: { one: 'Gintònic', other: 'Gintònics' },
        },
      ],
    });
    expect(labels(suggestCombinations(entry, []))).toEqual(['Gintònic']);
  });

  it('ranks tonight’s picks by units first, and fills the rest from the defaults', () => {
    const suggestions = suggestCombinations(combinat(), [
      count([vodka, redBull], 5),
      count([ginebra, zero], 9, 4),
      count([whisky, cola], 4),
    ]);
    expect(labels(suggestions)).toEqual(['Ginebra + Coca-Cola Zero', 'Vodka Red Bull', 'Whisky-cola', 'Gintònic']);
  });

  it(`needs ${String(SUGGESTION_MIN_ORDERS)} orders to rank by count, however many units`, () => {
    const suggestions = suggestCombinations(combinat(), [count([ron, zero], 12, 2), count([ron, taronja], 3, 3)]);
    expect(labels(suggestions)).toEqual(['Ron + Fanta Taronja', 'Gintònic', 'Roncola', 'Vodka llimona']);
  });

  it('adds up the same pick, in any option order', () => {
    const suggestions = suggestCombinations(combinat(), [count([zero, whisky], 1), count([whisky, zero], 2)]);
    expect(labels(suggestions)[0]).toBe('Whisky + Coca-Cola Zero');
    expect(suggestions[0]?.optionIds).toEqual([whisky, zero]);
  });

  it('breaks a tie in units by orders', () => {
    const suggestions = suggestCombinations(combinat(), [count([ron, zero], 6, 3), count([vodka, zero], 6, 5)]);
    expect(labels(suggestions).slice(0, 2)).toEqual(['Vodka + Coca-Cola Zero', 'Ron + Coca-Cola Zero']);
  });

  it('names a ranked pick after its combination, and builds the label otherwise', () => {
    const suggestions = suggestCombinations(combinat(), [count([tonica, ginebra], 3), count([jager, cola], 4)]);
    expect(labels(suggestions).slice(0, 2)).toEqual(['Jägermeister + Coca-Cola', 'Gintònic']);
    expect(suggestions[0]?.illustration).toBe('cola.svg');
  });

  it('never suggests a sold-out option, ranked or default', () => {
    const suggestions = suggestCombinations(combinat(new Set([tonica, cola])), [count([ron, cola], 10)]);
    expect(labels(suggestions)).toEqual(['Vodka llimona', 'Vodka Red Bull', 'Jäger Red Bull']);
  });

  it('never suggests a sold-out variant', () => {
    const doble = id('variant');
    const entry = combinat(new Set(), {
      variants: [
        { id: variant, name: 'Normal' },
        { id: doble, name: 'Doble', soldOut: true },
      ],
      combinations: [],
    });
    const suggestions = suggestCombinations(entry, [
      { variantId: doble, optionIds: [ron, zero], units: 9, orders: 9 },
      { variantId: variant, optionIds: [ron, zero], units: 3, orders: 3 },
    ]);
    expect(labels(suggestions)).toEqual(['Normal + Ron + Coca-Cola Zero']);
    const single = combinat(new Set(), { variants: [{ id: variant, name: 'Combinat', soldOut: true }] });
    expect(suggestCombinations(single, [count([ron, zero], 3)])).toEqual([]);
  });

  it('skips picks that are no longer whole: unknown options, a group short or over its max', () => {
    const gone = id('option');
    const suggestions = suggestCombinations(combinat(), [
      count([gone, cola], 9),
      count([ginebra], 9),
      count([ginebra, ron, cola], 9),
    ]);
    expect(labels(suggestions)).toEqual(['Gintònic', 'Roncola', 'Vodka llimona', 'Whisky-cola']);
  });

  it('suggests nothing for a pick of a single choice', () => {
    const xarrup: SuggestableEntry<string> = {
      variants: [{ id: variant, name: 'Xarrup' }],
      optionGroups: [{ name: 'Gust', min: 1, max: 1, options: options([llimona, taronja], new Set(), new Map()) }],
      combinations: [{ optionIds: [llimona], illustration: 'llimona.svg', lineName: same('Llimona') }],
    };
    expect(suggestCombinations(xarrup, [count([llimona], 20)])).toEqual([]);
    expect(suggestCombinations({ ...xarrup, optionGroups: [], combinations: [] }, [])).toEqual([]);
  });

  it('counts the variant as a choice, and keeps it, when there are several', () => {
    const doble = id('variant');
    const entry = combinat(new Set(), {
      variants: [
        { id: variant, name: 'Normal' },
        { id: doble, name: 'Doble', illustration: 'doble.svg' },
      ],
      combinations: [
        { optionIds: [ginebra, tonica], illustration: 'gintonic.svg', lineName: same('Gintònic') },
        {
          variantId: doble,
          optionIds: [ginebra, tonica],
          illustration: 'gintonic.svg',
          lineName: same('Gintònic doble'),
        },
      ],
    });
    const suggestions = suggestCombinations(entry, [
      { variantId: doble, optionIds: [ron, zero], units: 3, orders: 3 },
      { variantId: variant, optionIds: [ron, zero], units: 2, orders: 3 },
    ]);
    expect(suggestions).toEqual([
      { variantId: doble, optionIds: [ron, zero], label: 'Doble + Ron + Coca-Cola Zero', illustration: 'doble.svg' },
      {
        variantId: variant,
        optionIds: [ron, zero],
        label: 'Normal + Ron + Coca-Cola Zero',
        illustration: 'combinat.svg',
      },
      { variantId: doble, optionIds: [ginebra, tonica], label: 'Gintònic doble', illustration: 'gintonic.svg' },
    ]);
  });

  it('leaves the illustration out when only the placeholder would show', () => {
    const { illustration: _illustration, ...bare } = combinat();
    const suggestions = suggestCombinations({ ...bare, combinations: [] }, [count([ron, zero], 3)]);
    expect(suggestions).toEqual([{ optionIds: [ron, zero], label: 'Ron + Coca-Cola Zero' }]);
  });

  it('allows several picks in a group within its max', () => {
    const entry = combinat(new Set(), {
      optionGroups: [
        { name: 'Alcohol', min: 1, max: 1, options: options([ginebra, ron], new Set(), new Map()) },
        { name: 'Amb què?', min: 1, max: 2, options: options([cola, tonica], new Set(), new Map()) },
      ],
      combinations: [],
    });
    expect(labels(suggestCombinations(entry, [count([ginebra, tonica, cola], 3)]))).toEqual([
      'Ginebra + Coca-Cola + Tònica',
    ]);
  });
});

describe('wholePick and pickKey', () => {
  it('orders options as the groups do and drops a single variant', () => {
    expect(wholePick(combinat(), { variantId: variant, optionIds: [tonica, ginebra] })).toEqual({
      optionIds: [ginebra, tonica],
    });
  });

  it('refuses repeated options and a missing variant when there are several', () => {
    expect(wholePick(combinat(), { optionIds: [ginebra, ginebra, tonica] })).toBeUndefined();
    const entry = combinat(new Set(), { variants: [...combinat().variants, { id: id('variant'), name: 'Doble' }] });
    expect(wholePick(entry, { optionIds: [ginebra, tonica] })).toBeUndefined();
  });

  it('tells whether the current pick is a suggestion', () => {
    const entry = combinat();
    expect(pickKey(entry, { optionIds: [tonica, ginebra] })).toBe(pickKey(entry, { optionIds: [ginebra, tonica] }));
    expect(
      isSuggestionPicked(entry, { optionIds: [ginebra, tonica] }, { variantId: variant, optionIds: [tonica, ginebra] }),
    ).toBe(true);
    expect(
      isSuggestionPicked(entry, { optionIds: [ginebra, tonica] }, { variantId: variant, optionIds: [ginebra] }),
    ).toBe(false);
  });
});
