import { describe, expect, it } from 'vitest';

import { CATEGORIES, PRODUCTS, RETIRED_CATEGORIES, type SeedProduct, STOCK_ITEMS } from '../src/seed/quina.ts';
import {
  drawingKey,
  entryChange,
  findCategory,
  findProduct,
  keyOf,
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
    ...(body.customerVisible === undefined ? {} : { customerVisible: body.customerVisible }),
    ...(body.illustrationKey === undefined ? {} : { illustration: url(body.illustrationKey) }),
    ...(body.lineName === undefined ? {} : { lineName: body.lineName }),
    ...(body.tone === undefined ? {} : { tone: body.tone }),
    variants: body.variants.map((variant) => ({
      id: idOf(variant.id, 'var'),
      name: variant.name,
      defaultPriceCents: variant.defaultPriceCents,
      ...(variant.illustrationKey === undefined ? {} : { illustration: url(variant.illustrationKey) }),
      ...(variant.lineName === undefined ? {} : { lineName: variant.lineName }),
      ...(variant.customerVisible === undefined ? {} : { customerVisible: variant.customerVisible }),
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
        ...(option.lineName === undefined ? {} : { lineName: option.lineName }),
        ...(option.customerVisible === undefined ? {} : { customerVisible: option.customerVisible }),
      })),
    })),
    combinations: body.combinations.map((combination) => ({
      id: idOf(combination.id, 'cmb'),
      ...(combination.variantId === undefined ? {} : { variantId: combination.variantId }),
      optionIds: [...combination.optionIds],
      illustration: url(combination.illustrationKey),
      ...(combination.lineName === undefined ? {} : { lineName: combination.lineName }),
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
    ...(product.lineName === undefined ? {} : { lineName: product.lineName }),
    ...(product.tone === undefined ? {} : { tone: product.tone }),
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
    expect(second.body.combinations.map((combination) => combination.lineName)).toEqual([
      { one: 'Gintònic', other: 'Gintònics' },
      { one: 'Roncola', other: 'Roncoles' },
      { one: 'Vodka llimona', other: 'Vodkes llimona' },
      { one: 'Whisky-cola', other: 'Whisky-coles' },
      { one: 'Vodka Red Bull', other: 'Vodkes Red Bull' },
      { one: 'Jäger Red Bull', other: 'Jägers Red Bull' },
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

  it('keeps the combinations’ ids when it saves a product again, so its entries don’t change', () => {
    const combinat = seedProduct('combinat');
    const created = saved(productBody(combinat, 'cat_1', undefined).body);
    const withCombinations = saved(productBody(combinat, 'cat_1', created).body);
    const ids = withCombinations.combinations.map((combination) => combination.id);
    expect(ids.every((id) => id?.startsWith('cmb_') === true)).toBe(true);
    const again = productBody(combinat, 'cat_1', withCombinations).body;
    expect(again.combinations.map((combination) => combination.id)).toEqual(ids);
    expect(sameProduct(again, withCombinations)).toBe(true);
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
    expect(renamed.lineName).toEqual({ one: 'Barreja de fruits secs', other: 'Barreges de fruits secs' });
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

  it('updates line names on the catalog and on the menus (ADR 0011)', () => {
    const birra = seedProduct('birra');
    // Saved before line names: nothing named.
    const { lineName: _productName, ...plain } = birra;
    const unnamed = {
      ...plain,
      variants: (birra.variants ?? []).map(({ lineName: _lineName, ...variant }) => variant),
    };
    const before = saved(productBody(unnamed, 'cat_1', undefined).body);
    const body = productBody(birra, 'cat_1', before).body;
    expect(sameProduct(body, before)).toBe(false);
    expect(body.lineName).toEqual({ one: 'Birra', other: 'Birres' });
    expect(body.variants.map((variant) => variant.lineName)).toEqual([
      { one: 'Estrella', other: 'Estrelles' },
      { one: 'Daura', other: 'Daures' },
    ]);
    const after = saved(body);
    expect(sameProduct(productBody(birra, 'cat_1', after).body, after)).toBe(true);

    // The menu entry made from the product before is made again from it.
    const place = { stationId: 'sta_barra', categoryId: 'cat_1', sortOrder: 3 };
    expect(entryChange(entryOf(before, place), after, place)).toEqual({ kind: 'replace' });
    expect(entryChange(entryOf(after, place), after, place)).toEqual({ kind: 'none' });
  });

  it('names Combinat’s and Xarrup’s spirits after each product', () => {
    const lineNames = (key: string) => seedProduct(key).groups?.[0]?.options.map((option) => option.lineName?.other);
    expect(lineNames('combinat')).toEqual([
      'Combinats de ginebra',
      'Combinats de rom',
      'Combinats de vodka',
      'Combinats de Jäger',
      'Combinats de whisky',
      'Combinats de ratafia',
    ]);
    expect(seedProduct('xarrup').groups?.[0]?.options[3]?.lineName).toEqual({
      one: 'Xarrup de Jäger',
      other: 'Xarrups de Jäger',
    });
  });

  it('writes every product’s line name with its plural', () => {
    const unnamed = PRODUCTS.flatMap((product) => [
      ...(product.lineName === undefined ? [product.name] : []),
      ...(product.variants ?? []).filter((variant) => variant.lineName === undefined).map((v) => v.name),
      ...(product.combinations ?? []).filter((combination) => combination.lineName === undefined).map(() => '?'),
    ]);
    expect(unnamed).toEqual([]);
  });

  it('saves members only on a product and on an option, and a change to it is one (ADR 0019)', () => {
    const vermut = seedProduct('vermut');
    const first = saved(productBody(vermut, 'cat_1', undefined).body);
    const body = productBody(vermut, 'cat_1', first).body;
    expect(body.customerVisible).toBe(false);
    expect(sameProduct(body, saved(body))).toBe(true);
    const { customerVisible: _hidden, ...shown } = body;
    expect(sameProduct(body, saved(shown))).toBe(false);

    const combinat = seedProduct('combinat');
    const ratafiaHidden: SeedProduct = {
      ...combinat,
      groups: (combinat.groups ?? []).map((group) => ({
        ...group,
        options: group.options.map((option) =>
          option.key === 'ratafia' ? { ...option, customerVisible: false } : option,
        ),
      })),
    };
    const before = saved(productBody(combinat, 'cat_1', undefined).body);
    const hiding = productBody(ratafiaHidden, 'cat_1', before).body;
    expect(hiding.optionGroups[0]?.options.find((option) => option.name === 'Ratafia')?.customerVisible).toBe(false);
    expect(sameProduct(hiding, before)).toBe(false);
    const after = saved(hiding);
    const place = { stationId: 'sta_barra', categoryId: 'cat_1', sortOrder: 3 };
    expect(entryChange(entryOf(before, place), after, place)).toEqual({ kind: 'replace' });
    expect(entryChange(entryOf(after, place), after, place)).toEqual({ kind: 'none' });
  });

  it('builds Combinat’s «Alcohol» and Xarrup’s «Què?» from the same spirits', () => {
    const names = (key: string) => seedProduct(key).groups?.[0]?.options.map((option) => option.name);
    expect(names('combinat')).toEqual(['Ginebra', 'Rom', 'Vodka', 'Jäger', 'Whisky', 'Ratafia']);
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

  it('has three categories, «Begudes» the old «Refrescs», and merges the other drinks into it', () => {
    expect(CATEGORIES.map((category) => [category.name, category.tone])).toEqual([
      ['Begudes', 'drink'],
      ['Menjar', 'food'],
      ['Cartrons', 'card'],
    ]);
    const begudes = CATEGORIES[0];
    if (begudes === undefined) throw new Error('Begudes');
    const refrescs = { id: 'cat_refrescs', name: 'Refrescs' };
    expect(findCategory(begudes, [{ id: 'cat_menjar', name: 'Menjar' }, refrescs])).toBe(refrescs);
    // One already named «Begudes» wins over the former name.
    const named = { id: 'cat_begudes', name: 'begudes' };
    expect(findCategory(begudes, [refrescs, named])).toBe(named);
    expect(findCategory(begudes, [{ id: 'cat_menjar', name: 'Menjar' }])).toBeUndefined();
    expect(RETIRED_CATEGORIES).toEqual([
      { name: 'Cerveses', into: 'begudes' },
      { name: 'Combinats', into: 'begudes' },
      { name: 'Xarrups', into: 'begudes' },
    ]);
    const keys = new Set(CATEGORIES.map((category) => category.key));
    expect(PRODUCTS.every((product) => keys.has(product.category))).toBe(true);
  });

  it('orders Begudes soft drinks, beer and wine, then spirits, each keeping its colour', () => {
    const drinks = PRODUCTS.filter((product) => product.category === 'begudes');
    expect(drinks.map((product) => [product.name, product.tone ?? 'category'])).toEqual([
      ['Aigua', 'category'],
      ['Refresc', 'category'],
      ['Birra', 'beer'],
      ['Clara', 'beer'],
      ['Vi blanc', 'beer'],
      ['Vermut', 'beer'],
      ['Ratafia', 'beer'],
      ['Combinat', 'mix'],
      ['Xarrup', 'mix'],
    ]);
    expect(PRODUCTS.filter((product) => product.category !== 'begudes').every((p) => p.tone === undefined)).toBe(true);
  });

  it('saves a product’s tone, and makes an entry without it again', () => {
    const birra = seedProduct('birra');
    const { tone: _tone, ...plain } = birra;
    const before = saved(productBody(plain, 'cat_1', undefined).body);
    const body = productBody(birra, 'cat_1', before).body;
    expect(body.tone).toBe('beer');
    expect(sameProduct(body, before)).toBe(false);
    const after = saved(body);
    expect(sameProduct(productBody(birra, 'cat_1', after).body, after)).toBe(true);
    const place = { stationId: 'sta_barra', categoryId: 'cat_1', sortOrder: 3 };
    expect(entryChange(entryOf(before, place), after, place)).toEqual({ kind: 'replace' });
    expect(entryChange(entryOf(after, place), after, place)).toEqual({ kind: 'none' });
    // Moved into another category: a patch.
    expect(entryChange(entryOf(after, place), after, { ...place, categoryId: 'cat_2' })).toEqual({
      kind: 'patch',
      patch: { categoryId: 'cat_2' },
    });
  });

  it('names each drawing by the hashed key it was uploaded under, and keeps a saved one when none was', () => {
    expect(keyOf(url('product-xarrup.3f9a1c0b7d22.svg'))).toBe('product-xarrup.3f9a1c0b7d22.svg');
    expect(keyOf({ url: 'https://comandes.example/v1/illustrations/product-xarrup.svg?v=1#a' })).toBe(
      'product-xarrup.svg',
    );
    const uploaded = (fileName: string) => `${fileName.replace(/\.svg$/u, '')}.0123456789ab.svg`;
    expect(drawingKey('product-xarrup.svg', url('product-xarrup.svg'), uploaded)).toBe(
      'product-xarrup.0123456789ab.svg',
    );
    // Nothing uploaded in this run: the saved key, if it's of the same file; else the file name (a legacy key).
    expect(drawingKey('product-xarrup.svg', url('product-xarrup.3f9a1c0b7d22.svg'), undefined)).toBe(
      'product-xarrup.3f9a1c0b7d22.svg',
    );
    expect(drawingKey('product-xarrup.svg', url('product-xarrup.svg'), () => undefined)).toBe('product-xarrup.svg');
    expect(drawingKey('product-xarrup.svg', url('product-clara.3f9a1c0b7d22.svg'), undefined)).toBe(
      'product-xarrup.svg',
    );
    expect(drawingKey('product-xarrup.svg', undefined, undefined)).toBe('product-xarrup.svg');

    // A product saved with legacy keys differs once its files are uploaded hashed: it's saved, every drawing moving.
    const combinat = seedProduct('combinat');
    const created = saved(productBody(combinat, 'cat_1', undefined).body);
    const legacy = saved(productBody(combinat, 'cat_1', created).body);
    const hashed = productBody(combinat, 'cat_1', legacy, { keyFor: uploaded }).body;
    expect(sameProduct(hashed, legacy)).toBe(false);
    const keys = [
      hashed.illustrationKey,
      ...hashed.variants.map((variant) => variant.illustrationKey),
      ...hashed.optionGroups.flatMap((group) => group.options.map((option) => option.illustrationKey)),
      ...hashed.combinations.map((combination) => combination.illustrationKey),
    ].filter((key) => key !== undefined);
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.every((key) => key.endsWith('.0123456789ab.svg'))).toBe(true);
    // The same ids: only the drawings changed.
    expect(hashed.combinations.map((combination) => combination.id)).toEqual(
      legacy.combinations.map((combination) => combination.id),
    );
    // Saved so, a run that uploads nothing keeps the hashed keys; one with the same files has nothing to change.
    const after = saved(hashed);
    expect(sameProduct(productBody(combinat, 'cat_1', after).body, after)).toBe(true);
    expect(sameProduct(productBody(combinat, 'cat_1', after, { keyFor: uploaded }).body, after)).toBe(true);
    // Its entry, made before, differs in its drawings: the product's save brings them (follow-catalog.ts).
    const place = { stationId: 'sta_barra', categoryId: 'cat_1', sortOrder: 3 };
    expect(entryChange(entryOf(legacy, place), after, place)).toEqual({ kind: 'replace' });
  });
});
