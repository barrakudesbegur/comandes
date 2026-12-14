import { queryOptions } from '@tanstack/react-query';

import { OPEN_ORDER_STATUSES, type EventId, type OrderId } from '@comandes/domain';

import { api, toApiError } from './client.ts';
import { fetchEveryOrder } from './every-order.ts';
import { keys, type OrderListFilters } from './keys.ts';
import type { AuthConfig, Event, Me, Menu, Order, Tables } from './types.ts';

/**
 * The queries, as `queryOptions` so screens, prefetching and the live socket share one definition:
 *
 *     const { data: menu } = useQuery(menuQuery(eventId));
 *     queryClient.setQueryData(menuQuery(eventId).queryKey, next);   // typed
 *
 * Every query function turns failures into `ApiError`s. Event data is also written by the live socket
 * (src/api/live-apply.ts), so these fetches are the fallback: on first open, and when the socket isn't connected.
 */

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toApiError(error);
  }
}

export const authConfigQuery = () =>
  queryOptions<AuthConfig>({
    queryKey: keys.authConfig(),
    queryFn: () => call(() => api.auth.getConfig()),
    staleTime: Infinity,
  });

export const meQuery = () =>
  queryOptions<Me>({
    queryKey: keys.me(),
    queryFn: () => call(() => api.me.get()),
    staleTime: 60_000,
  });

export const eventQuery = (eventId: EventId) =>
  queryOptions<Event>({
    queryKey: keys.event.detail(eventId),
    queryFn: () => call(() => api.events.getSettings({ params: { eventId } })),
  });

export const menuQuery = (eventId: EventId) =>
  queryOptions<Menu>({
    queryKey: keys.event.menu(eventId),
    queryFn: () => call(() => api.menu.get({ params: { eventId } })),
  });

export const tablesQuery = (eventId: EventId) =>
  queryOptions<Tables>({
    queryKey: keys.event.tables(eventId),
    queryFn: () => call(() => api.venue.listTables({ params: { eventId } })),
    staleTime: 5 * 60_000,
  });

/** Every page of a cursor-paginated list, concatenated. Lists the app keeps whole are small (tens of orders). */
async function allPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await fetchPage(cursor);
    items.push(...result.items);
    if (result.nextCursor === undefined) break;
    cursor = result.nextCursor;
  }
  return items;
}

/** The open orders (placed and ready), oldest first. The live socket keeps this one up to date. */
export const openOrdersQuery = (eventId: EventId) =>
  queryOptions<Order[]>({
    queryKey: keys.orders.open(eventId),
    queryFn: () =>
      call(() =>
        allPages((cursor) =>
          api.orders.list({
            params: { eventId },
            query: {
              status: OPEN_ORDER_STATUSES.filter((status) => status !== 'awaitingPayment'),
              limit: 200,
              ...(cursor === undefined ? {} : { cursor }),
            },
          }),
        ),
      ),
  });

export const orderQuery = (eventId: EventId, orderId: OrderId) =>
  queryOptions<Order>({
    queryKey: keys.orders.detail(eventId, orderId),
    queryFn: () => call(() => api.orders.get({ params: { eventId, orderId } })),
  });

/**
 * Orders the server filters, such as «Meves». Not live: refetched when the screen comes back into focus. With no
 * filters it's every order of the event, which the socket keeps live and each refetch only catches up on
 * (every-order.ts).
 */
export const orderListQuery = (eventId: EventId, filters: OrderListFilters) =>
  queryOptions<Order[]>({
    queryKey: keys.orders.list(eventId, filters),
    queryFn: ({ client, signal }) => {
      const { mine } = filters;
      return call(() =>
        mine === undefined
          ? fetchEveryOrder(
              client,
              eventId,
              (updatedSince) =>
                allPages((cursor) =>
                  api.orders.list({
                    params: { eventId },
                    query: {
                      limit: 200,
                      ...(updatedSince === undefined ? {} : { updatedSince }),
                      ...(cursor === undefined ? {} : { cursor }),
                    },
                  }),
                ),
              signal,
            )
          : allPages((cursor) =>
              api.orders.list({
                params: { eventId },
                query: { limit: 200, mine, ...(cursor === undefined ? {} : { cursor }) },
              }),
            ),
      );
    },
  });
