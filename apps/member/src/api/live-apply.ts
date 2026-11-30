import type { QueryClient } from '@tanstack/react-query';

import { OPEN_ORDER_STATUSES, type EventId } from '@comandes/domain';

import { keys } from './keys.ts';
import type { Menu, MenuEntry, MemberSocketMessage, Order } from './types.ts';

/**
 * How the member WebSocket's messages land in the query cache. Pure (no socket, no React Native), so it's unit
 * tested. The socket (live.ts) calls `applyLiveMessage` for each message and reconnects when it says `gap`.
 *
 * The cursor (the last `seq` applied) is itself a query, so it's persisted together with the data it describes:
 * after a restart, the socket resumes from exactly what the restored cache holds.
 */
export interface LiveCursor {
  readonly seq: number;
}

export type ApplyResult = 'applied' | 'gap';

export function readCursor(client: QueryClient, eventId: EventId): number | undefined {
  return client.getQueryData<LiveCursor>(keys.event.liveCursor(eventId))?.seq;
}

function writeCursor(client: QueryClient, eventId: EventId, seq: number): void {
  client.setQueryData<LiveCursor>(keys.event.liveCursor(eventId), { seq });
}

export function forgetCursor(client: QueryClient, eventId: EventId): void {
  client.removeQueries({ queryKey: keys.event.liveCursor(eventId), exact: true });
}

const openStatuses: ReadonlySet<string> = new Set(OPEN_ORDER_STATUSES);

export function isOpenOrder(order: Order): boolean {
  return openStatuses.has(order.status) && order.status !== 'awaitingPayment';
}

function orderTime(order: Order): string {
  return order.placedAt ?? order.createdAt;
}

/**
 * Puts an order into the open list (or takes it out once closed) and into its detail query, unless the cache already
 * has a newer version of it. Any code that gets a whole order back (a mutation's answer) uses this too.
 */
export function upsertOrder(client: QueryClient, order: Order): void {
  const isNewer = (current: Order | undefined): boolean => current === undefined || order.seq >= current.seq;
  client.setQueryData<Order[]>(keys.orders.open(order.eventId), (orders) => {
    if (orders === undefined) return isOpenOrder(order) ? [order] : undefined;
    const index = orders.findIndex((candidate) => candidate.id === order.id);
    if (index >= 0 && !isNewer(orders[index])) return orders;
    const rest = index >= 0 ? orders.filter((_, position) => position !== index) : orders;
    if (!isOpenOrder(order)) return rest;
    const next = [...rest, order];
    next.sort((a, b) => orderTime(a).localeCompare(orderTime(b)));
    return next;
  });
  const detailKey = keys.orders.detail(order.eventId, order.id);
  const current = client.getQueryData<Order>(detailKey);
  if (isNewer(current)) client.setQueryData<Order>(detailKey, order);
}

function upsertMenuEntry(menu: Menu, entry: MenuEntry): Menu {
  const others = menu.entries.filter((candidate) => candidate.id !== entry.id);
  const entries = [...others, entry];
  entries.sort((a, b) => a.sortOrder - b.sortOrder);
  return { ...menu, entries };
}

/**
 * Applies one message. Deltas must follow on from the cursor (`prevSeq` is the last `seq` seen on this socket); one
 * that doesn't means something was missed, so the caller reconnects for a fresh snapshot. A socket that checks the
 * chain itself (@comandes/client's `connectMemberSocket`, which also follows message types the app doesn't know)
 * passes `checkChain: false`.
 */
export function applyLiveMessage(
  client: QueryClient,
  eventId: EventId,
  message: MemberSocketMessage,
  options: { readonly checkChain?: boolean } = {},
): ApplyResult {
  const checkChain = options.checkChain ?? true;
  if (message.type === 'snapshot') {
    client.setQueryData(keys.event.detail(eventId), message.event);
    client.setQueryData(keys.event.menu(eventId), message.menu);
    client.setQueryData<Order[]>(keys.orders.open(eventId), message.orders.filter(isOpenOrder));
    for (const order of message.orders) client.setQueryData(keys.orders.detail(eventId, order.id), order);
    writeCursor(client, eventId, message.seq);
    return 'applied';
  }
  const cursor = readCursor(client, eventId);
  if (message.type === 'resumed') {
    if (checkChain && cursor !== message.seq) return 'gap';
    return 'applied';
  }
  if (checkChain && (cursor === undefined || message.prevSeq !== cursor)) return 'gap';
  switch (message.type) {
    case 'order.upserted':
      upsertOrder(client, message.order);
      break;
    case 'menu.entry_updated':
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined ? undefined : upsertMenuEntry(menu, message.entry),
      );
      break;
    case 'menu.entry_removed':
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined
          ? undefined
          : { ...menu, entries: menu.entries.filter((entry) => entry.id !== message.menuEntryId) },
      );
      break;
    case 'event.updated':
      client.setQueryData(keys.event.detail(eventId), message.event);
      break;
    case 'changed':
      void client.invalidateQueries({ queryKey: keys.event.resource(eventId, message.resource) });
      break;
  }
  writeCursor(client, eventId, message.seq);
  return 'applied';
}
