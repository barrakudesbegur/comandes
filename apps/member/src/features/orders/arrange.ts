import type { MemberId, StationId, TableId, Timestamp } from '@comandes/domain';

import type { Order } from '@/api';

import { orderNow, type OrderNow } from './find.ts';
import {
  compareDestinations,
  compareLabels,
  destinationKey,
  destinationOf,
  isClosed,
  type Destination,
} from './model.ts';

/**
 * «Ordena i agrupa» (docs/plan-order-finder.md): how the Comandes list and «Cercar» arrange orders, one choice per
 * device, free of React Native so it's unit tested (test/orders-arrange.test.ts). Sorting says which comes first;
 * grouping puts headers between them. Filters («Totes», «Sense pagar»…) are a separate thing: they say which orders
 * show at all.
 */

/**
 * - `newest`: placed most recently first (the default; with something typed, the best match first);
 * - `oldest`: the other way round;
 * - `number`: by order number, lowest first (a sale on the spot has none: last);
 * - `waiting`: open orders waiting longest first, then the closed ones, newest first;
 * - `amount`: biggest total first.
 */
export const SORT_KEYS = ['newest', 'oldest', 'number', 'waiting', 'amount'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

/**
 * - `none`: one list;
 * - `table`: by where it goes (tables by label, then places, pickups, on the spot), with the map of tables on top;
 * - `status`: on hold (waiting to be collected, ADR 0018), preparing, ready, on its way, handed over, cancelled;
 * - `station`: by station (an order with lines at two stations is under both);
 * - `member`: by who placed it, customers' own orders last;
 * - `payment`: still to charge, paid, refunded, nothing to charge.
 */
export const GROUP_KEYS = ['none', 'table', 'status', 'station', 'member', 'payment'] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export interface Arrangement {
  readonly sort: SortKey;
  readonly group: GroupKey;
}

export const DEFAULT_ARRANGEMENT: Arrangement = { sort: 'newest', group: 'none' };

export function isDefaultArrangement(arrangement: Arrangement): boolean {
  return arrangement.sort === DEFAULT_ARRANGEMENT.sort && arrangement.group === DEFAULT_ARRANGEMENT.group;
}

// Sorting -------------------------------------------------------------------------------------------------------------

function placedAt(order: Pick<Order, 'placedAt' | 'createdAt'>): Timestamp {
  return order.placedAt ?? order.createdAt;
}

function newestFirst(a: Order, b: Order): number {
  return placedAt(b).localeCompare(placedAt(a));
}

const comparators: Readonly<Record<SortKey, (a: Order, b: Order) => number>> = {
  newest: newestFirst,
  oldest: (a, b) => placedAt(a).localeCompare(placedAt(b)),
  number: (a, b) => {
    if (a.number === b.number) return newestFirst(a, b);
    if (a.number === undefined) return 1;
    if (b.number === undefined) return -1;
    return a.number - b.number;
  },
  waiting: (a, b) => {
    const aOpen = !isClosed(a);
    const bOpen = !isClosed(b);
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    return aOpen ? placedAt(a).localeCompare(placedAt(b)) : newestFirst(a, b);
  },
  amount: (a, b) => {
    const difference = b.money.dueCents - a.money.dueCents;
    return difference === 0 ? newestFirst(a, b) : difference;
  },
};

/** Items in this sort's order, by their order. Stable. `keepOrder` (a search's best match first) keeps them as given. */
export function sortItems<T>(items: readonly T[], orderOf: (item: T) => Order, sort: SortKey, keepOrder = false): T[] {
  if (keepOrder) return [...items];
  const compare = comparators[sort];
  return [...items].sort((a, b) => compare(orderOf(a), orderOf(b)));
}

export function sortOrders(orders: readonly Order[], sort: SortKey): Order[] {
  return sortItems(orders, (order) => order, sort);
}

// Grouping ------------------------------------------------------------------------------------------------------------

/** Where an order sits on the map: the table it goes to, or the one a pickup's customer said they'd be at. */
export function tableOf(
  order: Pick<Order, 'handover'>,
): { readonly tableId: TableId; readonly label: string } | undefined {
  const { handover } = order;
  const destination = handover.kind === 'onTheSpot' ? undefined : handover.destination;
  return destination?.kind === 'table' ? { tableId: destination.tableId, label: destination.tableLabel } : undefined;
}

export type StatusStage = 'held' | 'preparing' | 'ready' | 'taken' | 'handedOver' | 'cancelled';
const STATUS_ORDER: readonly StatusStage[] = ['held', 'preparing', 'ready', 'taken', 'handedOver', 'cancelled'];

export function statusStage(now: OrderNow): StatusStage {
  switch (now.kind) {
    case 'held':
    case 'preparing':
    case 'ready':
    case 'taken':
    case 'handedOver':
      return now.kind;
    case 'cancelled':
    case 'expired':
      return 'cancelled';
  }
}

export type PaymentGroup = 'owing' | 'paid' | 'refunded' | 'nothingDue';
const PAYMENT_ORDER: readonly PaymentGroup[] = ['owing', 'paid', 'refunded', 'nothingDue'];

export function paymentGroup(order: Pick<Order, 'money' | 'refunded' | 'status'>): PaymentGroup {
  if (order.money.balanceCents > 0 && order.status !== 'cancelled' && order.status !== 'expired') return 'owing';
  if (order.refunded) return 'refunded';
  return order.money.dueCents > 0 ? 'paid' : 'nothingDue';
}

/** What a group's header says; the screen words it. */
export type GroupTitle =
  | { readonly kind: 'destination'; readonly destination: Destination }
  | { readonly kind: 'status'; readonly stage: StatusStage }
  | { readonly kind: 'station'; readonly stationId: StationId | undefined }
  | { readonly kind: 'member'; readonly memberId: MemberId | undefined }
  | { readonly kind: 'payment'; readonly payment: PaymentGroup };

export interface OrderGroup<T> {
  readonly key: string;
  readonly title: GroupTitle;
  /** A table's group: its header opens the table (TableSheet). */
  readonly tableId?: TableId;
  readonly items: readonly T[];
}

export interface GroupNames {
  /** Stations in their own order, for the groups' order. */
  readonly stationRank: (stationId: StationId) => number;
  /** A member's short name, for the groups' order. */
  readonly memberName: (memberId: MemberId) => string | undefined;
}

/** For table grouping: a pickup that said where the customer would be goes under that table. */
function tableDestination(order: Order): Destination {
  const table = tableOf(order);
  if (table !== undefined) return { kind: 'table', tableId: table.tableId, label: table.label };
  const destination = destinationOf(order);
  return destination.kind === 'pickup' ? { kind: 'pickup' } : destination;
}

function stationsOf(order: Order): (StationId | undefined)[] {
  const stations: StationId[] = [];
  for (const line of order.lines) {
    if (line.kind === 'menuEntry' && !stations.includes(line.stationId)) stations.push(line.stationId);
  }
  return stations.length === 0 ? [undefined] : stations;
}

interface Bucket<T> {
  readonly title: GroupTitle;
  readonly tableId?: TableId;
  readonly items: T[];
}

function keysFor(order: Order, group: GroupKey): { readonly key: string; readonly title: GroupTitle }[] {
  switch (group) {
    case 'none':
      return [{ key: 'all', title: { kind: 'payment', payment: 'paid' } }];
    case 'table': {
      const destination = tableDestination(order);
      return [{ key: destinationKey(destination), title: { kind: 'destination', destination } }];
    }
    case 'status': {
      const stage = statusStage(orderNow(order));
      return [{ key: stage, title: { kind: 'status', stage } }];
    }
    case 'station':
      return stationsOf(order).map((stationId) => ({
        key: stationId ?? 'none',
        title: { kind: 'station', stationId },
      }));
    case 'member': {
      const memberId = order.placedBy?.memberId;
      return [{ key: memberId ?? 'customer', title: { kind: 'member', memberId } }];
    }
    case 'payment': {
      const payment = paymentGroup(order);
      return [{ key: payment, title: { kind: 'payment', payment } }];
    }
  }
}

function compareTitles(a: GroupTitle, b: GroupTitle, names: GroupNames): number {
  if (a.kind === 'destination' && b.kind === 'destination') return compareDestinations(a.destination, b.destination);
  if (a.kind === 'status' && b.kind === 'status') return STATUS_ORDER.indexOf(a.stage) - STATUS_ORDER.indexOf(b.stage);
  if (a.kind === 'payment' && b.kind === 'payment') {
    return PAYMENT_ORDER.indexOf(a.payment) - PAYMENT_ORDER.indexOf(b.payment);
  }
  if (a.kind === 'station' && b.kind === 'station') {
    if (a.stationId === undefined || b.stationId === undefined) return a.stationId === undefined ? 1 : -1;
    return names.stationRank(a.stationId) - names.stationRank(b.stationId);
  }
  if (a.kind === 'member' && b.kind === 'member') {
    if (a.memberId === undefined || b.memberId === undefined) return a.memberId === undefined ? 1 : -1;
    return compareLabels(names.memberName(a.memberId) ?? '', names.memberName(b.memberId) ?? '');
  }
  return 0;
}

/**
 * The orders in groups, each group's orders in the order given (sort them first). With `none`, one group holding all.
 * An order goes under every group it belongs to: only stations can have more than one.
 */
export function groupOrders<T>(
  items: readonly T[],
  orderOf: (item: T) => Order,
  group: GroupKey,
  names: GroupNames,
): OrderGroup<T>[] {
  const buckets = new Map<string, Bucket<T>>();
  for (const item of items) {
    const order = orderOf(item);
    for (const { key, title } of keysFor(order, group)) {
      const bucket = buckets.get(key);
      if (bucket !== undefined) {
        bucket.items.push(item);
        continue;
      }
      const tableId =
        title.kind === 'destination' && title.destination.kind === 'table' ? title.destination.tableId : undefined;
      buckets.set(key, { title, ...(tableId === undefined ? {} : { tableId }), items: [item] });
    }
  }
  return [...buckets.entries()]
    .map(([key, bucket]) => ({ key, ...bucket }))
    .sort((a, b) => compareTitles(a.title, b.title, names));
}
