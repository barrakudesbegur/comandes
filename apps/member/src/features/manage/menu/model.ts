import type { z } from 'zod';

import type { MenuEntryPatch as MenuEntryPatchSchema } from '@comandes/contract';
import {
  cents,
  formatEur,
  hasPickOnSale,
  isCustomerVisible,
  isId,
  vatRate,
  withStockAvailability,
  type Cents,
  type OptionId,
  type StockItemLookup,
  type StockLink,
} from '@comandes/domain';

import type { Category, MenuEntry } from '@/api';

import type { PriceChange } from '../data/types.ts';
import { m } from '../strings.ts';

/**
 * The menu editor's rules, free of React Native: how an entry reads in the list (price, stickers), how a patch
 * changes it (for the optimistic update), and how its price history reads. ManagerMenu.dc.html is the reference.
 */
export type MenuEntryPatch = z.input<typeof MenuEntryPatchSchema>;

/** «2,50 €», or «des de 2,00 €» when the variants cost different amounts. */
export function priceLabel(entry: Pick<MenuEntry, 'variants'>): string {
  const prices = entry.variants.map((variant) => variant.priceCents);
  const lowest = Math.min(...prices);
  return prices.every((price) => price === lowest) ? formatEur(cents(lowest)) : m.menu.from(cents(lowest));
}

export type StickerInk = 'default' | 'ok' | 'warn' | 'bad' | 'info' | 'off';

export interface Sticker {
  readonly label: string;
  readonly ink: StickerInk;
}

/** Whether quina's cloud set the entry's current price (its newest price change came from an API client). */
export function priceSetByApi(history: readonly PriceChange[] | undefined): boolean {
  return history?.[0]?.by.kind === 'apiClient';
}

/**
 * The stickers on an entry's card: availability, what's left, sold-out options, hidden, and its variants and options
 * only members sell. Alcohol wears the no-under-18 sign instead, drawn ahead of them (AgeSign).
 */
export function entryStickers(entry: MenuEntry): Sticker[] {
  const list: Sticker[] = [];
  switch (entry.availability.kind) {
    case 'available':
      // Every variant out of stock (or a group short of options): it can't be ordered, so it reads as sold out.
      list.push(hasPickOnSale(entry) ? { label: m.menu.available, ink: 'ok' } : { label: m.menu.soldOut, ink: 'off' });
      break;
    case 'soldOut':
      list.push({ label: m.menu.soldOut, ink: 'off' });
      break;
    case 'limited':
      list.push(
        { label: m.menu.limited, ink: 'warn' },
        { label: m.menu.left(entry.availability.remaining), ink: 'warn' },
      );
      break;
    case 'unavailable':
      list.push({
        label:
          entry.availability.audience === 'customers'
            ? m.menu.customersOff(entry.availability.reason)
            : (entry.availability.reason ?? m.menu.unavailable),
        ink: 'info',
      });
      break;
  }
  for (const group of entry.optionGroups) {
    for (const option of group.options) {
      if (option.soldOut) list.push({ label: m.menu.optionOut(option.name), ink: 'info' });
    }
  }
  const variantsOut = entry.variants.filter((variant) => variant.soldOut === true);
  if (entry.variants.length > 1) {
    for (const variant of variantsOut) list.push({ label: m.menu.optionOut(variant.name), ink: 'info' });
  }
  if (!entry.customerVisible) list.push({ label: m.menu.hidden, ink: 'info' });
  else {
    // Members only (ADR 0019), set in the catalog: the variants and options customers never see. A hidden entry
    // already says it for all of them.
    const shown = entry.variants.length > 1 ? entry.variants : [];
    for (const item of [...shown, ...entry.optionGroups.flatMap((group) => group.options)]) {
      if (!isCustomerVisible(item)) list.push({ label: m.menu.membersOnlyOf(item.name), ink: 'info' });
    }
  }
  return list;
}

export function availabilityWord(entry: MenuEntry): string {
  switch (entry.availability.kind) {
    case 'available':
      return m.menu.available;
    case 'soldOut':
      return m.menu.soldOut;
    case 'limited':
      return m.menu.limitedTo(entry.availability.remaining);
    case 'unavailable':
      return entry.availability.audience === 'customers'
        ? m.menu.customersOff(entry.availability.reason)
        : (entry.availability.reason ?? m.menu.unavailable);
  }
}

/**
 * The options sold out by hand: what `soldOutOptionIds` says. An option sold out because its stock item ran out isn't
 * one of them (`soldOutCause: 'stock'`), so a patch never marks it by hand.
 */
export function manualSoldOutOptionIds(entry: Pick<MenuEntry, 'optionGroups'>): OptionId[] {
  return entry.optionGroups.flatMap((group) =>
    group.options.filter((option) => option.soldOut && option.soldOutCause !== 'stock').map((option) => option.id),
  );
}

type PatchLink = { readonly stockItemId: string | null; readonly quantity?: number | undefined } | undefined;

/** A variant's or option's link as the patch sets it: kept when the patch doesn't name it, gone with `null`. */
function linkAfter(current: StockLink | undefined, row: PatchLink): StockLink | undefined {
  if (row === undefined) return current;
  if (row.stockItemId === null || !isId('stockItem', row.stockItemId)) return undefined;
  return { stockItemId: row.stockItemId, quantity: row.quantity ?? 1 };
}

/**
 * The entry after a patch, as the server would make it: for the optimistic update. With the event's stock items
 * (`itemOf`), what it shows from them is worked out again (`withStockAvailability`), so linking a variant to an item
 * that ran out shows it sold out at once.
 */
export function applyEntryPatch(entry: MenuEntry, patch: MenuEntryPatch, itemOf?: StockItemLookup): MenuEntry {
  const variants = entry.variants.map((variant) => {
    const price = patch.prices?.variants?.find((row) => row.variantId === variant.id);
    const { stockLink, ...rest } = price === undefined ? variant : { ...variant, priceCents: cents(price.priceCents) };
    const link = linkAfter(
      stockLink,
      patch.stockLinks?.variants?.find((row) => row.variantId === variant.id),
    );
    return link === undefined ? rest : { ...rest, stockLink: link };
  });
  const optionGroups = entry.optionGroups.map((group) => ({
    ...group,
    options: group.options.map((option) => {
      const price = patch.prices?.options?.find((row) => row.optionId === option.id);
      const { soldOutCause, stockLink, ...stored } = option;
      // `soldOutOptionIds` is the manual list; running out of stock stays as it was until it's worked out again.
      const manual =
        patch.soldOutOptionIds === undefined
          ? option.soldOut && soldOutCause !== 'stock'
          : patch.soldOutOptionIds.includes(option.id);
      const stockOut = !manual && soldOutCause === 'stock';
      const link = linkAfter(
        stockLink,
        patch.stockLinks?.options?.find((row) => row.optionId === option.id),
      );
      return {
        ...stored,
        ...(price === undefined ? {} : { priceDeltaCents: cents(price.priceDeltaCents) }),
        soldOut: manual || stockOut,
        ...(manual ? { soldOutCause: 'manual' as const } : stockOut ? { soldOutCause: 'stock' as const } : {}),
        ...(link === undefined ? {} : { stockLink: link }),
      };
    }),
  }));
  const input = patch.availability;
  const availability: MenuEntry['availability'] =
    input === undefined
      ? entry.availability
      : input.kind === 'soldOut'
        ? { kind: 'soldOut', cause: 'manual' }
        : input.kind === 'limited'
          ? input.remaining === 0
            ? { kind: 'soldOut', cause: 'stock' }
            : { kind: 'limited', remaining: input.remaining }
          : input.kind === 'unavailable'
            ? {
                kind: 'unavailable',
                ...(input.reason === undefined ? {} : { reason: input.reason.trim() }),
                ...(input.audience === undefined ? {} : { audience: input.audience }),
              }
            : { kind: 'available' };
  // ADR 0013: `null` clears the price label; a text sets it.
  const { priceLabel: _label, ...unlabelled } = entry;
  const labelled =
    patch.priceLabel === undefined
      ? entry
      : patch.priceLabel === null
        ? unlabelled
        : { ...unlabelled, priceLabel: patch.priceLabel };
  const patched: MenuEntry = {
    ...labelled,
    variants,
    optionGroups,
    availability,
    ...(patch.stationId !== undefined && isId('station', patch.stationId) ? { stationId: patch.stationId } : {}),
    ...(patch.customerVisible === undefined ? {} : { customerVisible: patch.customerVisible }),
    ...(patch.vatRate === undefined ? {} : { vatRate: vatRate(patch.vatRate) }),
    ...(patch.allowNotes === undefined ? {} : { allowNotes: patch.allowNotes }),
    ...(patch.sortOrder === undefined ? {} : { sortOrder: patch.sortOrder }),
  };
  return itemOf === undefined ? patched : withStockAvailability(patched, itemOf);
}

export interface CategoryGroup {
  readonly category: Category | undefined;
  readonly entries: readonly MenuEntry[];
}

/** Entries grouped by category, in the categories' order, then the entries' own. */
export function groupByCategory(entries: readonly MenuEntry[], categories: readonly Category[]): CategoryGroup[] {
  const ordered = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
  const known = new Set(ordered.map((category) => category.id));
  const groups: CategoryGroup[] = ordered
    .map((category) => ({
      category,
      entries: entries.filter((entry) => entry.categoryId === category.id).sort((a, b) => a.sortOrder - b.sortOrder),
    }))
    .filter((group) => group.entries.length > 0);
  const rest = entries.filter((entry) => !known.has(entry.categoryId));
  if (rest.length > 0) groups.push({ category: undefined, entries: rest });
  return groups;
}

/** «0,10» steps of the price editor. */
export const PRICE_STEPS: readonly number[] = [-50, -10, 10, 50];

export function stepPrice(current: Cents, step: number, allowNegative: boolean): Cents {
  const next = current + step;
  return cents(allowNegative ? next : Math.max(0, next));
}
