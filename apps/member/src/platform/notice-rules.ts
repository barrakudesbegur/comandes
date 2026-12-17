import { MemberPushData, OrderId } from '@comandes/contract';
import { type EventId, isOnHold, type OrderId as OrderIdValue, type StationId } from '@comandes/domain';

import type { Order } from '@/api';
import { isReadyDelivery, linesNobodyCarries } from '@/features/orders/model';

/**
 * Which notices on the phone are stale (notices.ts): «La 12 és a punt» once someone took it, handed it over or it was
 * cancelled; «Nova comanda» once its station's part is ready. Pure, so it's tested on its own
 * (test/notice-rules.test.ts).
 *
 * The app judges a notice only with news of its order heard after the notice arrived. A push can beat the live socket
 * to the phone; what the cache held before it is the state the push was about to change, so it never clears a notice.
 */

/** A notice in the notification centre, as expo-notifications lists it. */
export interface PresentedNotice {
  readonly identifier: string;
  /** When it arrived, as expo-notifications gives it: seconds on iOS, milliseconds on Android (`noticeTime`). */
  readonly date: number;
  readonly data: unknown;
}

/** The order pushes (MemberPushData). `order.taken` was a silent push that went away (docs/plan-expo-cloud.md). */
export type OrderPushKind = 'order.placed' | 'order.ready' | 'order.collect' | 'order.taken';

export interface NoticeTarget {
  readonly orderId: OrderIdValue;
  /** Undefined when only the notice's tag names the order. */
  readonly eventId: EventId | undefined;
  /**
   * Undefined when only the notice's tag names the order: Android draws a push that arrives in the background itself,
   * and lists it without its data. The API tags every order push `order:<id>` (`apns-collapse-id`, FCM's `tag`).
   */
  readonly kind: OrderPushKind | undefined;
}

/** Below this, a notice's `date` is in seconds (iOS); above, in milliseconds (Android). 10¹¹ ms is March 1973. */
const MILLISECONDS_FROM = 1e11;

/** A notice's arrival, in milliseconds. */
export function noticeTime(date: number): number {
  return date < MILLISECONDS_FROM ? date * 1000 : date;
}

function pushData(data: unknown): MemberPushData | undefined {
  const direct = MemberPushData.safeParse(data);
  if (direct.success) return direct.data;
  // Android lists a notice it drew itself with its FCM data as it came: the payload is the JSON string in `body`.
  if (typeof data !== 'object' || data === null || !('body' in data) || typeof data.body !== 'string') return undefined;
  try {
    const nested = MemberPushData.safeParse(JSON.parse(data.body));
    return nested.success ? nested.data : undefined;
  } catch {
    return undefined;
  }
}

const TAG_PREFIX = 'order:';

/** The order a notice's tag names: the identifier itself (`order:<id>`), or Android's `…foreign_notifications?tag=…`. */
function taggedOrder(identifier: string): OrderIdValue | undefined {
  const query = /[?&]tag=([^&]*)/u.exec(identifier)?.[1];
  let tag = identifier;
  if (query !== undefined) {
    try {
      tag = decodeURIComponent(query);
    } catch {
      return undefined;
    }
  }
  if (!tag.startsWith(TAG_PREFIX)) return undefined;
  const parsed = OrderId.safeParse(tag.slice(TAG_PREFIX.length));
  return parsed.success ? parsed.data : undefined;
}

/** The order a notice is about, when it's about one. Stock notices, Tap to Pay's announcement and the rest: undefined. */
export function noticeTarget(notice: Pick<PresentedNotice, 'identifier' | 'data'>): NoticeTarget | undefined {
  const data = pushData(notice.data);
  if (data !== undefined) {
    // Stock notices aren't about an order: they stay.
    if (!('orderId' in data)) return undefined;
    return { orderId: data.orderId, eventId: data.eventId, kind: data.kind };
  }
  const orderId = taggedOrder(notice.identifier);
  return orderId === undefined ? undefined : { orderId, eventId: undefined, kind: undefined };
}

/** What the query cache holds of one order (notices.ts reads it). */
export interface OrderCopy {
  readonly order: Order;
  /** When the cache wrote it (`dataUpdatedAt`). */
  readonly updatedAt: number;
}

export interface OrderKnowledge {
  readonly order: Order;
  /** When the cache last heard of this order. */
  readonly heardAt: number;
  /**
   * The open orders were loaded again since, and it isn't among them: it closed (handed over, cancelled or expired)
   * while the socket wasn't listening. `order` is the last copy, from before.
   */
  readonly dropped: boolean;
}

function isOpen(order: Pick<Order, 'status'>): boolean {
  return order.status === 'placed' || order.status === 'ready';
}

/**
 * What's known of an order: its entry in the open list (`listed`, with the list's time), its detail, or both, the
 * newest winning. Every change the socket brings writes both; a fresh snapshot rewrites the list and the details of
 * the orders still open, so an open detail older than the list it's missing from belongs to an order that closed.
 */
export function orderKnowledge(input: {
  readonly listed: Order | undefined;
  /** The open list, when it's loaded. */
  readonly listUpdatedAt: number | undefined;
  readonly detail: OrderCopy | undefined;
}): OrderKnowledge | undefined {
  const { listed, listUpdatedAt, detail } = input;
  if (listed !== undefined && listUpdatedAt !== undefined) {
    if (detail !== undefined && detail.order.seq >= listed.seq) {
      return { order: detail.order, heardAt: detail.updatedAt, dropped: false };
    }
    return { order: listed, heardAt: listUpdatedAt, dropped: false };
  }
  if (detail === undefined) return undefined;
  const dropped = listUpdatedAt !== undefined && listUpdatedAt > detail.updatedAt && isOpen(detail.order);
  return { order: detail.order, heardAt: dropped ? listUpdatedAt : detail.updatedAt, dropped };
}

/** This station's part is ready (a bar tablet's own station: notices.ts reads it from the bar view's storage). */
function stationDone(order: Order, stationId: StationId | undefined): boolean {
  if (stationId === undefined) return false;
  return order.tickets.find((ticket) => ticket.stationId === stationId)?.status === 'ready';
}

function placedNeedsAttention(order: Order, stationId: StationId | undefined): boolean {
  return order.status === 'placed' && !isOnHold(order) && !stationDone(order, stationId);
}

/** Still on hold, and nobody has said «Hi vaig» (ADR 0018). Who goes lapses, but the floor is told again then. */
function collectNeedsAttention(order: Order): boolean {
  return isOnHold(order) && order.hold?.collector === undefined;
}

function readyNeedsAttention(order: Order): boolean {
  return isReadyDelivery(order) && linesNobodyCarries(order).length > 0;
}

/**
 * Whether the order behind a notice still asks something of this member:
 * - «Nova comanda» (`order.placed`, a station's tablet): while it's being prepared, and its station's part isn't ready;
 * - «a punt» (`order.ready`, a delivery, a part of one, or a pickup brought instead): while something of it is ready
 *   and nobody carries it. Taken, handed over or cancelled, it's done;
 * - «Cobra la 23» (`order.collect`, ADR 0018): while it's on hold and nobody is on the way;
 * - on the spot, «Ja està llesta» comes as the order hands itself over: it stays, unless the order was cancelled;
 * - a notice known only by its tag: while any of the first three would keep it;
 * - `order.taken` never: it was only ever a signal.
 */
export function needsAttention(
  kind: OrderPushKind | undefined,
  knowledge: OrderKnowledge,
  stationId?: StationId,
): boolean {
  const { order, dropped } = knowledge;
  if (kind === 'order.taken') return false;
  if (order.handover.kind === 'onTheSpot') {
    // Dropped: closed, but how isn't known, and «handed over» is what it says. Keep it.
    return dropped || (order.status !== 'cancelled' && order.status !== 'expired');
  }
  if (dropped) return false;
  switch (kind) {
    case 'order.placed':
      return placedNeedsAttention(order, stationId);
    case 'order.ready':
      return readyNeedsAttention(order);
    case 'order.collect':
      return collectNeedsAttention(order);
    case undefined:
      return placedNeedsAttention(order, stationId) || readyNeedsAttention(order) || collectNeedsAttention(order);
  }
}

/** A notice to clear: about an order the cache heard of since it arrived, which needs nothing more. */
export function isStaleNotice(
  notice: PresentedNotice,
  target: NoticeTarget,
  knowledge: OrderKnowledge | undefined,
  stationId?: StationId,
): boolean {
  if (knowledge === undefined) return false;
  if (knowledge.heardAt < noticeTime(notice.date)) return false;
  return !needsAttention(target.kind, knowledge, stationId);
}
