import type { AvailabilityAudience, CategoryTone, IllustrationMediaType, OrderChannel, SoldOutCause } from './enums.ts';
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
 * - `unavailable` means "not on sale right now" (e.g. «Durant la quina») and is never shown as «Esgotat». With
 *   `audience: 'customers'` it's off sale to customers only: members still sell it as if it were available, and
 *   nothing about its stock changes (`availabilityFor`).
 */
export type Availability =
  | { readonly kind: 'available' }
  | { readonly kind: 'soldOut'; readonly cause: SoldOutCause }
  | { readonly kind: 'limited'; readonly remaining: number }
  | { readonly kind: 'unavailable'; readonly reason?: string; readonly audience?: AvailabilityAudience };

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
  /** Copied from the catalog. `false`: members only (ADR 0019), left out of what customers read. Absent: visible. */
  readonly customerVisible?: boolean;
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
  /** Copied from the catalog. `false`: members only (ADR 0019), left out of what customers read. Absent: visible. */
  readonly customerVisible?: boolean;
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
  /** `false`: members only (ADR 0019): customers never read it and can't order it. The event's own setting. */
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
  /** Copied from the catalog: its card's colour family, when not its category's. Apps use `tone ?? category.tone`. */
  readonly tone?: CategoryTone;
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

/**
 * Whether the entry can be added to an order at all (stock is checked per order, see `reserveStock`). Give it what one
 * channel sees (`availabilityFor`): as stored, an entry off sale to customers only isn't on sale.
 */
export function isOnSale(availability: Availability): boolean {
  return availability.kind === 'available' || (availability.kind === 'limited' && availability.remaining > 0);
}

/** Whether it's off sale to customers only (`audience: 'customers'`): members still sell it. */
export function isOffSaleToCustomersOnly(
  availability: Availability,
): availability is Extract<Availability, { readonly kind: 'unavailable' }> {
  return availability.kind === 'unavailable' && availability.audience === 'customers';
}

/**
 * The availability as one channel sees it: to members, an entry off sale to customers only is `available` (it has no
 * count of its own, so there's nothing else it could be). Everything else, and everything customers see, as stored.
 */
export function availabilityFor(availability: Availability, channel: OrderChannel): Availability {
  return channel === 'member' && isOffSaleToCustomersOnly(availability) ? { kind: 'available' } : availability;
}

/** A product with a single variant doesn't show it. */
export function showsVariants(entry: Pick<MenuEntry, 'variants'>): boolean {
  return entry.variants.length > 1;
}

/**
 * `limited` with nothing left is `soldOut` (cause `stock`); negative or fractional counts are rejected. An
 * `unavailable` keeps only what it has: no `reason` or `audience` key left undefined.
 */
export function normalizeAvailability(availability: Availability): Availability {
  if (availability.kind === 'unavailable') {
    const { reason, audience } = availability;
    return {
      kind: 'unavailable',
      ...(reason === undefined ? {} : { reason }),
      ...(audience === undefined ? {} : { audience }),
    };
  }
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

/** Whether customers may see and order it (ADR 0019): only `customerVisible: false` hides, so absent means yes. */
export function isCustomerVisible(item: { readonly customerVisible?: boolean }): boolean {
  return item.customerVisible !== false;
}

/** What `customerMenuEntry` looks at. Generic, so the API can pass its stored entries. */
export interface CustomerFilterableEntry {
  readonly customerVisible: boolean;
  readonly variants: readonly { readonly id: VariantId; readonly customerVisible?: boolean }[];
  readonly optionGroups: readonly {
    readonly min: number;
    readonly options: readonly { readonly id: OptionId; readonly customerVisible?: boolean }[];
  }[];
  readonly combinations: readonly { readonly variantId?: VariantId; readonly optionIds: readonly OptionId[] }[];
  readonly suggestions?: readonly { readonly variantId?: VariantId; readonly optionIds: readonly OptionId[] }[];
}

/**
 * A menu entry as customers see it (ADR 0019): without its members-only variants and options, and without the
 * combinations and suggestions that name one. Undefined, so left out, when the entry is members only, or when what's
 * left can't make a pick: no variant, or a group with fewer options than its minimum.
 */
export function customerMenuEntry<E extends CustomerFilterableEntry>(entry: E): E | undefined {
  if (!entry.customerVisible) return undefined;
  const hidden =
    entry.variants.some((variant) => !isCustomerVisible(variant)) ||
    entry.optionGroups.some((group) => group.options.some((option) => !isCustomerVisible(option)));
  if (!hidden) return entry;
  const variants = entry.variants.filter(isCustomerVisible);
  const optionGroups = entry.optionGroups.map((group) => ({
    ...group,
    options: group.options.filter(isCustomerVisible),
  }));
  if (variants.length === 0 || optionGroups.some((group) => group.options.length < group.min)) return undefined;
  const variantIds = new Set(variants.map((variant) => variant.id));
  const optionIds = new Set(optionGroups.flatMap((group) => group.options.map((option) => option.id)));
  const shown = (pick: { readonly variantId?: VariantId; readonly optionIds: readonly OptionId[] }): boolean =>
    (pick.variantId === undefined || variantIds.has(pick.variantId)) && pick.optionIds.every((id) => optionIds.has(id));
  const { suggestions } = entry;
  return {
    ...entry,
    variants,
    optionGroups,
    combinations: entry.combinations.filter(shown),
    ...(suggestions === undefined ? {} : { suggestions: suggestions.filter(shown) }),
  };
}
