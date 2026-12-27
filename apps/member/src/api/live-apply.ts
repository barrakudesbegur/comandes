import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { isId, OPEN_ORDER_STATUSES, type EventId } from '@comandes/domain';

import { keys, type LiveResource } from './keys.ts';
import { forgetUnreadableOrder } from './outdated.ts';
import type { StrictSocketMessage } from './strict.ts';
import type { Category, Collaborator, Event, Menu, MenuEntry, MemberSocketMessage, Order, StockItem } from './types.ts';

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

/** Follows a message's `seq` without applying it (one this version can't read): the resume starts after it. */
export function advanceCursor(client: QueryClient, eventId: EventId, seq: number): void {
  writeCursor(client, eventId, seq);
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
  // Once another tablet closes an order there is no open row left to compare with a late HTTP reply.
  const detailKey = keys.orders.detail(order.eventId, order.id);
  if (!isNewer(client.getQueryData<Order>(detailKey))) return;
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
  client.setQueryData<Order>(detailKey, order);
  forgetUnreadableOrder(order.eventId, order.id);
}

/**
 * Keeps the order lists that outlive the open one up to date, wherever the app is: «handed over but still owing»
 * (Comandes lists it until someone charges it), and every order, newest first («Tancades», the bar's «Cobrades»).
 * An older copy never replaces a newer one. Lists not loaded yet stay so.
 */
export function placeInOrderLists(client: QueryClient, order: Order): void {
  client.setQueryData<readonly Order[]>(keys.orders.owing(order.eventId), (orders) => {
    if (orders === undefined) return undefined;
    const current = orders.find((candidate) => candidate.id === order.id);
    if (current !== undefined && current.seq > order.seq) return orders;
    const others = orders.filter((candidate) => candidate.id !== order.id);
    return order.status === 'handedOver' && order.money.balanceCents > 0 ? [order, ...others] : others;
  });
  client.setQueryData<Order[]>(keys.orders.list(order.eventId, {}), (orders) => {
    if (orders === undefined) return undefined;
    const current = orders.find((candidate) => candidate.id === order.id);
    if (current === undefined) return [order, ...orders];
    if (current.seq > order.seq) return orders;
    return orders.map((candidate) => (candidate.id === order.id ? order : candidate));
  });
}

/** Takes an order out of the caches: it changed into something this version can't read (outdated.ts). */
export function removeOrder(client: QueryClient, eventId: EventId, orderId: string): void {
  client.setQueryData<Order[]>(keys.orders.open(eventId), (orders) => orders?.filter((order) => order.id !== orderId));
  if (isId('order', orderId)) client.removeQueries({ queryKey: keys.orders.detail(eventId, orderId), exact: true });
}

/**
 * Puts a stock item into the event's list (by name), unless the cache holds a newer version of it. An optimistic copy
 * bumps `version` by one (features/manage/stock/model.ts), so a sale announced with that same version meanwhile
 * doesn't undo a member's ± on screen: the change's own answer (`ties: 'replace'`) brings the count the server settled.
 */
export function upsertStockItem(
  client: QueryClient,
  eventId: EventId,
  item: StockItem,
  ties: 'keep' | 'replace' = 'keep',
): void {
  client.setQueryData<StockItem[]>(keys.event.stockItems(eventId), (items) => mergeStockItem(items, item, ties));
}

/** The list with `item` in it, sorted by name as the API sends it, unless the list has a newer version already. */
export function mergeStockItem(
  items: readonly StockItem[] | undefined,
  item: StockItem,
  ties: 'keep' | 'replace' = 'keep',
): StockItem[] | undefined {
  if (items === undefined) return undefined;
  const current = items.find((candidate) => candidate.id === item.id);
  if (
    current !== undefined &&
    (current.version > item.version || (ties === 'keep' && current.version === item.version))
  ) {
    return [...items];
  }
  const next = [...items.filter((candidate) => candidate.id !== item.id), item];
  next.sort((a, b) => a.name.localeCompare(b.name, 'ca'));
  return next;
}

/**
 * Puts a collaborator into the event's list (by name). What they were given (`used`) always comes from the server; the
 * rest only when it's at least as new as the cached copy, so a manager's ± on screen isn't undone by a give-away
 * announced meanwhile.
 */
export function upsertCollaborator(client: QueryClient, eventId: EventId, collaborator: Collaborator): void {
  client.setQueryData<Collaborator[]>(keys.event.collaborators(eventId), (items) =>
    mergeCollaborator(items, collaborator),
  );
}

export function mergeCollaborator(
  items: readonly Collaborator[] | undefined,
  collaborator: Collaborator,
): Collaborator[] | undefined {
  if (items === undefined) return undefined;
  const current = items.find((candidate) => candidate.id === collaborator.id);
  const next =
    current !== undefined && current.version > collaborator.version
      ? { ...current, used: collaborator.used }
      : collaborator;
  return [...items.filter((candidate) => candidate.id !== collaborator.id), next].sort((a, b) =>
    a.name.localeCompare(b.name, 'ca'),
  );
}

/** A snapshot's parts, each one only when this version could read it. */
export function applySnapshotParts(
  client: QueryClient,
  eventId: EventId,
  parts: {
    readonly seq: number;
    readonly event: Event | undefined;
    readonly menu: Menu | undefined;
    readonly orders: readonly Order[];
    readonly stockItems?: readonly StockItem[] | undefined;
    readonly collaborators?: readonly Collaborator[] | undefined;
  },
): void {
  if (parts.event !== undefined) client.setQueryData(keys.event.detail(eventId), parts.event);
  if (parts.menu !== undefined) client.setQueryData(keys.event.menu(eventId), parts.menu);
  if (parts.stockItems !== undefined) client.setQueryData(keys.event.stockItems(eventId), [...parts.stockItems]);
  if (parts.collaborators !== undefined) {
    client.setQueryData(keys.event.collaborators(eventId), [...parts.collaborators]);
  }
  client.setQueryData<Order[]>(keys.orders.open(eventId), parts.orders.filter(isOpenOrder));
  for (const order of parts.orders) {
    client.setQueryData(keys.orders.detail(eventId, order.id), order);
    forgetUnreadableOrder(eventId, order.id);
  }
  writeCursor(client, eventId, parts.seq);
}

function upsertMenuEntry(menu: Menu, entry: MenuEntry): Menu {
  return { ...menu, entries: upsertEntryList(menu.entries, entry) };
}

function upsertEntryList(entries: readonly MenuEntry[], entry: MenuEntry): MenuEntry[] {
  const next = [...entries.filter((candidate) => candidate.id !== entry.id), entry];
  next.sort((a, b) => a.sortOrder - b.sortOrder);
  return next;
}

/** The menu with a category replaced by id, as the socket sent it; one the menu hasn't got is left out. */
function replaceCategory(menu: Menu, category: Category): Menu {
  return { ...menu, categories: menu.categories.map((held) => (held.id === category.id ? category : held)) };
}

/**
 * Lists the socket doesn't carry, refetched a moment after what they're made of changed: the metrics (every order
 * moves them) and the managers' list of open orders. Changes within `REFRESH_DELAY_MS` share one refetch, so a busy
 * bar doesn't refetch the metrics on every tap. Only queries on screen refetch; the rest are marked stale.
 */
export const REFRESH_DELAY_MS = 1500;
const refreshTimers = new WeakMap<QueryClient, Set<string>>();

export function refreshSoon(client: QueryClient, queryKey: QueryKey): void {
  const id = JSON.stringify(queryKey);
  const pending = refreshTimers.get(client) ?? new Set<string>();
  refreshTimers.set(client, pending);
  if (pending.has(id)) return;
  pending.add(id);
  setTimeout(() => {
    pending.delete(id);
    void client.invalidateQueries({ queryKey });
  }, REFRESH_DELAY_MS);
}

function sameMembers(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && a.every((id) => b.includes(id));
}

/** The queries a `changed` resource stands for: its own, plus what's derived from it elsewhere. */
function changedKeys(eventId: EventId, resource: LiveResource): readonly QueryKey[] {
  switch (resource) {
    case 'venueMap':
      // The table pickers read the tables (labels and the map) from their own endpoint.
      return [keys.event.resource(eventId, resource), keys.event.tables(eventId)];
    case 'managers':
      return [keys.event.resource(eventId, resource), keys.event.roster(eventId)];
    case 'customers':
      return [keys.event.customers(eventId)];
    default:
      return [keys.event.resource(eventId, resource)];
  }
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
    applySnapshotParts(client, eventId, message);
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
      placeInOrderLists(client, message.order);
      refreshSoon(client, keys.event.metrics(eventId));
      refreshSoon(client, keys.orders.forManagers(eventId));
      break;
    case 'menu.board_updated':
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined ? undefined : { ...menu, boards: message.boards },
      );
      break;
    case 'menu.entry_updated':
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined ? undefined : upsertMenuEntry(menu, message.entry),
      );
      // The manager tools' own list of entries: another manager's price or availability shows there too.
      client.setQueryData<MenuEntry[]>(keys.event.menuEntries(eventId), (entries) =>
        entries === undefined ? undefined : upsertEntryList(entries, message.entry),
      );
      break;
    case 'menu.entry_removed':
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined
          ? undefined
          : { ...menu, entries: menu.entries.filter((entry) => entry.id !== message.menuEntryId) },
      );
      client.setQueryData<MenuEntry[]>(keys.event.menuEntries(eventId), (entries) =>
        entries?.filter((entry) => entry.id !== message.menuEntryId),
      );
      break;
    case 'menu.category_updated':
      // Saved in the catalog: a new icon shows on the menu's chips and cards at once.
      client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
        menu === undefined ? undefined : replaceCategory(menu, message.category),
      );
      break;
    case 'event.updated': {
      const before = client.getQueryData<Event>(keys.event.detail(eventId));
      client.setQueryData(keys.event.detail(eventId), message.event);
      // Managers are part of the event: a manager named or removed changes the roster's marks (the PIN pad's list).
      if (!sameMembers(before?.managerIds, message.event.managerIds)) {
        void client.invalidateQueries({ queryKey: keys.event.roster(eventId) });
      }
      break;
    }
    case 'stock_item.updated':
      upsertStockItem(client, eventId, message.stockItem);
      break;
    case 'collaborator.updated':
      upsertCollaborator(client, eventId, message.collaborator);
      break;
    case 'collaborator.removed':
      client.setQueryData<Collaborator[]>(keys.event.collaborators(eventId), (items) =>
        items?.filter((item) => item.id !== message.collaboratorId),
      );
      break;
    case 'changed':
      for (const queryKey of changedKeys(eventId, message.resource)) void client.invalidateQueries({ queryKey });
      break;
  }
  writeCursor(client, eventId, message.seq);
  return 'applied';
}

/**
 * Applies a socket message as read strictly (strict.ts): what parsed lands in the cache, an order that changed into
 * something unreadable leaves it, and anything else only moves the cursor (refetching the menu or the event when that
 * was what changed). Returns the message to pass on to listeners, when there's one.
 */
export function applySocketMessage(
  client: QueryClient,
  eventId: EventId,
  strict: StrictSocketMessage,
): MemberSocketMessage | undefined {
  switch (strict.kind) {
    case 'message':
      applyLiveMessage(client, eventId, strict.message, { checkChain: false });
      return strict.message;
    case 'partialSnapshot':
      applySnapshotParts(client, eventId, strict);
      return undefined;
    case 'unreadableOrder':
      removeOrder(client, eventId, strict.orderId);
      writeCursor(client, eventId, strict.seq);
      return undefined;
    case 'skip':
      if (strict.seq !== undefined) writeCursor(client, eventId, strict.seq);
      if (strict.refetch === 'menu') void client.invalidateQueries({ queryKey: keys.event.menu(eventId) });
      if (strict.refetch === 'event') void client.invalidateQueries({ queryKey: keys.event.detail(eventId) });
      if (strict.refetch === 'stockItems') void client.invalidateQueries({ queryKey: keys.event.stockItems(eventId) });
      if (strict.refetch === 'collaborators') {
        void client.invalidateQueries({ queryKey: keys.event.collaborators(eventId) });
      }
      return undefined;
  }
}
