import { illustrationFileName } from '@comandes/domain';

import type { SeedCategory, SeedProduct, SeedStockItem, SeedVariant } from './quina.ts';

/**
 * Bringing the catalog and the menus (their illustrations and line names too) in line with src/seed/quina.ts, for the seed (local and staging, writing D1 and
 * the rooms itself) and for scripts/production-data.ts (production, through the admin API). Plain data only, with no
 * runtime imports but @comandes/domain's, so the script can load it as it is.
 *
 * Things are found by name: a product, variant, option group or option by its name in quina.ts or one of its
 * `formerNames`, case aside. What's found keeps its id (and so the orders and menu entries that name it), and is
 * updated; what isn't is added; what quina.ts no longer lists is archived by the catalog's own rule (a product saved
 * without a variant or option archives it).
 *
 * Drawings: quina.ts names each by its file (`product-xarrup.svg`), and the catalog by its hashed key
 * (`product-xarrup.3f9a1c0b7d22.svg`, @comandes/domain › illustration-key.ts). `keyFor` gives the key a file was
 * uploaded under in this run; see `drawingKey`. A changed file is a new key, so the product that shows it differs,
 * is saved, and the save carries the new URL to every menu that isn't closed.
 */

export interface Illustrated {
  readonly illustration?: { readonly url: string };
}

/** A line name (ADR 0011), as saved. */
export interface SavedLineName {
  readonly one: string;
  readonly other: string;
}

/** Illustrated, and maybe with a line name. */
interface Named extends Illustrated {
  readonly lineName?: SavedLineName;
}

/** What a product or an entry may carry on top: its card's own colour (a category tone). */
interface Toned {
  readonly tone?: string;
}

/** Members only (ADR 0019) when `false`. */
interface Hideable {
  readonly customerVisible?: boolean;
}

/** A catalog product, as D1 or `GET /products` gives it, as far as the sync reads it. */
export interface SavedProduct extends Named, Toned, Hideable {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly categoryId: string;
  readonly alcohol: boolean;
  readonly archived?: boolean;
  readonly sortOrder?: number;
  readonly variants: readonly ({
    readonly id: string;
    readonly name: string;
    readonly defaultPriceCents: number;
  } & Named &
    Hideable)[];
  readonly optionGroups: readonly {
    readonly id: string;
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly ({
      readonly id: string;
      readonly name: string;
      readonly defaultPriceDeltaCents: number;
    } & Named &
      Hideable)[];
  }[];
  readonly combinations: readonly SavedCombination[];
}

interface SavedCombination {
  /** Left out by quina.ts's own shapes; D1 and the API always have one. */
  readonly id?: string;
  readonly variantId?: string;
  readonly optionIds: readonly string[];
  readonly illustration: { readonly url: string };
  readonly lineName?: SavedLineName;
}

interface StockLinked {
  readonly stockLink?: { readonly stockItemId: string; readonly quantity: number };
}

/** A menu entry, as the room or `GET …/menu/entries` gives it, as far as the sync reads it. */
export interface SavedEntry extends Named, Toned {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly description?: string;
  readonly alcohol: boolean;
  readonly categoryId: string;
  readonly stationId: string;
  readonly sortOrder: number;
  readonly variants: readonly ({
    readonly id: string;
    readonly name: string;
    readonly priceCents: number;
  } & Named &
    StockLinked &
    Hideable)[];
  readonly optionGroups: readonly {
    readonly id: string;
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly ({
      readonly id: string;
      readonly name: string;
      readonly priceDeltaCents: number;
    } & Named &
      StockLinked &
      Hideable)[];
  }[];
  readonly combinations: readonly SavedCombination[];
}

/** The whole product to save (the API's ProductInput, plus the seed's sort order), with plain string ids. */
export interface ProductBody {
  readonly name: string;
  readonly description?: string;
  readonly categoryId: string;
  readonly alcohol: boolean;
  /** Sent only as `false` (ADR 0019): left out, the API makes it visible. */
  readonly customerVisible?: false;
  readonly illustrationKey?: string;
  readonly lineName?: SavedLineName;
  readonly tone?: SeedProduct['tone'];
  readonly sortOrder?: number;
  readonly variants: readonly {
    readonly id?: string;
    readonly name: string;
    readonly defaultPriceCents: number;
    readonly illustrationKey?: string;
    readonly lineName?: SavedLineName;
    readonly customerVisible?: false;
  }[];
  readonly optionGroups: readonly {
    readonly id?: string;
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly {
      readonly id?: string;
      readonly name: string;
      readonly defaultPriceDeltaCents: number;
      readonly illustrationKey?: string;
      readonly lineName?: SavedLineName;
      readonly customerVisible?: false;
    }[];
  }[];
  readonly combinations: readonly {
    readonly id?: string;
    readonly variantId?: string;
    readonly optionIds: readonly string[];
    readonly illustrationKey: string;
    readonly lineName?: SavedLineName;
  }[];
}

export type IdKind = 'variant' | 'optionGroup' | 'option';

/**
 * The key an illustration's URL ends in: `…/v1/illustrations/product-cervesa.3f9a1c0b7d22.svg` →
 * `product-cervesa.3f9a1c0b7d22.svg` (a query or fragment left out).
 */
export function keyOf(illustration: { readonly url: string } | undefined): string | undefined {
  if (illustration === undefined) return undefined;
  const path = illustration.url.replace(/[?#].*$/u, '');
  const key = path.slice(path.lastIndexOf('/') + 1);
  return key === '' ? undefined : key;
}

/** The hashed key a file was uploaded under in this run (`product-xarrup.svg` → `product-xarrup.3f9a….svg`). */
export type KeyFor = (fileName: string) => string | undefined;

/**
 * The key for a drawing quina.ts names by its file: the one it was uploaded under in this run; else the one saved,
 * when it's of the same file (a run that uploads nothing keeps the keys it finds); else the file name itself (a
 * legacy key).
 */
export function drawingKey(
  fileName: string,
  saved: { readonly url: string } | undefined,
  keyFor: KeyFor | undefined,
): string {
  const uploaded = keyFor?.(fileName);
  if (uploaded !== undefined) return uploaded;
  const current = keyOf(saved);
  return current !== undefined && illustrationFileName(current) === fileName ? current : fileName;
}

function fold(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('ca');
}

/** Whether a saved name is this seed item's, or one it had before, case aside. */
export function isNamed(item: { readonly name: string; readonly formerNames?: readonly string[] }, name: string) {
  const wanted = fold(name);
  return [item.name, ...(item.formerNames ?? [])].some((candidate) => fold(candidate) === wanted);
}

/**
 * The saved category a seed category is: one by its name first, then one by a former name (to rename, keeping its id).
 */
export function findCategory<T extends { readonly name: string }>(
  category: SeedCategory,
  saved: readonly T[],
): T | undefined {
  return (
    saved.find((candidate) => isNamed({ name: category.name }, candidate.name)) ??
    saved.find((candidate) => isNamed(category, candidate.name))
  );
}

/** The saved product a seed product is: an active one first, then an archived one (to bring back). */
export function findProduct<T extends { readonly name: string; readonly archived?: boolean }>(
  product: SeedProduct,
  saved: readonly T[],
): T | undefined {
  const named = saved.filter((candidate) => isNamed(product, candidate.name));
  return named.find((candidate) => candidate.archived !== true) ?? named[0];
}

function withKey<T extends object>(value: T, key: string | undefined): T & { illustrationKey?: string } {
  return key === undefined ? value : { ...value, illustrationKey: key };
}

function withLineName<T extends object>(
  value: T,
  lineName: SavedLineName | undefined,
): T & { lineName?: SavedLineName } {
  return lineName === undefined ? value : { ...value, lineName };
}

/** A line name to compare: absent and undefined are the same. */
function nameShape(lineName: SavedLineName | undefined) {
  return lineName === undefined ? undefined : { one: lineName.one, other: lineName.other };
}

/** Members only to compare (ADR 0019): `false`, or undefined for visible, whether it says `true` or nothing. */
function hiddenShape(item: Hideable): false | undefined {
  return item.customerVisible === false ? false : undefined;
}

/** `customerVisible: false` for a members-only seed item, nothing otherwise. */
function hidden(item: { readonly customerVisible?: false }): { readonly customerVisible?: false } {
  return item.customerVisible === false ? { customerVisible: false } : {};
}

/**
 * The whole product as quina.ts wants it, keeping the ids `saved` has for the same variants, groups and options.
 * `mint` gives new ones an id up front (the seed, which writes D1 itself); without it they go without one, the API makes
 * them, and a combination naming them waits for a second save (`ready` is false until then). Drawings get their keys
 * by `drawingKey`, with `keyFor`.
 */
export function productBody(
  product: SeedProduct,
  categoryId: string,
  saved: SavedProduct | undefined,
  options: { readonly sortOrder?: number; readonly mint?: (kind: IdKind) => string; readonly keyFor?: KeyFor } = {},
): { readonly body: ProductBody; readonly ready: boolean } {
  const { mint, keyFor } = options;
  const id = (kind: IdKind, found: { readonly id: string } | undefined) => {
    const value = found?.id ?? mint?.(kind);
    return value === undefined ? {} : { id: value };
  };
  const drawing = (fileName: string | undefined, found: Illustrated | undefined) =>
    fileName === undefined ? undefined : drawingKey(fileName, found?.illustration, keyFor);
  const forms: readonly SeedVariant[] = product.variants ?? [{ key: product.key, name: product.name }];
  // A product with one form keeps its only variant, whatever it was called (it's named like the product).
  const only = forms.length === 1 && saved?.variants.length === 1 ? saved.variants[0] : undefined;
  const variants = forms.map((variant) => {
    const found = saved?.variants.find((candidate) => isNamed(variant, candidate.name)) ?? only;
    return withLineName(
      withKey(
        { ...id('variant', found), name: variant.name, defaultPriceCents: product.priceCents, ...hidden(variant) },
        drawing(variant.illustration, found),
      ),
      variant.lineName,
    );
  });
  const optionGroups = (product.groups ?? []).map((group) => {
    const savedGroup = saved?.optionGroups.find((candidate) => isNamed(group, candidate.name));
    return {
      ...id('optionGroup', savedGroup),
      name: group.name,
      min: group.min,
      ...(group.max === undefined ? {} : { max: group.max }),
      options: group.options.map((option) => {
        const found = savedGroup?.options.find((candidate) => isNamed(option, candidate.name));
        return withLineName(
          withKey(
            {
              ...id('option', found),
              name: option.name,
              defaultPriceDeltaCents: option.deltaCents,
              ...hidden(option),
            },
            drawing(option.illustration, found),
          ),
          option.lineName,
        );
      }),
    };
  });
  // Combinations name options (and a variant) by their keys in quina.ts.
  const optionIdsByKey = new Map<string, (string | undefined)[]>();
  for (const [groupIndex, group] of (product.groups ?? []).entries()) {
    for (const [optionIndex, option] of group.options.entries()) {
      const optionId = optionGroups[groupIndex]?.options[optionIndex]?.id;
      optionIdsByKey.set(option.key, [...(optionIdsByKey.get(option.key) ?? []), optionId]);
    }
  }
  let ready = true;
  const combinations = (product.combinations ?? []).flatMap((combination) => {
    const optionIds = combination.options.map((key) => {
      const found = optionIdsByKey.get(key) ?? [];
      if (found.length !== 1) throw new Error(`${product.name}: «${key}» names ${String(found.length)} options`);
      return found[0];
    });
    const variantIndex =
      combination.variant === undefined ? -1 : forms.findIndex((variant) => variant.key === combination.variant);
    if (combination.variant !== undefined && variantIndex === -1) {
      throw new Error(`${product.name}: no variant «${combination.variant}»`);
    }
    const variantId = variantIndex === -1 ? undefined : variants[variantIndex]?.id;
    const ids = optionIds.filter((value) => value !== undefined);
    if (ids.length !== optionIds.length || (variantIndex !== -1 && variantId === undefined)) {
      ready = false;
      return [];
    }
    // The saved combination of the same pick keeps its id, so saving the same product again changes no entry.
    const pick = [...ids].sort().join(',');
    const found = saved?.combinations.find(
      (candidate) => candidate.variantId === variantId && [...candidate.optionIds].sort().join(',') === pick,
    );
    return [
      {
        ...(found?.id === undefined ? {} : { id: found.id }),
        ...(variantId === undefined ? {} : { variantId }),
        optionIds: ids,
        illustrationKey: drawingKey(combination.illustration, found?.illustration, keyFor),
        ...(combination.lineName === undefined ? {} : { lineName: combination.lineName }),
      },
    ];
  });
  const productKey = drawing(product.illustration, saved);
  const body: ProductBody = {
    name: product.name,
    ...(product.description === undefined ? {} : { description: product.description }),
    categoryId,
    alcohol: product.alcohol ?? false,
    ...hidden(product),
    ...(productKey === undefined ? {} : { illustrationKey: productKey }),
    ...(product.lineName === undefined ? {} : { lineName: product.lineName }),
    ...(product.tone === undefined ? {} : { tone: product.tone }),
    ...(options.sortOrder === undefined ? {} : { sortOrder: options.sortOrder }),
    variants,
    optionGroups,
    combinations,
  };
  return { body, ready };
}

function combinationShape(combination: SavedCombination) {
  return {
    variantId: combination.variantId,
    optionIds: [...combination.optionIds],
    illustration: keyOf(combination.illustration),
    lineName: nameShape(combination.lineName),
  };
}

/** A saved product, in `ProductBody`'s shape, to compare. */
function savedShape(saved: SavedProduct, sortOrder: boolean) {
  return {
    name: saved.name,
    description: saved.description,
    categoryId: saved.categoryId,
    alcohol: saved.alcohol,
    hidden: hiddenShape(saved),
    illustration: keyOf(saved.illustration),
    lineName: nameShape(saved.lineName),
    tone: saved.tone,
    sortOrder: sortOrder ? saved.sortOrder : undefined,
    variants: saved.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      price: variant.defaultPriceCents,
      illustration: keyOf(variant.illustration),
      lineName: nameShape(variant.lineName),
      hidden: hiddenShape(variant),
    })),
    optionGroups: saved.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      min: group.min,
      max: group.max,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        delta: option.defaultPriceDeltaCents,
        illustration: keyOf(option.illustration),
        lineName: nameShape(option.lineName),
        hidden: hiddenShape(option),
      })),
    })),
    combinations: saved.combinations.map(combinationShape),
  };
}

function bodyShape(body: ProductBody) {
  return {
    name: body.name,
    description: body.description,
    categoryId: body.categoryId,
    alcohol: body.alcohol,
    hidden: hiddenShape(body),
    illustration: body.illustrationKey,
    lineName: nameShape(body.lineName),
    tone: body.tone,
    sortOrder: body.sortOrder,
    variants: body.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      price: variant.defaultPriceCents,
      illustration: variant.illustrationKey,
      lineName: nameShape(variant.lineName),
      hidden: hiddenShape(variant),
    })),
    optionGroups: body.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      min: group.min,
      max: group.max,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        delta: option.defaultPriceDeltaCents,
        illustration: option.illustrationKey,
        lineName: nameShape(option.lineName),
        hidden: hiddenShape(option),
      })),
    })),
    combinations: body.combinations.map((combination) => ({
      variantId: combination.variantId,
      optionIds: [...combination.optionIds],
      illustration: combination.illustrationKey,
      lineName: nameShape(combination.lineName),
    })),
  };
}

/** Whether saving `body` would change `saved` (undefined fields and absent ones count as the same). */
export function sameProduct(body: ProductBody, saved: SavedProduct): boolean {
  return JSON.stringify(bodyShape(body)) === JSON.stringify(savedShape(saved, body.sortOrder !== undefined));
}

/** What an entry copies from its product, without prices: when it differs, the entry is made again. */
function structureOf(item: SavedEntry | SavedProduct) {
  return {
    name: item.name,
    description: item.description,
    illustration: keyOf(item.illustration),
    lineName: nameShape(item.lineName),
    tone: item.tone,
    variants: item.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      illustration: keyOf(variant.illustration),
      lineName: nameShape(variant.lineName),
      hidden: hiddenShape(variant),
    })),
    optionGroups: item.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      min: group.min,
      max: group.max,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        illustration: keyOf(option.illustration),
        lineName: nameShape(option.lineName),
        hidden: hiddenShape(option),
      })),
    })),
    combinations: item.combinations.map(combinationShape),
  };
}

export interface EntryPlace {
  readonly stationId: string;
  readonly categoryId: string;
  readonly sortOrder: number;
}

/** A PATCH that brings an entry's prices, place and alcohol flag in line with its product (absolute values). */
export interface EntryPatch {
  prices?: {
    variants?: { variantId: string; priceCents: number }[];
    options?: { optionId: string; priceDeltaCents: number }[];
  };
  stationId?: string;
  categoryId?: string;
  sortOrder?: number;
  alcohol?: boolean;
}

/**
 * How an entry differs from its (saved) product and its place on the menu:
 * - `replace`: what it copied from the product differs (name, description, illustrations, line names, tone,
 *   variants, options, combinations). Saving the product makes most of that flow into the entry, keeping its id
 *   (src/features/menu/follow-catalog.ts); what's still `replace` after a save is what the flow leaves for an open
 *   event (a variant, option or group taken away or tightened), so the entry is made again from the product;
 * - `patch`: only prices, the station, the category, the order or the alcohol flag, which a PATCH sets;
 * - `none`.
 */
export function entryChange(
  entry: SavedEntry,
  product: SavedProduct,
  place: EntryPlace,
): { readonly kind: 'none' } | { readonly kind: 'replace' } | { readonly kind: 'patch'; readonly patch: EntryPatch } {
  if (JSON.stringify(structureOf(entry)) !== JSON.stringify(structureOf(product))) return { kind: 'replace' };
  const patch: EntryPatch = {};
  const variants = product.variants.flatMap((variant) => {
    const current = entry.variants.find((candidate) => candidate.id === variant.id);
    return current?.priceCents === variant.defaultPriceCents
      ? []
      : [{ variantId: variant.id, priceCents: variant.defaultPriceCents }];
  });
  const options = product.optionGroups.flatMap((group) =>
    group.options.flatMap((option) => {
      const current = entry.optionGroups.flatMap((g) => g.options).find((candidate) => candidate.id === option.id);
      return current?.priceDeltaCents === option.defaultPriceDeltaCents
        ? []
        : [{ optionId: option.id, priceDeltaCents: option.defaultPriceDeltaCents }];
    }),
  );
  if (variants.length > 0 || options.length > 0) {
    patch.prices = {
      ...(variants.length === 0 ? {} : { variants }),
      ...(options.length === 0 ? {} : { options }),
    };
  }
  if (entry.stationId !== place.stationId) patch.stationId = place.stationId;
  if (entry.categoryId !== place.categoryId) patch.categoryId = place.categoryId;
  if (entry.sortOrder !== place.sortOrder) patch.sortOrder = place.sortOrder;
  if (entry.alcohol !== product.alcohol) patch.alcohol = product.alcohol;
  return Object.keys(patch).length === 0 ? { kind: 'none' } : { kind: 'patch', patch };
}

/** A stock-links PATCH (`MenuEntryPatch.stockLinks`), with plain string ids. */
export interface StockLinksPatch {
  variants?: { variantId: string; stockItemId: string; quantity: number }[];
  options?: { optionId: string; stockItemId: string; quantity: number }[];
}

/**
 * The links quina.ts's stock items want on one entry (its product's variants and options, found by name), as a PATCH
 * of only those that differ; undefined when they're all in place. Links quina.ts doesn't name are left alone.
 * `stockItemIdOf` gives the event's item for a seed item's key (undefined: not made yet, so nothing to link).
 */
export function stockLinksPatch(
  product: SeedProduct,
  entry: SavedEntry,
  items: readonly SeedStockItem[],
  stockItemIdOf: (key: string) => string | undefined,
): StockLinksPatch | undefined {
  const patch: StockLinksPatch = {};
  const differs = (current: StockLinked['stockLink'], stockItemId: string, quantity: number) =>
    current?.stockItemId !== stockItemId || current.quantity !== quantity;
  for (const item of items) {
    const stockItemId = stockItemIdOf(item.key);
    if (stockItemId === undefined) continue;
    for (const link of item.links) {
      if (link.product !== product.key) continue;
      const quantity = link.quantity ?? 1;
      if ('variant' in link) {
        const seed = product.variants?.find((variant) => variant.key === link.variant);
        const variant = seed === undefined ? undefined : entry.variants.find((v) => isNamed(seed, v.name));
        if (variant === undefined) throw new Error(`${product.name}: no variant «${link.variant}» on the menu`);
        if (differs(variant.stockLink, stockItemId, quantity)) {
          (patch.variants ??= []).push({ variantId: variant.id, stockItemId, quantity });
        }
        continue;
      }
      const seedGroup = product.groups?.find((group) => group.key === link.group);
      const seed = seedGroup?.options.find((option) => option.key === link.option);
      const group = seedGroup === undefined ? undefined : entry.optionGroups.find((g) => isNamed(seedGroup, g.name));
      const option = seed === undefined ? undefined : group?.options.find((o) => isNamed(seed, o.name));
      if (option === undefined) {
        throw new Error(`${product.name}: no option «${link.group}/${link.option}» on the menu`);
      }
      if (differs(option.stockLink, stockItemId, quantity)) {
        (patch.options ??= []).push({ optionId: option.id, stockItemId, quantity });
      }
    }
  }
  return patch.variants === undefined && patch.options === undefined ? undefined : patch;
}
