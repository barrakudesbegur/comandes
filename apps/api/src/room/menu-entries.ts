import { MenuEntry } from '@comandes/contract';
import { type MenuEntryId, normalizeAvailability, type StationId } from '@comandes/domain';

import type { ProductView } from '../db/catalog.ts';
import type { MenuEntryDoc } from './state.ts';

/**
 * Making a menu entry from a catalog product: the product's structure, illustrations, line names, tone and default prices
 * are copied into the entry, which is then edited per event (prices, availability, stock). Used by the seed, by
 * copying events, and by W2's `createMenuEntry`.
 */
export interface EntryOptions {
  readonly id: MenuEntryId;
  readonly stationId: StationId;
  readonly sortOrder: number;
  readonly categoryId?: ProductView['categoryId'];
  readonly customerVisible?: boolean;
  readonly vatRate?: number;
  readonly availability?: MenuEntryDoc['availability'];
  readonly variantPrices?: ReadonlyMap<string, number>;
  readonly optionDeltas?: ReadonlyMap<string, number>;
  readonly now: string;
}

export function entryFromProduct(product: ProductView, options: EntryOptions): MenuEntryDoc {
  const availability = normalizeAvailability(options.availability ?? { kind: 'available' });
  const entry = {
    id: options.id,
    productId: product.id,
    categoryId: options.categoryId ?? product.categoryId,
    stationId: options.stationId,
    name: product.name,
    ...(product.description === undefined ? {} : { description: product.description }),
    alcohol: product.alcohol,
    vatRate: options.vatRate ?? product.defaultVatRate,
    allowNotes: product.allowNotes,
    customerVisible: options.customerVisible ?? product.customerVisible,
    sortOrder: options.sortOrder,
    availability,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      priceCents: options.variantPrices?.get(variant.id) ?? variant.defaultPriceCents,
      ...(variant.illustration === undefined ? {} : { illustration: variant.illustration }),
      ...(variant.lineName === undefined ? {} : { lineName: variant.lineName }),
      ...(variant.customerVisible === false ? { customerVisible: false } : {}),
    })),
    optionGroups: product.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      min: group.min,
      ...(group.max === undefined ? {} : { max: group.max }),
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        priceDeltaCents: options.optionDeltas?.get(option.id) ?? option.defaultPriceDeltaCents,
        soldOut: false,
        ...(option.illustration === undefined ? {} : { illustration: option.illustration }),
        ...(option.lineName === undefined ? {} : { lineName: option.lineName }),
        ...(option.customerVisible === false ? { customerVisible: false } : {}),
      })),
    })),
    combinations: product.combinations.map((combination) => ({
      id: combination.id,
      ...(combination.variantId === undefined ? {} : { variantId: combination.variantId }),
      optionIds: [...combination.optionIds],
      illustration: combination.illustration,
      ...(combination.lineName === undefined ? {} : { lineName: combination.lineName }),
    })),
    ...(product.illustration === undefined ? {} : { illustration: product.illustration }),
    ...(product.lineName === undefined ? {} : { lineName: product.lineName }),
    ...(product.tone === undefined ? {} : { tone: product.tone }),
    updatedAt: options.now,
  };
  // Parsed, not cast: the catalog's plain numbers become the contract's branded cents and VAT rates.
  return MenuEntry.parse(entry);
}
