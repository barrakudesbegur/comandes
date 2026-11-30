import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';

import type { TerminalInfo as TerminalInfoSchema, VenueMap as VenueMapSchema } from '@comandes/contract';
import type { DevicePlatform, EventId, OrderId } from '@comandes/domain';

import { keys, toApiError, type Event, type Menu, type Order, type StockItem, type Tables } from '@/api';

import { sellingApi } from './source.ts';

/**
 * Selling's queries. They share their keys with @/api's (the menu, the tables, an order's detail), so the live socket
 * keeps them up to date and other screens see the same data; only the function that fetches goes through
 * `sellingApi()`, which is the real API or the dev fake.
 */
export type VenueMap = z.output<typeof VenueMapSchema>;
export type TerminalInfo = z.output<typeof TerminalInfoSchema>;

/** Selling's own keys, under the event so leaving it drops them too. */
export const sellingKeys = {
  terminal: (eventId: EventId, platform: DevicePlatform, appVersion: string | undefined) =>
    ['event', eventId, 'selling', 'terminal', platform, appVersion ?? ''] as const,
} as const;

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toApiError(error);
  }
}

export const sellingEventQuery = (eventId: EventId) =>
  queryOptions<Event>({
    queryKey: keys.event.detail(eventId),
    queryFn: () => call(() => sellingApi().events.getSettings({ params: { eventId } })),
  });

export const sellingMenuQuery = (eventId: EventId) =>
  queryOptions<Menu>({
    queryKey: keys.event.menu(eventId),
    queryFn: () => call(() => sellingApi().menu.get({ params: { eventId } })),
  });

/**
 * The event's stock items, so the cart counts lines that share one (Refresc · Nestea and a Combinat with Nestea)
 * against one count. The live socket keeps them (`stock_item.updated`); any member may read them.
 */
export const sellingStockItemsQuery = (eventId: EventId) =>
  queryOptions<StockItem[]>({
    queryKey: keys.event.stockItems(eventId),
    queryFn: () => call(async () => (await sellingApi().stock.list({ params: { eventId } })).items),
    staleTime: 30_000,
  });

export const sellingTablesQuery = (eventId: EventId) =>
  queryOptions<Tables>({
    queryKey: keys.event.tables(eventId),
    queryFn: () => call(() => sellingApi().venue.listTables({ params: { eventId } })),
    staleTime: 5 * 60_000,
  });

/** The venue map for the table picker. The socket's `changed: venueMap` refetches it. */
export const venueMapQuery = (eventId: EventId) =>
  queryOptions<VenueMap>({
    queryKey: keys.event.resource(eventId, 'venueMap'),
    queryFn: () => call(async () => (await sellingApi().venue.getMap({ params: { eventId } })).body),
    staleTime: 5 * 60_000,
  });

export const sellingOrderQuery = (eventId: EventId, orderId: OrderId) =>
  queryOptions<Order>({
    queryKey: keys.orders.detail(eventId, orderId),
    queryFn: () => call(() => sellingApi().orders.get({ params: { eventId, orderId } })),
  });

/** Whether this platform and build may take Tap to Pay at this event, and its Stripe Location. */
export const terminalQuery = (eventId: EventId, platform: DevicePlatform, appVersion: string | undefined) =>
  queryOptions<TerminalInfo>({
    queryKey: sellingKeys.terminal(eventId, platform, appVersion),
    queryFn: () =>
      call(() =>
        sellingApi().payments.getTerminal({
          params: { eventId },
          query: { platform, ...(appVersion === undefined ? {} : { appVersion }) },
        }),
      ),
    staleTime: 10 * 60_000,
  });
