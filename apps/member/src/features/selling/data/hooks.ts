import { useQuery } from '@tanstack/react-query';

import { DEFAULT_VAT_RATE, type EventId, type MenuEntry, type MenuEntryId, type VatRate } from '@comandes/domain';

import type { Menu } from '@/api';

import { priceCart, type CartLine, type PricedCart } from '../cart/cart.ts';
import { sellingEventQuery, sellingMenuQuery } from './queries.ts';

export interface Pricing {
  readonly menu: Menu | undefined;
  readonly entryOf: ((id: MenuEntryId) => MenuEntry | undefined) | undefined;
  readonly defaultVatRate: VatRate;
  /** The event takes card payments (Tap to Pay, the pay QR). */
  readonly cards: boolean;
}

/** The menu and the event's settings that pricing needs, from the cache (the live socket keeps them fresh). */
export function usePricing(eventId: EventId): Pricing {
  const menu = useQuery(sellingMenuQuery(eventId)).data;
  const event = useQuery(sellingEventQuery(eventId)).data;
  const byId = menu === undefined ? undefined : new Map(menu.entries.map((entry) => [entry.id, entry]));
  return {
    menu,
    entryOf: byId === undefined ? undefined : (id) => byId.get(id),
    defaultVatRate: event?.defaultVatRate ?? DEFAULT_VAT_RATE,
    cards: event === undefined || event.stripe !== undefined,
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
