import type { NotificationKind } from './enums.ts';
import type { MenuEntryId, OptionId, StockItemId, VariantId } from './ids.ts';
import { LOW_STOCK_THRESHOLD, type MenuEntry, type MenuOption, type MenuVariant } from './menu.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * Stock items (domain.md › Stock items): one physical thing counted for the event, such as the Nestea cans. The same
 * can is sold as Refresc · Nestea and as the Nestea in a Combinat, so both are linked to one item and take from one
 * count.
 *
 * - A variant or an option may be linked to a stock item, with a quantity per unit (1 by default). «Estoc» sets an
 *   item's links as a whole, picked from the menu (`withStockItemLinks`); the menu editor sets one at a time.
 * - A line takes, from each item, its variant's and its options' links × the line's quantity, when the order is
 *   created and in the same step, all or nothing for the whole order (`reserveStockItems`).
 * - Not enough left: the order is refused with `soldOut` (a variant's item) or `optionSoldOut` (an option's), saying
 *   how many more of it can be ordered.
 * - The line keeps what it took (`stockItems` on its snapshot). A cancelled or expired order, or a removed line, gives
 *   back exactly that (`restoreStockItems`), so later changes to the links never skew the count.
 * - An item with no count (`remaining` absent) limits nothing and is never taken from.
 * - Shown: a linked variant or option whose item can't cover one more unit is sold out (cause `stock`), and with
 *   `LOW_STOCK_THRESHOLD` or fewer left it shows «Queden N» (`withStockAvailability`).
 *
 * The event's Durable Object handles one request at a time, so "check, then take" is one step: two orders for the last
 * can, one through Refresc and one through Combinat, are two calls in a row, and the second is refused.
 */

export const MAX_STOCK_COUNT = 100_000;
export const MAX_STOCK_LINK_QUANTITY = 100;
export const MAX_STOCK_ITEM_NAME_LENGTH = 40;

export interface StockItem {
  readonly id: StockItemId;
  readonly name: string;
  /** Units left. Absent: not counted, so it limits nothing. */
  readonly remaining?: number;
  /** The count it started with: the first count it was given. Shown as «de 25». */
  readonly initial?: number;
}

/** A variant's or an option's link: each unit ordered takes `quantity` units of the item. */
export interface StockLink {
  readonly stockItemId: StockItemId;
  readonly quantity: number;
}

/** Units of one stock item: what a line took (for all its units), or what goes back. */
export interface StockItemQuantity {
  readonly stockItemId: StockItemId;
  readonly quantity: number;
}

/** Where a claim on a stock item comes from: the line's variant or one of its options. */
export type StockSource =
  | { readonly kind: 'variant'; readonly variantId: VariantId }
  | { readonly kind: 'option'; readonly optionId: OptionId };

/** One link of one line: `units` of the variant or option, each taking `link.quantity` units of the item. */
export interface StockClaim {
  readonly menuEntryId: MenuEntryId;
  readonly source: StockSource;
  readonly link: StockLink;
  readonly units: number;
}

export interface StockItemChange {
  readonly stockItemId: StockItemId;
  readonly before: number;
  readonly after: number;
  /** `lowStock` when it reaches `LOW_STOCK_THRESHOLD` left, `soldOut` at 0. */
  readonly notifications: readonly NotificationKind[];
}

export type StockItemLookup = (stockItemId: StockItemId) => StockItem | undefined;

type LinkedEntry = Pick<MenuEntry, 'id' | 'variants' | 'optionGroups'>;

/** A whole number from 0 to `MAX_STOCK_COUNT`: a count a member may set. */
export function isStockCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_STOCK_COUNT;
}

/** A whole number from 1 to `MAX_STOCK_LINK_QUANTITY`: how many units of an item one unit takes. */
export function isStockLinkQuantity(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_STOCK_LINK_QUANTITY;
}

/** The claims one line makes: its variant's link, then its options' links in the order picked. */
export function lineStockClaims(
  entry: LinkedEntry,
  variantId: VariantId,
  optionIds: readonly OptionId[],
  units: number,
): StockClaim[] {
  const claims: StockClaim[] = [];
  const variant = entry.variants.find((candidate) => candidate.id === variantId);
  if (variant?.stockLink !== undefined) {
    claims.push({ menuEntryId: entry.id, source: { kind: 'variant', variantId }, link: variant.stockLink, units });
  }
  const options = new Map(entry.optionGroups.flatMap((group) => group.options.map((option) => [option.id, option])));
  for (const optionId of optionIds) {
    const link = options.get(optionId)?.stockLink;
    if (link !== undefined) claims.push({ menuEntryId: entry.id, source: { kind: 'option', optionId }, link, units });
  }
  return claims;
}

/** Adds up quantities per item, keeping the order each item first appeared in. Zero and negative ones are dropped. */
export function sumStockItemQuantities(quantities: Iterable<StockItemQuantity>): StockItemQuantity[] {
  const totals = new Map<StockItemId, number>();
  for (const { stockItemId, quantity } of quantities) {
    if (quantity <= 0) continue;
    totals.set(stockItemId, (totals.get(stockItemId) ?? 0) + quantity);
  }
  return [...totals].map(([stockItemId, quantity]) => ({ stockItemId, quantity }));
}

/** What the claims take from counted items, per item. Claims on items with no count take nothing. */
export function claimedQuantities(itemOf: StockItemLookup, claims: Iterable<StockClaim>): StockItemQuantity[] {
  const quantities: StockItemQuantity[] = [];
  for (const claim of claims) {
    if (itemOf(claim.link.stockItemId)?.remaining === undefined) continue;
    quantities.push({ stockItemId: claim.link.stockItemId, quantity: claim.link.quantity * claim.units });
  }
  return sumStockItemQuantities(quantities);
}

function notificationsFor(before: number, after: number): NotificationKind[] {
  if (after === before) return [];
  if (after === 0) return ['soldOut'];
  if (before > LOW_STOCK_THRESHOLD && after <= LOW_STOCK_THRESHOLD) return ['lowStock'];
  return [];
}

function shortage(claim: StockClaim, left: number): DomainProblem {
  const remaining = Math.floor(left / claim.link.quantity);
  const { stockItemId } = claim.link;
  return claim.source.kind === 'variant'
    ? {
        code: 'soldOut',
        menuEntryId: claim.menuEntryId,
        variantId: claim.source.variantId,
        stockItemId,
        remaining,
        requested: claim.units,
      }
    : {
        code: 'optionSoldOut',
        menuEntryId: claim.menuEntryId,
        optionId: claim.source.optionId,
        stockItemId,
        remaining,
        requested: claim.units,
      };
}

/**
 * Takes a whole order's claims from the stock items, all or nothing. Claims on the same item add up in the order
 * given, so the first one that doesn't fit is the one refused: with 1 Nestea left, a Refresc · Nestea and a Combinat
 * with Nestea in one order fail on the Combinat, saying 0 are left. Items with no count, or unknown, limit nothing.
 */
export function reserveStockItems(
  itemOf: StockItemLookup,
  claims: Iterable<StockClaim>,
): Result<readonly StockItemChange[], DomainProblem> {
  const left = new Map<StockItemId, { readonly before: number; after: number }>();
  for (const claim of claims) {
    const { stockItemId, quantity } = claim.link;
    const remaining = itemOf(stockItemId)?.remaining;
    if (remaining === undefined) continue;
    const tally = left.get(stockItemId) ?? { before: remaining, after: remaining };
    const needed = quantity * claim.units;
    if (needed > tally.after) return err(shortage(claim, tally.after));
    tally.after -= needed;
    left.set(stockItemId, tally);
  }
  const changes: StockItemChange[] = [];
  for (const [stockItemId, { before, after }] of left) {
    if (after === before) continue;
    changes.push({ stockItemId, before, after, notifications: notificationsFor(before, after) });
  }
  return ok(changes);
}

/**
 * Gives units back to the items (a cancelled or expired order, a removed line). Only counted items change: an item
 * whose count was taken off since has nothing to add to.
 */
export function restoreStockItems(itemOf: StockItemLookup, quantities: Iterable<StockItemQuantity>): StockItemChange[] {
  const changes: StockItemChange[] = [];
  for (const { stockItemId, quantity } of sumStockItemQuantities(quantities)) {
    const remaining = itemOf(stockItemId)?.remaining;
    if (remaining === undefined) continue;
    const after = Math.min(MAX_STOCK_COUNT, remaining + quantity);
    if (after !== remaining) changes.push({ stockItemId, before: remaining, after, notifications: [] });
  }
  return changes;
}

/** A count changed by hand: set to an absolute value, or adjusted by ± (never below 0 or above the maximum). */
export function adjustedCount(remaining: number, delta: number): number {
  return Math.min(MAX_STOCK_COUNT, Math.max(0, remaining + delta));
}

/** How many more units of a variant or option its link allows. Undefined when it has none, or the item isn't counted. */
export function unitsLeft(link: StockLink | undefined, itemOf: StockItemLookup): number | undefined {
  if (link === undefined) return undefined;
  const remaining = itemOf(link.stockItemId)?.remaining;
  return remaining === undefined ? undefined : Math.floor(remaining / link.quantity);
}

function variantView(variant: MenuVariant, itemOf: StockItemLookup, threshold: number): MenuVariant {
  const { soldOut: _soldOut, remaining: _remaining, ...stored } = variant;
  const left = unitsLeft(variant.stockLink, itemOf);
  if (left === undefined) return stored;
  return { ...stored, soldOut: left === 0, ...(left <= threshold ? { remaining: left } : {}) };
}

function optionView(option: MenuOption, itemOf: StockItemLookup, threshold: number): MenuOption {
  // Stored, `soldOut` is the manual mark; shown, it's that or the stock running out.
  const { soldOutCause, remaining: _remaining, ...stored } = option;
  const manual = soldOutCause === 'stock' ? false : option.soldOut;
  const left = unitsLeft(option.stockLink, itemOf);
  const stockOut = left === 0;
  return {
    ...stored,
    soldOut: manual || stockOut,
    ...(manual ? { soldOutCause: 'manual' as const } : stockOut ? { soldOutCause: 'stock' as const } : {}),
    ...(left !== undefined && left <= threshold ? { remaining: left } : {}),
  };
}

/**
 * A menu entry as shown, from the entry as stored: each variant and option linked to a counted item gets its derived
 * `soldOut` and, with `threshold` or fewer left, `remaining` («Queden N»). An option sold out by hand stays sold out
 * (cause `manual`). Fields derived before are worked out again, so it can take a shown entry too.
 */
export function withStockAvailability<E extends LinkedEntry>(
  entry: E,
  itemOf: StockItemLookup,
  threshold: number = LOW_STOCK_THRESHOLD,
): E {
  return {
    ...entry,
    variants: entry.variants.map((variant) => variantView(variant, itemOf, threshold)),
    optionGroups: entry.optionGroups.map((group) => ({
      ...group,
      options: group.options.map((option) => optionView(option, itemOf, threshold)),
    })),
  };
}

/**
 * An entry as stored: the derived fields of `withStockAvailability` taken off, and each option's `soldOut` back to its
 * manual mark.
 */
export function withoutStockAvailability<E extends LinkedEntry>(entry: E): E {
  return {
    ...entry,
    variants: entry.variants.map(({ soldOut: _soldOut, remaining: _remaining, ...variant }) => variant),
    optionGroups: entry.optionGroups.map((group) => ({
      ...group,
      options: group.options.map(({ soldOutCause, remaining: _remaining, ...option }) =>
        soldOutCause === 'stock' ? { ...option, soldOut: false } : option,
      ),
    })),
  };
}

// A stock item's links, set from «Estoc» ---------------------------------------------------------------------------

/**
 * One variant or option of a menu entry that takes from a stock item, `quantity` units each (1 when absent). «Estoc»
 * picks them from the menu: Refresc · Nestea and the Combinat's Nestea, together.
 */
export type StockLinkTarget =
  | {
      readonly kind: 'variant';
      readonly menuEntryId: MenuEntryId;
      readonly variantId: VariantId;
      readonly quantity?: number;
    }
  | {
      readonly kind: 'option';
      readonly menuEntryId: MenuEntryId;
      readonly optionId: OptionId;
      readonly quantity?: number;
    };

/** Why a target can't be linked: its entry isn't on the menu, or the entry has no such variant or option. */
export type StockLinkTargetIssue =
  | { readonly index: number; readonly issue: 'unknownEntry'; readonly menuEntryId: MenuEntryId }
  | { readonly index: number; readonly issue: 'unknownVariant' | 'unknownOption'; readonly menuEntryId: MenuEntryId };

/** The first target that names an entry, variant or option the menu hasn't got. Undefined when they all exist. */
export function stockLinkTargetIssue(
  entryOf: (menuEntryId: MenuEntryId) => LinkedEntry | undefined,
  targets: readonly StockLinkTarget[],
): StockLinkTargetIssue | undefined {
  for (const [index, target] of targets.entries()) {
    const entry = entryOf(target.menuEntryId);
    if (entry === undefined) return { index, issue: 'unknownEntry', menuEntryId: target.menuEntryId };
    const known =
      target.kind === 'variant'
        ? entry.variants.some((variant) => variant.id === target.variantId)
        : entry.optionGroups.some((group) => group.options.some((option) => option.id === target.optionId));
    if (!known) {
      return {
        index,
        issue: target.kind === 'variant' ? 'unknownVariant' : 'unknownOption',
        menuEntryId: target.menuEntryId,
      };
    }
  }
  return undefined;
}

/** Every variant and option that takes from the item, in the entries' order, with its quantity. */
export function stockItemTargets(entries: Iterable<LinkedEntry>, stockItemId: StockItemId): StockLinkTarget[] {
  const targets: StockLinkTarget[] = [];
  for (const entry of entries) {
    for (const variant of entry.variants) {
      if (variant.stockLink?.stockItemId !== stockItemId) continue;
      targets.push({
        kind: 'variant',
        menuEntryId: entry.id,
        variantId: variant.id,
        quantity: variant.stockLink.quantity,
      });
    }
    for (const group of entry.optionGroups) {
      for (const option of group.options) {
        if (option.stockLink?.stockItemId !== stockItemId) continue;
        targets.push({
          kind: 'option',
          menuEntryId: entry.id,
          optionId: option.id,
          quantity: option.stockLink.quantity,
        });
      }
    }
  }
  return targets;
}

function sameLink(a: StockLink | undefined, b: StockLink | undefined): boolean {
  return a?.stockItemId === b?.stockItemId && a?.quantity === b?.quantity;
}

/** A variant or option with its link set, or taken off (`undefined`). */
function relinked<T extends { readonly stockLink?: StockLink }>(
  item: T,
  link: StockLink | undefined,
): Omit<T, 'stockLink'> & { readonly stockLink?: StockLink } {
  const { stockLink: _stockLink, ...rest } = item;
  return link === undefined ? rest : { ...rest, stockLink: link };
}

/**
 * A stock item's links, set as a whole: each target takes from it, `quantity` units each (1 by default), moved from
 * the item it took from before; every other variant or option that took from it is unlinked. Returns only the entries
 * whose links changed, as they are after, in the order given. A target naming something the menu hasn't got is
 * skipped: check them first (`stockLinkTargetIssue`). Two targets for one variant or option: the last one counts.
 */
export function withStockItemLinks<E extends LinkedEntry>(
  entries: Iterable<E>,
  stockItemId: StockItemId,
  targets: readonly StockLinkTarget[],
): E[] {
  // Per entry, the links its targets want: `variant:<id>` or `option:<id>`.
  const wanted = new Map<MenuEntryId, Map<string, StockLink>>();
  for (const target of targets) {
    const links = wanted.get(target.menuEntryId) ?? new Map<string, StockLink>();
    const key = target.kind === 'variant' ? `variant:${target.variantId}` : `option:${target.optionId}`;
    links.set(key, { stockItemId, quantity: target.quantity ?? 1 });
    wanted.set(target.menuEntryId, links);
  }
  /** The link after: the target's, else none if it took from this item, else the one it had. */
  const after = (current: StockLink | undefined, link: StockLink | undefined): StockLink | undefined => {
    if (link !== undefined) return link;
    return current?.stockItemId === stockItemId ? undefined : current;
  };
  const changed: E[] = [];
  for (const entry of entries) {
    const links = wanted.get(entry.id);
    // Each variant, option and group that keeps its links is the same object, so what changed is what isn't.
    const variants = entry.variants.map((variant) => {
      const link = after(variant.stockLink, links?.get(`variant:${variant.id}`));
      return sameLink(link, variant.stockLink) ? variant : relinked(variant, link);
    });
    const optionGroups = entry.optionGroups.map((group) => {
      const options = group.options.map((option) => {
        const link = after(option.stockLink, links?.get(`option:${option.id}`));
        return sameLink(link, option.stockLink) ? option : relinked(option, link);
      });
      return options.every((option, index) => option === group.options[index]) ? group : { ...group, options };
    });
    const touched =
      variants.some((variant, index) => variant !== entry.variants[index]) ||
      optionGroups.some((group, index) => group !== entry.optionGroups[index]);
    if (touched) changed.push({ ...entry, variants, optionGroups });
  }
  return changed;
}

/** The stock items an entry's variants and options are linked to. */
export function linkedStockItems(entry: LinkedEntry): Set<StockItemId> {
  const ids = new Set<StockItemId>();
  for (const variant of entry.variants) if (variant.stockLink !== undefined) ids.add(variant.stockLink.stockItemId);
  for (const group of entry.optionGroups) {
    for (const option of group.options) if (option.stockLink !== undefined) ids.add(option.stockLink.stockItemId);
  }
  return ids;
}

/**
 * Whether a shown entry still has a whole pick on sale: a variant that isn't sold out, and enough options on sale in
 * every group to meet its minimum. When none is left, the card shows «Esgotat» like a sold-out entry.
 */
export function hasPickOnSale(entry: Pick<MenuEntry, 'variants' | 'optionGroups'>): boolean {
  if (!entry.variants.some((variant) => variant.soldOut !== true)) return false;
  return entry.optionGroups.every((group) => group.options.filter((option) => !option.soldOut).length >= group.min);
}
