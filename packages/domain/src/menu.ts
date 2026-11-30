import type { IllustrationMediaType, SoldOutCause } from './enums.ts';
import type {
  CategoryId,
  CombinationId,
  MenuEntryId,
  OptionGroupId,
  OptionId,
  ProductId,
  StationId,
  VariantId,
} from './ids.ts';
import { type Cents, cents } from './money.ts';
import type { VatRate } from './vat.ts';

/** An illustration file (SVG, PNG or WebP in R2), as a URL the apps can load. */
export interface Illustration {
  readonly url: string;
  readonly mediaType: IllustrationMediaType;
}

/**
 * Whether a menu entry can be ordered now.
 * - `soldOut` is shown as «Esgotat». Its `cause` says whether cancelled units can bring it back.
 * - `limited` counts down as orders are created; at 0 it becomes `soldOut` with cause `stock`.
 * - `unavailable` means "not on sale right now" (e.g. «Durant la quina») and is never shown as «Esgotat».
 */
export type Availability =
  | { readonly kind: 'available' }
  | { readonly kind: 'soldOut'; readonly cause: SoldOutCause }
  | { readonly kind: 'limited'; readonly remaining: number }
  | { readonly kind: 'unavailable'; readonly reason?: string };

export interface MenuVariant {
  readonly id: VariantId;
  readonly name: string;
  readonly priceCents: Cents;
  readonly illustration?: Illustration;
}

export interface MenuOption {
  readonly id: OptionId;
  readonly name: string;
  readonly priceDeltaCents: Cents;
  readonly soldOut: boolean;
  readonly illustration?: Illustration;
}

/** A choice offered with a product, with a minimum and maximum number of picks. No `max` means no limit. */
export interface MenuOptionGroup {
  readonly id: OptionGroupId;
  readonly name: string;
  readonly min: number;
  readonly max?: number;
  readonly options: readonly MenuOption[];
}

/** A combination illustration: shown when its variant (if any) and all its options are among the picks. */
export interface MenuCombination {
  readonly id: CombinationId;
  readonly variantId?: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly illustration: Illustration;
}

/** A product as offered on one event's menu, with its prices there. The shape the API's menu returns. */
export interface MenuEntry {
  readonly id: MenuEntryId;
  readonly productId: ProductId;
  readonly categoryId: CategoryId;
  readonly stationId: StationId;
  readonly name: string;
  readonly description?: string;
  readonly alcohol: boolean;
  readonly vatRate: VatRate;
  readonly allowNotes: boolean;
  readonly customerVisible: boolean;
  readonly sortOrder: number;
  readonly availability: Availability;
  readonly variants: readonly MenuVariant[];
  readonly optionGroups: readonly MenuOptionGroup[];
  readonly combinations: readonly MenuCombination[];
  readonly illustration?: Illustration;
}

/** How many entries left triggers the "last ones" push to managers. */
export const LOW_STOCK_THRESHOLD = 5;

/** Whether the entry can be added to an order at all (stock is checked per order, see `reserveStock`). */
export function isOnSale(availability: Availability): boolean {
  return availability.kind === 'available' || (availability.kind === 'limited' && availability.remaining > 0);
}

/** A product with a single variant doesn't show it. */
export function showsVariants(entry: Pick<MenuEntry, 'variants'>): boolean {
  return entry.variants.length > 1;
}

/** `limited` with nothing left is `soldOut` (cause `stock`); negative or fractional counts are rejected. */
export function normalizeAvailability(availability: Availability): Availability {
  if (availability.kind !== 'limited') return availability;
  if (!Number.isSafeInteger(availability.remaining) || availability.remaining < 0) {
    throw new RangeError(`remaining must be a whole number of 0 or more, got ${String(availability.remaining)}`);
  }
  return availability.remaining === 0 ? { kind: 'soldOut', cause: 'stock' } : availability;
}

/** The lowest price the entry can be ordered at, for «des de 3,50 €»: its cheapest variant plus the cheapest required picks. */
export function fromPriceCents(entry: Pick<MenuEntry, 'variants' | 'optionGroups'>): Cents | undefined {
  if (entry.variants.length === 0) return undefined;
  let total = Math.min(...entry.variants.map((variant) => variant.priceCents));
  for (const group of entry.optionGroups) {
    const deltas = group.options.map((option) => option.priceDeltaCents).sort((a, b) => a - b);
    for (const delta of deltas.slice(0, group.min)) total += delta;
  }
  return cents(total);
}
