import type { z } from 'zod';

import type { MenuEntryPatch as MenuEntryPatchSchema } from '@comandes/contract';
import { cents, formatEur, isId, vatRate, type Cents } from '@comandes/domain';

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

/** The stickers on an entry's card: availability, what's left, +18, sold-out options, hidden. */
export function entryStickers(entry: MenuEntry): Sticker[] {
  const list: Sticker[] = [];
  switch (entry.availability.kind) {
    case 'available':
      list.push({ label: m.menu.available, ink: 'ok' });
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
      list.push({ label: entry.availability.reason ?? m.menu.unavailable, ink: 'info' });
      break;
  }
  if (entry.alcohol) list.push({ label: m.menu.alcohol, ink: 'bad' });
  for (const group of entry.optionGroups) {
    for (const option of group.options) {
      if (option.soldOut) list.push({ label: m.menu.optionOut(option.name), ink: 'info' });
    }
  }
  if (!entry.customerVisible) list.push({ label: m.menu.hidden, ink: 'info' });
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
      return entry.availability.reason ?? m.menu.unavailable;
  }
}

/** The entry after a patch, as the server would make it: for the optimistic update. */
export function applyEntryPatch(entry: MenuEntry, patch: MenuEntryPatch): MenuEntry {
  const variants = entry.variants.map((variant) => {
    const price = patch.prices?.variants?.find((row) => row.variantId === variant.id);
    return price === undefined ? variant : { ...variant, priceCents: cents(price.priceCents) };
  });
  const optionGroups = entry.optionGroups.map((group) => ({
    ...group,
    options: group.options.map((option) => {
      const price = patch.prices?.options?.find((row) => row.optionId === option.id);
      return {
        ...option,
        ...(price === undefined ? {} : { priceDeltaCents: cents(price.priceDeltaCents) }),
        soldOut: patch.soldOutOptionIds === undefined ? option.soldOut : patch.soldOutOptionIds.includes(option.id),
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
            ? input.reason === undefined
              ? { kind: 'unavailable' }
              : { kind: 'unavailable', reason: input.reason }
            : { kind: 'available' };
  return {
    ...entry,
    variants,
    optionGroups,
    availability,
    ...(patch.stationId !== undefined && isId('station', patch.stationId) ? { stationId: patch.stationId } : {}),
    ...(patch.customerVisible === undefined ? {} : { customerVisible: patch.customerVisible }),
    ...(patch.vatRate === undefined ? {} : { vatRate: vatRate(patch.vatRate) }),
    ...(patch.allowNotes === undefined ? {} : { allowNotes: patch.allowNotes }),
    ...(patch.sortOrder === undefined ? {} : { sortOrder: patch.sortOrder }),
  };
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
