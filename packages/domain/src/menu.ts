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
import type { LineName } from './line-name.ts';
import { type Cents, cents } from './money.ts';
import type { StockLink } from './stock-items.ts';
import type { Suggestion } from './suggestions.ts';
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
  /** Copied from the catalog: what one of a pick it names is called on orders (line-name.ts). */
  readonly lineName?: LineName;
  /** Each one ordered takes stock from this item (`stock-items.ts`). */
  readonly stockLink?: StockLink;
  /** Shown only, worked out from its stock item (`withStockAvailability`): true when it ran out. */
  readonly soldOut?: boolean;
  /** Shown only: how many more can be ordered, once `LOW_STOCK_THRESHOLD` or fewer are left («Queden N»). */
  readonly remaining?: number;
}

export interface MenuOption {
  readonly id: OptionId;
  readonly name: string;
  readonly priceDeltaCents: Cents;
  /** Stored: sold out by hand. Shown: that, or its stock item ran out (`withStockAvailability`). */
  readonly soldOut: boolean;
  /** Shown only, when sold out: `manual` (by hand, wins) or `stock` (its stock item ran out). */
  readonly soldOutCause?: SoldOutCause;
  readonly illustration?: Illustration;
  /** Copied from the catalog: what one of a pick it names is called on orders (line-name.ts). */
  readonly lineName?: LineName;
  /** Each one ordered takes stock from this item (`stock-items.ts`). */
  readonly stockLink?: StockLink;
  /** Shown only: how many more can be ordered, once `LOW_STOCK_THRESHOLD` or fewer are left («Queden N»). */
  readonly remaining?: number;
}

/** A choice offered with a product, with a minimum and maximum number of picks. No `max` means no limit. */
export interface MenuOptionGroup {
  readonly id: OptionGroupId;
  readonly name: string;
  readonly min: number;
  readonly max?: number;
  readonly options: readonly MenuOption[];
}

/**
 * A combination: its illustration shows when its variant (if any) and all its options are among the picks. One that
 * makes a whole pick is also a default suggestion (see `suggestCombinations`), labelled with its line name if it has one.
 */
export interface MenuCombination {
  readonly id: CombinationId;
  readonly variantId?: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly illustration: Illustration;
  /** E.g. «Gintònic» / «Gintònics»: what the pick is called on orders (line-name.ts) and the suggestion's label. */
  readonly lineName?: LineName;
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
  /** Up to 4 whole picks to offer in one tap, best first (`suggestCombinations`). Advisory. */
  readonly suggestions?: readonly Suggestion<Illustration>[];
  readonly illustration?: Illustration;
  /** Copied from the catalog: what one of it is called when nothing more specific names the pick (line-name.ts). */
  readonly lineName?: LineName;
  /**
   * Why it costs this now, set together with the price (ADR 0013): «Des de la Quina 3». Plain text, shown as is next to
   * the price, and kept on each line sold at it. Event-owned, like the prices: a catalog change never touches it.
   */
  readonly priceLabel?: string;
}

/** The longest a price label may be, after trimming. */
export const MAX_PRICE_LABEL_LENGTH = 40;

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
