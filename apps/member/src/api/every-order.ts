import type { QueryClient } from '@tanstack/react-query';

import type { EventId, Timestamp } from '@comandes/domain';

import { keys } from './keys.ts';
import type { Order } from './types.ts';

/**
 * Every order of the event («Tancades», the bar's «Cobrades», «Cercar»: docs/plan-order-finder.md). It's fetched whole
 * once; after that, each refetch asks only for what changed since (`updatedSince`), so opening «Cercar» again during
 * a busy night costs a few kilobytes, not every order again. The live socket keeps the list up to date meanwhile
 * (live-apply.ts › placeInOrderLists), but its snapshot after a reconnect holds only the open orders, so a closed
 * order that changed during a drop is caught up here.
 *
 * Where the last fetch got to is the newest `updatedAt` it brought (`ListSync`, the server's clock), kept in its own
 * query under the list's key and persisted with it. Only fetches move it, never the socket: whatever the socket
 * missed during a drop changed after the last fetch, so the next catch-up brings it. Each catch-up reaches a minute
 * further back, for changes made in the same instant or while the pages were being read; merging by `seq` makes the
 * overlap harmless. It must never claim more than the list holds:
 * - a fetch that was cancelled (an optimistic change stops fetches, and its answer is thrown away) doesn't move it;
 * - a mutation's rollback puts the list back to its snapshot, and the sync with it (keys.ts › listSync);
 * - a list with fewer orders than the sync counted was put back some other way: fetched whole again.
 */
export interface ListSync {
  readonly through: Timestamp;
  /** How many orders the list held after that fetch. Orders never leave it, so fewer means it was put back. */
  readonly count: number;
}

/** How much further back each catch-up reaches than the newest change already fetched. */
export const CATCH_UP_OVERLAP_MS = 60_000;

/** The `updatedSince` of the next catch-up, or undefined when the whole list must be fetched. */
export function catchUpSince(sync: ListSync | undefined, cached: readonly Order[] | undefined): Timestamp | undefined {
  if (sync === undefined || cached === undefined || cached.length < sync.count) return undefined;
  const ms = Date.parse(sync.through);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms - CATCH_UP_OVERLAP_MS).toISOString();
}

/** The newest `updatedAt` among some orders, or `previous` when it's newer (or nothing came). */
export function newestUpdate(orders: readonly Order[], previous?: Timestamp): Timestamp | undefined {
  let newest = previous;
  for (const order of orders) if (newest === undefined || order.updatedAt > newest) newest = order.updatedAt;
  return newest;
}

/**
 * The list with fetched orders merged in: an order's newest copy wins (by `seq`, then `version`, so an optimistic
 * change on screen isn't undone by an older answer), orders it didn't have join, and the whole list is newest first
 * (ids are ULIDs, so by id, as the API lists it).
 */
export function mergeOrders(cached: readonly Order[], fetched: readonly Order[]): Order[] {
  const byId = new Map<string, Order>();
  for (const order of [...cached, ...fetched]) {
    const current = byId.get(order.id);
    if (
      current === undefined ||
      order.seq > current.seq ||
      (order.seq === current.seq && order.version >= current.version)
    ) {
      byId.set(order.id, order);
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * Fetches every order, or what changed since the last fetch (`fetch` gets the `updatedSince`), and merges it into
 * what the cache holds by then (the socket may have brought newer copies while the pages came). `signal` is the
 * query's: once it's aborted, the answer is thrown away, so the sync stays where it was.
 */
export async function fetchEveryOrder(
  client: QueryClient,
  eventId: EventId,
  fetch: (updatedSince: Timestamp | undefined) => Promise<readonly Order[]>,
  signal?: AbortSignal,
): Promise<Order[]> {
  const listKey = keys.orders.list(eventId, {});
  const syncKey = keys.orders.listSync(eventId);
  const sync = client.getQueryData<ListSync>(syncKey);
  const since = catchUpSince(sync, client.getQueryData<readonly Order[]>(listKey));
  const fetched = await fetch(since);
  const merged = mergeOrders(client.getQueryData<readonly Order[]>(listKey) ?? [], fetched);
  if (signal?.aborted === true) return merged;
  const through = newestUpdate(fetched, since === undefined ? undefined : sync?.through);
  if (through !== undefined) client.setQueryData<ListSync>(syncKey, { through, count: merged.length });
  return merged;
}
