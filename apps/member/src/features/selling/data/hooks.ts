import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  DEFAULT_VAT_RATE,
  type EventId,
  type MenuEntry,
  type MenuEntryId,
  type StockItemLookup,
  type VatRate,
} from '@comandes/domain';

import type { Menu } from '@/api';

import type { Cart } from '../cart/cart-store.ts';
import { followMenu, priceCart, type CartLine, type PricedCart } from '../cart/cart.ts';
import { sheetMenuIsOld } from '../menu/product-pick.ts';
import { sellingEventQuery, sellingMenuQuery, sellingStockItemsQuery } from './queries.ts';

export interface Pricing {
  readonly menu: Menu | undefined;
  readonly entryOf: ((id: MenuEntryId) => MenuEntry | undefined) | undefined;
  readonly defaultVatRate: VatRate;
  /** The event takes card payments (Tap to Pay, the pay QR). */
  readonly cards: boolean;
  /** The event's stock items, once read: the cart counts lines that share one against one count. */
  readonly stockItemOf: StockItemLookup | undefined;
}

/** The menu and the event's settings that pricing needs, from the cache (the live socket keeps them fresh). */
export function usePricing(eventId: EventId): Pricing {
  const menu = useQuery(sellingMenuQuery(eventId)).data;
  const event = useQuery(sellingEventQuery(eventId)).data;
  const stockItems = useQuery(sellingStockItemsQuery(eventId)).data;
  const byId = menu === undefined ? undefined : new Map(menu.entries.map((entry) => [entry.id, entry]));
  const items = stockItems === undefined ? undefined : new Map(stockItems.map((item) => [item.id, item]));
  return {
    menu,
    entryOf: byId === undefined ? undefined : (id) => byId.get(id),
    defaultVatRate: event?.defaultVatRate ?? DEFAULT_VAT_RATE,
    cards: event === undefined || event.stripe !== undefined,
    stockItemOf: items === undefined ? undefined : (id) => items.get(id),
  };
}

/** The cart priced against the menu as it is now. */
export function usePricedCart(
  eventId: EventId,
  lines: readonly CartLine[],
): PricedCart & { readonly pricing: Pricing } {
  const pricing = usePricing(eventId);
  return { ...priceCart(lines, pricing), pricing };
}

/**
 * Keeps a cart's lines in step with the menu (ADR 0013): a line whose price or price label changed takes the new ones
 * in place, and its row flashes (`useFlash` on what it shows). Runs whenever the menu or the cart changes.
 */
export function useCartFollowsMenu(cart: Cart, pricing: Pricing): void {
  const { entryOf, defaultVatRate } = pricing;
  const { lines, replace } = cart;
  // `entryOf` and `replace` are new each render, so this runs on every render: it's cheap, and it writes only when a
  // line actually changed (and then nothing changes on the next run).
  useEffect(() => {
    const followed = followMenu(lines, { entryOf, defaultVatRate });
    if (followed !== undefined) replace(followed.lines);
  }, [lines, entryOf, defaultVatRate, replace]);
}

/**
 * The entry a product sheet shows, live from the menu cache (its stock, sold-out options and suggestions), so an open
 * sheet follows the socket. A sheet opening on a menu older than 2 minutes reads it again: the suggestions only change
 * when the menu is read (domain.md › Menu entry › Suggestions).
 */
export function useSheetEntry(eventId: EventId, picked: MenuEntry | undefined, open: boolean): MenuEntry | undefined {
  const queryClient = useQueryClient();
  const { entryOf } = usePricing(eventId);
  const pickedId = picked?.id;
  useEffect(() => {
    if (!open || pickedId === undefined) return;
    const { queryKey } = sellingMenuQuery(eventId);
    const updatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0;
    if (sheetMenuIsOld(updatedAt, Date.now())) void queryClient.refetchQueries({ queryKey, exact: true });
  }, [open, pickedId, eventId, queryClient]);
  return picked === undefined ? undefined : (entryOf?.(picked.id) ?? picked);
}
