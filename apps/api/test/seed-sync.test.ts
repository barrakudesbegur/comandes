import { describe, expect, it } from 'vitest';

import { PRODUCTS, type SeedProduct, STOCK_ITEMS } from '../src/seed/quina.ts';
import {
  entryChange,
  findProduct,
  productBody,
  type SavedEntry,
  type SavedProduct,
  sameProduct,
  stockLinksPatch,
} from '../src/seed/sync.ts';

/**
 * The rules both loaders share (src/seed/sync.ts), as scripts/production-data.ts uses them: through the admin API, where
 * new variants and options get their ids only once saved.
 */

function seedProduct(key: string): SeedProduct {
  const product = PRODUCTS.find((candidate) => candidate.key === key);
  if (product === undefined) throw new Error(`No product ${key}`);
  return product;
}

const url = (key: string) => ({ url: `https://comandes.example/v1/illustrations/${key}` });

/** What the API answers after saving `body`: every variant, group and option with an id. */
function saved(body: ReturnType<typeof productBody>['body'], id = 'prd_1'): SavedProduct {
  let next = 0;
  const idOf = (value: string | undefined, prefix: string) => value ?? `${prefix}_${String((next += 1))}`;
  return {
    id,
    name: body.name,
    ...(body.description === undefined ? {} : { description: body.description }),
    categoryId: body.categoryId,
    alcohol: body.alcohol,
    ...(body.illustrationKey === undefined ? {} : { illustration: url(body.illustrationKey) }),
    variants: body.variants.map((variant) => ({
      id: idOf(variant.id, 'var'),
      name: variant.name,
      defaultPriceCents: variant.defaultPriceCents,
      ...(variant.illustrationKey === undefined ? {} : { illustration: url(variant.illustrationKey) }),
    })),
    optionGroups: body.optionGroups.map((group) => ({
      id: idOf(group.id, 'grp'),
      name: group.name,
      min: group.min,
      ...(group.max === undefined ? {} : { max: group.max }),
      options: group.options.map((option) => ({
        id: idOf(option.id, 'opt'),
        name: option.name,
        defaultPriceDeltaCents: option.defaultPriceDeltaCents,
        ...(option.illustrationKey === undefined ? {} : { illustration: url(option.illustrationKey) }),
      })),
    })),
    combinations: body.combinations.map((combination) => ({
      ...(combination.variantId === undefined ? {} : { variantId: combination.variantId }),
      optionIds: [...combination.optionIds],
      illustration: url(combination.illustrationKey),
      ...(combination.name === undefined ? {} : { name: combination.name }),
    })),
  };
}

/** The entry «Afegir del catàleg» makes from a saved product. */
function entryOf(product: SavedProduct, place: { stationId: string; sortOrder: number }): SavedEntry {
  return {
    id: 'ent_1',
    productId: product.id,
    name: product.name,
    ...(product.description === undefined ? {} : { description: product.description }),
    alcohol: product.alcohol,
    categoryId: product.categoryId,
    stationId: place.stationId,
    sortOrder: place.sortOrder,
    ...(product.illustration === undefined ? {} : { illustration: product.illustration }),
    variants: product.variants.map(({ defaultPriceCents, ...variant }) => ({
      ...variant,
      priceCents: defaultPriceCents,
    })),
    optionGroups: product.optionGroups.map((group) => ({
      ...group,
      options: group.options.map(({ defaultPriceDeltaCents, ...option }) => ({
        ...option,
        priceDeltaCents: defaultPriceDeltaCents,
      })),
    })),
    combinations: product.combinations,
  };
}

describe('the catalog sync', () => {
  it('saves a new product with combinations in two steps, then has nothing to change', () => {
    const combinat = seedProduct('combinat');
    const first = productBody(combinat, 'cat_1', undefined);
    expect(first.ready).toBe(false);
    expect(first.body.combinations).toEqual([]);
    const created = saved(first.body);
    const second = productBody(combinat, 'cat_1', created);
    expect(second.ready).toBe(true);
    expect(second.body.combinations.map((combination) => combination.name)).toEqual([
      'Gintònic',
      'Roncola',
      'Vodka llimona',
      'Whisky-cola',
      'Vodka Red Bull',
      'Jäger Red Bull',
    ]);
    const gintonic = second.body.combinations[0];
    const options = created.optionGroups.flatMap((group) => group.options);
    expect(gintonic?.optionIds.map((id) => options.find((option) => option.id === id)?.name)).toEqual([
      'Ginebra',
      'Tònica',
    ]);
    expect(sameProduct(second.body, created)).toBe(false);
    expect(sameProduct(second.body, saved(second.body))).toBe(true);
  });

  it('finds products, variants and options by a former name, case aside, and keeps their ids', () => {
    const nuts = seedProduct('fruits-secs');
    const old = saved(productBody({ ...nuts, name: 'fruits SECS' }, 'cat_1', undefined).body, 'prd_nuts');
    expect(findProduct(nuts, [{ ...old, name: 'Fruits secs' }])).toBeDefined();
    // Its only variant was named like the product: it's kept under the new name.
    const renamed = productBody(nuts, 'cat_1', { ...old, name: 'Fruits secs' }).body;
    expect(renamed.variants).toEqual([
      { id: old.variants[0]?.id, name: 'Barreja de fruits secs', defaultPriceCents: 100 },
    ]);
    const combinat = seedProduct('combinat');
    const llimona = {
      ...combinat,
      groups: (combinat.groups ?? []).map((group) => ({
        ...group,
        options: group.options.map((option) =>
          option.key === 'fanta-llimona' ? { ...option, name: 'Llimona' } : option,
        ),
      })),
      combinations: [],
    };
    const before = saved(productBody(llimona, 'cat_1', undefined).body);
    const after = productBody(combinat, 'cat_1', before).body;
    const id = (
      product: { optionGroups: readonly { options: readonly { id?: string; name: string }[] }[] },
      name: string,
    ) => product.optionGroups.flatMap((group) => group.options).find((option) => option.name === name)?.id;
    expect(id(after, 'Fanta Llimona')).toBe(id(before, 'Llimona'));
  });

  it('patches an entry whose prices or place differ, and makes one again when its product changed shape', () => {
    const refresc = saved(productBody(seedProduct('refresc'), 'cat_1', undefined).body);
    const place = { stationId: 'sta_barra', categoryId: 'cat_1', sortOrder: 1 };
    const entry = entryOf(refresc, place);
    expect(entryChange(entry, refresc, place)).toEqual({ kind: 'none' });

    const cheaper = { ...entry, variants: entry.variants.map((variant) => ({ ...variant, priceCents: 150 })) };
    const moved = { ...place, stationId: 'sta_cartrons', sortOrder: 2 };
    expect(entryChange(cheaper, refresc, moved)).toEqual({
      kind: 'patch',
      patch: {
        prices: { variants: refresc.variants.map((variant) => ({ variantId: variant.id, priceCents: 200 })) },
        stationId: 'sta_cartrons',
        sortOrder: 2,
      },
    });

    const fewer = { ...entry, variants: entry.variants.slice(1) };
    expect(entryChange(fewer, refresc, place)).toEqual({ kind: 'replace' });
    const redrawn = {
      ...entry,
      variants: entry.variants.map((variant) => ({ ...variant, illustration: url('product-refresc.svg') })),
    };
    expect(entryChange(redrawn, refresc, place)).toEqual({ kind: 'replace' });
  });

  it('builds Combinat’s «Alcohol» and Xarrup’s «Què?» from the same spirits', () => {
    const names = (key: string) => seedProduct(key).groups?.[0]?.options.map((option) => option.name);
    expect(names('combinat')).toEqual(['Ginebra', 'Rom', 'Vodka', 'Jäger', 'Whisky']);
    expect(names('xarrup')).toEqual(names('combinat'));
  });

  it('links Refresc’s and Combinat’s Nestea and Red Bull to one item each, once', () => {
    const items = new Map([
      ['nestea', 'sti_nestea'],
      ['red-bull', 'sti_red_bull'],
    ]);
    const stockItemIdOf = (key: string) => items.get(key);
    const place = { stationId: 'sta_barra', sortOrder: 1 };
    const refresc = entryOf(saved(productBody(seedProduct('refresc'), 'cat_1', undefined).body), place);
    const combinat = entryOf(saved(productBody(seedProduct('combinat'), 'cat_1', undefined).body, 'prd_2'), place);
    const variantId = (name: string) => refresc.variants.find((variant) => variant.name === name)?.id;
    const mixers = combinat.optionGroups.find((group) => group.name === 'Amb què?')?.options ?? [];
    const optionId = (name: string) => mixers.find((option) => option.name === name)?.id;

    expect(stockLinksPatch(seedProduct('refresc'), refresc, STOCK_ITEMS, stockItemIdOf)).toEqual({
      variants: [
        { variantId: variantId('Nestea'), stockItemId: 'sti_nestea', quantity: 1 },
        { variantId: variantId('Red Bull'), stockItemId: 'sti_red_bull', quantity: 1 },
      ],
    });
    expect(stockLinksPatch(seedProduct('combinat'), combinat, STOCK_ITEMS, stockItemIdOf)).toEqual({
      options: [
        { optionId: optionId('Nestea'), stockItemId: 'sti_nestea', quantity: 1 },
        { optionId: optionId('Red Bull'), stockItemId: 'sti_red_bull', quantity: 1 },
      ],
    });
    // Once linked, nothing; and an item not made yet links nothing.
    const linked = {
      ...refresc,
      variants: refresc.variants.map((variant) => {
        const stockItemId =
          variant.name === 'Nestea' ? 'sti_nestea' : variant.name === 'Red Bull' ? 'sti_red_bull' : undefined;
        return stockItemId === undefined ? variant : { ...variant, stockLink: { stockItemId, quantity: 1 } };
      }),
    };
    expect(stockLinksPatch(seedProduct('refresc'), linked, STOCK_ITEMS, stockItemIdOf)).toBeUndefined();
    expect(stockLinksPatch(seedProduct('refresc'), refresc, STOCK_ITEMS, () => undefined)).toBeUndefined();
  });
});
