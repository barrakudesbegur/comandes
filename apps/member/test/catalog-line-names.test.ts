import { describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import { cents, formatEur, parseEur, suggestPlural, vatRate } from '@comandes/domain';

import {
  draftOf,
  lineNameKey,
  newCombo,
  newVariant,
  toInput,
  type DraftMessages,
  type ProductDraft,
} from '../src/features/admin/catalog/draft.ts';
import {
  fallbackName,
  fillableCount,
  filledFromProduct,
  lineNameDraftOf,
  lineNameSample,
  NO_LINE_NAME,
  ofPhrase,
  plainVariants,
  previewName,
  productLineNameOf,
  readLineName,
  withPlural,
  withProductName,
  withProductSingular,
  withSingular,
} from '../src/features/admin/catalog/line-names.ts';
import type { Product } from '../src/features/manage/data/types.ts';
import { moveItem } from '../src/features/manage/menu/order.ts';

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

const categoryId = exampleId('category');
const pernil = exampleId('variant', 1);
const formatge = exampleId('variant', 2);
const rom = exampleId('option', 1);
const fanta = exampleId('option', 2);
const tonica = exampleId('option', 3);
const gin = exampleId('option', 4);

function bikini(overrides: Partial<Product> = {}): Product {
  return {
    id: exampleId('product'),
    name: 'Bikini',
    categoryId,
    alcohol: false,
    defaultVatRate: vatRate(10),
    customerVisible: true,
    allowNotes: false,
    archived: false,
    variants: [
      { id: pernil, name: 'Pernil', defaultPriceCents: cents(300) },
      { id: formatge, name: 'Formatge', defaultPriceCents: cents(300) },
    ],
    optionGroups: [],
    combinations: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function combinat(): Product {
  return bikini({
    name: 'Combinat',
    variants: [{ id: pernil, name: 'Normal', defaultPriceCents: cents(700) }],
    optionGroups: [
      {
        id: exampleId('optionGroup', 1),
        name: 'Quin alcohol?',
        min: 1,
        max: 1,
        options: [
          { id: rom, name: 'Rom', defaultPriceDeltaCents: cents(0) },
          { id: gin, name: 'Gin', defaultPriceDeltaCents: cents(0) },
        ],
      },
      {
        id: exampleId('optionGroup', 2),
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { id: fanta, name: 'Fanta Taronja', defaultPriceDeltaCents: cents(0) },
          { id: tonica, name: 'Tònica', defaultPriceDeltaCents: cents(0) },
        ],
      },
    ],
  });
}

function inputOf(draft: ProductDraft) {
  const result = toInput(draft, messages);
  if ('errors' in result) throw new Error(`Unexpected errors: ${JSON.stringify(result.errors)}`);
  return result.input;
}

describe('the plural follows the singular until the manager types one', () => {
  it('suggests the plural while it is untouched', () => {
    const typed = withSingular(NO_LINE_NAME, 'Bikini de pernil');
    expect(typed).toEqual({
      one: 'Bikini de pernil',
      other: 'Bikinis de pernil',
      otherTouched: false,
      suggested: true,
    });
    expect(withSingular(typed, 'Aigua').other).toBe('Aigües');
  });

  it('keeps a typed plural when the singular changes', () => {
    const own = withPlural(withSingular(NO_LINE_NAME, 'Vi'), 'Vins');
    expect(own.otherTouched).toBe(true);
    expect(withSingular(own, 'Vi negre')).toEqual({
      one: 'Vi negre',
      other: 'Vins',
      otherTouched: true,
      suggested: false,
    });
  });

  it('follows again once the plural is cleared', () => {
    const cleared = withPlural(withPlural(withSingular(NO_LINE_NAME, 'Vi'), 'Vins'), '');
    expect(cleared.otherTouched).toBe(false);
    expect(withSingular(cleared, 'Gintònic').other).toBe('Gintònics');
  });

  it('clears the suggestion with the singular', () => {
    expect(withSingular(withSingular(NO_LINE_NAME, 'Estrella'), '')).toEqual(NO_LINE_NAME);
  });

  it('marks a plural as suggested until it is saved or typed', () => {
    expect(withSingular(NO_LINE_NAME, 'Estrella').suggested).toBe(true);
    expect(lineNameDraftOf({ one: 'Estrella', other: 'Estrelles' }).suggested).toBe(false);
    expect(withPlural(withSingular(NO_LINE_NAME, 'Estrella'), 'Estrelles').suggested).toBe(false);
  });

  it('reads a saved plural that differs from the rule as the manager’s own', () => {
    expect(lineNameDraftOf({ one: 'Estrella', other: 'Estrelles' }).otherTouched).toBe(false);
    expect(lineNameDraftOf({ one: 'Red Bull', other: 'Red Bulls' }).otherTouched).toBe(true);
    expect(lineNameDraftOf(undefined)).toEqual(NO_LINE_NAME);
  });
});

describe('the product’s name is prefilled from its name', () => {
  it('prefills a product with none, with the suggested plural', () => {
    expect(productLineNameOf('Birra', undefined)).toEqual({
      one: 'Birra',
      other: 'Birres',
      otherTouched: false,
      suggested: true,
      followsName: true,
    });
  });

  it('starts empty for a new product and follows the name as it is typed', () => {
    const draft = draftOf(undefined, categoryId);
    expect(draft.lineName.one).toBe('');
    const named = withProductName(withProductName(draft, 'Bik'), 'Bikini de pernil');
    expect(named.lineName).toMatchObject({ one: 'Bikini de pernil', other: 'Bikinis de pernil', followsName: true });
  });

  it('stops following once changed, and follows again when it matches', () => {
    const draft = withProductSingular(draftOf(bikini()), 'Bikini clàssic');
    expect(draft.lineName.followsName).toBe(false);
    expect(withProductName(draft, 'Bikini XL').lineName.one).toBe('Bikini clàssic');
    const back = withProductSingular(withProductName(draft, 'Bikini XL'), 'Bikini XL');
    expect(back.lineName.followsName).toBe(true);
  });

  it('keeps a saved product name that differs from the product’s', () => {
    const draft = draftOf(bikini({ name: 'Bikini', lineName: { one: 'Biquini', other: 'Biquinis' } }));
    expect(draft.lineName).toMatchObject({ one: 'Biquini', other: 'Biquinis', followsName: false });
  });
});

describe('validation', () => {
  it('trims, and leaves out an empty name', () => {
    expect(readLineName({ one: '  Gintònic ', other: ' Gintònics', otherTouched: true, suggested: false })).toEqual({
      lineName: { one: 'Gintònic', other: 'Gintònics' },
    });
    expect(readLineName({ one: ' ', other: '', otherTouched: false, suggested: false })).toEqual({
      lineName: undefined,
    });
  });

  it('needs both when either is set', () => {
    expect(readLineName({ one: 'Gintònic', other: ' ', otherTouched: true, suggested: false })).toEqual({
      problem: 'needBoth',
    });
    expect(readLineName({ one: '', other: 'Gintònics', otherTouched: true, suggested: false })).toEqual({
      problem: 'needBoth',
    });
  });

  it('takes at most 60 characters each', () => {
    const long = 'x'.repeat(61);
    expect(readLineName({ one: long, other: 'x', otherTouched: true, suggested: false })).toEqual({
      problem: 'tooLong',
    });
    expect(readLineName({ one: `${'x'.repeat(60)}  `, other: 'x', otherTouched: true, suggested: false })).toEqual({
      lineName: { one: 'x'.repeat(60), other: 'x' },
    });
  });

  it('reports a half-set name by its row', () => {
    const draft = draftOf(bikini());
    const broken: ProductDraft = {
      ...draft,
      variants: draft.variants.map((variant) =>
        variant.id === pernil
          ? { ...variant, lineName: { one: 'Bikini de pernil', other: '', otherTouched: true, suggested: false } }
          : variant,
      ),
    };
    const result = toInput(broken, messages);
    expect('errors' in result ? result.errors : {}).toEqual({ [lineNameKey(pernil)]: 'both' });
  });
});

describe('saving', () => {
  it('sends variants and group options in their new order, keeping the ids used by combinations', () => {
    const draft = draftOf({
      ...combinat(),
      variants: bikini().variants,
      combinations: [
        {
          id: exampleId('combination'),
          variantId: pernil,
          illustration: { url: 'https://example.com/i/gintonic.svg', mediaType: 'image/svg+xml' },
          optionIds: [gin, tonica],
          lineName: { one: 'Gintònic', other: 'Gintònics' },
        },
      ],
    });
    const saved = inputOf({
      ...draft,
      combos: draft.combos.map((combo) => ({ ...combo, art: { key: 'gintonic.svg' } })),
      variants: moveItem(draft.variants, pernil, formatge),
      groups: draft.groups.map((group) => ({ ...group, options: moveItem(group.options, gin, rom) })),
    });
    expect(saved.variants.map((item) => item.id)).toEqual([formatge, pernil]);
    expect(saved.optionGroups.map((group) => group.options.map((item) => item.id))).toEqual([
      [gin, rom],
      [fanta, tonica],
    ]);
    expect(saved.combinations[0]).toMatchObject({ variantId: pernil, optionIds: [gin, tonica] });
  });

  it('still saves a product with no names below it, and leaves the keys out', () => {
    const input = inputOf(draftOf(bikini()));
    expect(input.lineName).toEqual({ one: 'Bikini', other: 'Bikinis' });
    expect(input.variants.every((variant) => !('lineName' in variant))).toBe(true);
  });

  it('leaves out the product’s name when it is cleared', () => {
    const draft = withProductSingular(draftOf(bikini()), '');
    const cleared = { ...draft, lineName: withPlural(draft.lineName, '') };
    expect('lineName' in inputOf(cleared)).toBe(false);
  });

  it('saves the names of variants, options and combinations', () => {
    const product = combinat();
    const draft = draftOf({
      ...product,
      optionGroups: product.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((option) =>
          option.id === rom ? { ...option, lineName: { one: 'Combinat de rom', other: 'Combinats de rom' } } : option,
        ),
      })),
      combinations: [
        {
          id: exampleId('combination'),
          optionIds: [gin, tonica],
          illustration: { url: 'https://example.com/i/gintonic.svg', mediaType: 'image/svg+xml' },
          lineName: { one: 'Gintònic', other: 'Gintònics' },
        },
      ],
    });
    const input = inputOf({
      ...draft,
      combos: draft.combos.map((combo) => ({ ...combo, art: { key: 'gintonic.svg' } })),
    });
    expect(input.optionGroups[0]?.options[0]?.lineName).toEqual({ one: 'Combinat de rom', other: 'Combinats de rom' });
    expect(input.combinations[0]?.lineName).toEqual({ one: 'Gintònic', other: 'Gintònics' });
    expect(input.combinations[0] !== undefined && 'name' in input.combinations[0]).toBe(false);
  });

  it('starts new rows with no name', () => {
    expect(newVariant().lineName).toEqual(NO_LINE_NAME);
    expect(newCombo().lineName).toEqual(NO_LINE_NAME);
  });
});

describe('the fill-all helper', () => {
  it('writes «<product> de <pick>», lowercase, with the product’s plural', () => {
    expect(ofPhrase('Bikini', 'Pernil')).toBe('Bikini de pernil');
    expect(ofPhrase('Bikinis', 'Pernil i formatge')).toBe('Bikinis de pernil i formatge');
  });

  it('keeps a brand’s capitals', () => {
    expect(ofPhrase('Refresc', 'Coca-Cola')).toBe('Refresc de Coca-Cola');
    expect(ofPhrase('Birra', 'Estrella Damm')).toBe("Birra d'Estrella Damm");
    expect(ofPhrase('Combinat', 'JB')).toBe('Combinat de JB');
  });

  it('elides «de» before a vowel or an h, but not before a semivowel', () => {
    expect(ofPhrase('Entrepà', 'Hamburguesa')).toBe("Entrepà d'hamburguesa");
    expect(ofPhrase('Bikini', 'Enciam')).toBe("Bikini d'enciam");
    expect(ofPhrase('Gelat', 'Iogurt')).toBe('Gelat de iogurt');
    expect(ofPhrase('Combinat', 'Whisky')).toBe('Combinat de whisky');
  });

  it('names every unnamed variant, and keeps the named ones', () => {
    const draft = draftOf(
      bikini({
        variants: [
          ...bikini().variants,
          {
            id: exampleId('variant', 3),
            name: 'Mixt',
            defaultPriceCents: cents(350),
            lineName: { one: 'Bikini mixt', other: 'Bikinis mixtos' },
          },
        ],
      }),
    );
    expect(fillableCount(draft, { kind: 'variants' })).toBe(2);
    const filled = filledFromProduct(draft, { kind: 'variants' });
    expect(filled.variants.map((variant) => variant.lineName.one)).toEqual([
      'Bikini de pernil',
      'Bikini de formatge',
      'Bikini mixt',
    ]);
    expect(filled.variants[0]?.lineName).toEqual({
      one: 'Bikini de pernil',
      other: 'Bikinis de pernil',
      otherTouched: false,
      suggested: true,
    });
    expect(fillableCount(filled, { kind: 'variants' })).toBe(0);
  });

  it('uses the product’s own plural, which then counts as the manager’s', () => {
    const draft = draftOf(bikini({ name: 'Vi' }));
    const filled = filledFromProduct({ ...draft, lineName: withPlural(draft.lineName, 'Vins') }, { kind: 'variants' });
    expect(filled.variants[0]?.lineName).toEqual({
      one: 'Vi de pernil',
      other: 'Vins de pernil',
      otherTouched: true,
      suggested: true,
    });
    expect(suggestPlural('Vi de pernil')).toBe('Vis de pernil');
  });

  it('fills one option group only', () => {
    const draft = draftOf(combinat());
    const [alcohol, mixer] = draft.groups;
    if (alcohol === undefined || mixer === undefined) throw new Error('Two groups expected');
    const filled = filledFromProduct(draft, { kind: 'group', id: alcohol.id });
    expect(filled.groups[0]?.options.map((option) => option.lineName.one)).toEqual([
      'Combinat de rom',
      'Combinat de gin',
    ]);
    expect(filled.groups[1]?.options.map((option) => option.lineName.one)).toEqual(['', '']);
  });

  it('can name each pick by its own name, with a suggested plural', () => {
    const draft = draftOf(
      bikini({
        name: 'Birra',
        variants: [
          { id: pernil, name: 'Estrella', defaultPriceCents: cents(300) },
          { id: formatge, name: 'Coca-Cola', defaultPriceCents: cents(300) },
        ],
      }),
    );
    const filled = filledFromProduct(draft, { kind: 'variants' }, 'own');
    expect(filled.variants.map((variant) => variant.lineName)).toEqual([
      { one: 'Estrella', other: 'Estrelles', otherTouched: false, suggested: true },
      { one: 'Coca-Cola', other: 'Coca-Coles', otherTouched: false, suggested: true },
    ]);
    const blank = { ...draftOf(undefined, categoryId), variants: [newVariant('Estrella')] };
    expect(fillableCount(blank, { kind: 'variants' }, 'own')).toBe(1);
  });

  it('does nothing without a product name', () => {
    const draft = draftOf(undefined, categoryId);
    const twoVariants = { ...draft, variants: [newVariant('Pernil'), newVariant('Formatge')] };
    expect(fillableCount(twoVariants, { kind: 'variants' })).toBe(0);
    expect(filledFromProduct(twoVariants, { kind: 'variants' })).toBe(twoVariants);
  });
});

describe('previews and fallbacks', () => {
  it('shows how a line reads', () => {
    expect(lineNameSample({ one: 'Estrella', other: 'Estrelles' })).toBe('1 Estrella · 2 Estrelles');
    expect(lineNameSample({ one: 'Coca-Cola', other: 'Coca-Cola' })).toBe('1 Coca-Cola · 2 × Coca-Cola');
  });

  it('marks the variants that still read as just the product', () => {
    const draft = draftOf(bikini());
    expect(plainVariants(draft)).toEqual([pernil, formatge]);
    const named = filledFromProduct(draft, { kind: 'variants' });
    expect(plainVariants(named)).toEqual([]);
    expect(plainVariants(draftOf(combinat()))).toEqual([]);
  });

  it('falls back to the next level, as the rule resolves it', () => {
    const draft = draftOf(combinat());
    expect(fallbackName(draft, { kind: 'variant', id: pernil }).lineName).toEqual({
      one: 'Combinat',
      other: 'Combinats',
    });
    const romNamed = filledFromProduct(draft, { kind: 'group', id: draft.groups[0]?.id ?? exampleId('optionGroup') });
    const withCombo: ProductDraft = { ...romNamed, combos: [{ ...newCombo(), optionIds: [gin, tonica] }] };
    const combo = withCombo.combos[0];
    if (combo === undefined) throw new Error('A combination expected');
    expect(fallbackName(withCombo, { kind: 'combination', id: combo.id }).lineName.one).toBe('Combinat de gin');
    expect(fallbackName(withCombo, { kind: 'option', id: rom })).toMatchObject({ level: 'product' });
  });

  it('previews a pick with the other picks', () => {
    const draft = filledFromProduct(draftOf(combinat()), {
      kind: 'group',
      id: draftOf(combinat()).groups[0]?.id ?? exampleId('optionGroup'),
    });
    const name = previewName(draft, { variantId: pernil, optionIds: [rom, fanta] });
    expect(name.lineName.one).toBe('Combinat de rom');
    expect(name.otherPicks).toEqual(['Fanta Taronja']);
    expect(name.level).toBe('option');
  });
});

describe('a product’s own colour', () => {
  it('is «Com la categoria» (none) or one of the tones, and saves only when set', () => {
    const toned = draftOf(bikini({ tone: 'food' }));
    expect(toned.tone).toBe('food');
    expect(inputOf(toned).tone).toBe('food');
    expect(inputOf({ ...toned, tone: undefined })).not.toHaveProperty('tone');
    expect(draftOf(bikini()).tone).toBeUndefined();
    expect(draftOf(undefined, categoryId).tone).toBeUndefined();
  });
});
