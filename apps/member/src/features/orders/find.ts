import {
  COLLECTOR_LAPSE_MS,
  isLineReady,
  isOnHold,
  latest,
  parseOrderQuery,
  queuedSince,
  searchOrders,
  type Cents,
  type MemberId,
  type OrderId,
  type OrderMatch,
  type OrderMoment,
  type OrderPerson,
  type SearchableOrder,
  type StationId,
  type Timestamp,
} from '@comandes/domain';

import type { Order } from '@/api';

import {
  clockTime,
  isClosed,
  linesLeft,
  madridOffsetMinutes,
  minutesSince,
  owes,
  partlyHandedOver,
  readySince,
  type OrderLine,
} from './model.ts';
import { joinCa, s } from './strings.ts';

/**
 * «Cercar» (docs/plan-order-finder.md): finding any order of the event and saying what's going on with it, free of
 * React Native so it's unit tested (test/orders-find.test.ts). The search rule itself is the domain's
 * (`searchOrders`); this describes the API's orders to it, keeps the finder's filters («Totes», «En curs»…), and
 * works out the one sentence that answers «on és la meva comanda?» («Es prepara a Barra · fa 6 min»).
 */

// Describing an order for search -------------------------------------------------------------------------------------

/** How someone is tied to an order: the hint under a result says it («Lliurada per Pau»). */
export type PersonRole =
  'placed' | 'charged' | 'carried' | 'handedOver' | 'refunded' | 'gaveAway' | 'givenTo' | 'cancelled';

export type FindMatch = OrderMatch<PersonRole>;

/** A moment as the minute of its day in the event's time zone (Europe/Madrid), for «21:15». */
export function minuteOfDay(iso: Timestamp): number | undefined {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return undefined;
  const local = new Date(ms + madridOffsetMinutes(ms) * 60_000);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

function lineTexts(line: OrderLine): string[] {
  if (line.kind === 'customAmount') return [line.description];
  return [
    line.lineName.one,
    line.lineName.other,
    line.productName,
    ...(line.variantName === undefined ? [] : [line.variantName]),
    ...line.options.map((option) => option.name),
    ...line.otherPicks,
    ...(line.note === undefined ? [] : [line.note]),
  ];
}

/** Who took a payment: the member at the phone or the terminal; nobody for the customer's own phone. */
function chargedBy(payment: Order['payments'][number]): MemberId | undefined {
  switch (payment.method) {
    case 'customerPhone':
      return undefined;
    case 'tapToPay':
      return payment.takenBy?.memberId;
    case 'externalTerminal':
    case 'cash':
      return payment.takenBy.memberId;
  }
}

/** The bank's or Stripe's reference of a payment, to find it from a customer's receipt or the provider's panel. */
function paymentReferences(payment: Order['payments'][number]): string[] {
  switch (payment.method) {
    case 'customerPhone':
      return [payment.redsysOrder, payment.paycometOrder, payment.stripePaymentIntentId].filter(
        (reference) => reference !== undefined,
      );
    case 'tapToPay':
      return [payment.stripePaymentIntentId];
    case 'externalTerminal':
    case 'cash':
      return [];
  }
}

/** Everyone tied to an order, each once per role, in the order things happened to it. */
function peopleOf(
  order: Order,
  nameOf: (memberId: MemberId) => string | undefined,
): readonly OrderPerson<PersonRole>[] {
  const people: OrderPerson<PersonRole>[] = [];
  const add = (memberId: MemberId | undefined, role: PersonRole): void => {
    if (memberId === undefined) return;
    const name = nameOf(memberId);
    if (name !== undefined) addName(name, role);
  };
  const addName = (name: string, role: PersonRole): void => {
    if (!people.some((person) => person.name === name && person.role === role)) people.push({ name, role });
  };
  add(order.placedBy?.memberId, 'placed');
  for (const payment of order.payments) if (payment.status !== 'failed') add(chargedBy(payment), 'charged');
  if (order.handover.kind === 'delivery') add(order.handover.fromPickup?.memberId, 'carried');
  for (const line of order.lines) {
    add(line.taken?.memberId, 'carried');
    add(line.handedOver?.memberId, 'handedOver');
    add(line.giveAway?.memberId, 'gaveAway');
    add(line.giveAway?.recipientMemberId, 'givenTo');
    if (line.giveAway?.collaboratorName !== undefined) addName(line.giveAway.collaboratorName, 'givenTo');
  }
  for (const refund of order.refunds) add(refund.memberId, 'refunded');
  add(order.cancellation?.memberId, 'cancelled');
  // An order handed over whole: whoever the history says handed it over.
  for (const entry of order.history ?? []) {
    if (entry.type === 'order.handed_over' || entry.type === 'order.lines_handed_over') {
      add(entry.memberId, 'handedOver');
    }
  }
  return people;
}

/** What search knows about an order (`SearchableOrder`), with member names from the roster. */
export function searchableOrder(
  order: Order,
  nameOf: (memberId: MemberId) => string | undefined,
): SearchableOrder<PersonRole> {
  const { handover } = order;
  const spot =
    handover.kind === 'delivery' ? handover.destination : handover.kind === 'pickup' ? handover.destination : undefined;
  const placedAt = order.placedAt ?? order.createdAt;
  const handedOverAt = order.handedOverAt ?? latest(order.lines.map((line) => line.handedOver?.at));
  const moments: OrderMoment[] = [];
  const placedMinute = minuteOfDay(placedAt);
  if (placedMinute !== undefined) moments.push({ kind: 'placed', minute: placedMinute });
  const handedMinute = handedOverAt === undefined ? undefined : minuteOfDay(handedOverAt);
  if (handedMinute !== undefined) moments.push({ kind: 'handedOver', minute: handedMinute });
  const amounts: Cents[] = [
    order.money.dueCents,
    ...order.payments.filter((payment) => payment.status !== 'failed').map((payment) => payment.amountCents),
    ...order.refunds.filter((refund) => refund.status !== 'failed').map((refund) => refund.amountCents),
  ];
  return {
    ...(order.number === undefined ? {} : { number: order.number }),
    ...(spot?.kind === 'table' ? { tableLabel: spot.tableLabel } : {}),
    ...(spot?.kind === 'place' ? { place: spot.place } : {}),
    ...(order.customerName === undefined ? {} : { customerName: order.customerName }),
    lines: order.lines.flatMap(lineTexts),
    people: peopleOf(order, nameOf),
    references: [...order.payments.flatMap(paymentReferences), order.id],
    amounts,
    moments,
    open: order.status === 'placed' || order.status === 'ready',
    placedAt,
  };
}

type NameOf = (memberId: MemberId) => string | undefined;

/**
 * Each order's description, kept while the order (the same object: the cache keeps unchanged orders as they were) and
 * the names don't change, so typing another key describes nothing again, and the domain's folded texts, kept per
 * description, are reused too.
 */
const described = new WeakMap<Order, { readonly nameOf: NameOf; readonly order: SearchableOrder<PersonRole> }>();

export function describedOrder(order: Order, nameOf: NameOf): SearchableOrder<PersonRole> {
  const known = described.get(order);
  if (known?.nameOf === nameOf) return known.order;
  const fresh = searchableOrder(order, nameOf);
  described.set(order, { nameOf, order: fresh });
  return fresh;
}

// Recently viewed -------------------------------------------------------------------------------------------------------

/** How many orders «Vistes fa poc» keeps (recent.ts). */
export const RECENT_ORDERS = 6;

/** The list with `orderId` first, each once, at most `RECENT_ORDERS` long. */
export function withRecent(list: readonly OrderId[], orderId: OrderId): OrderId[] {
  return [orderId, ...list.filter((candidate) => candidate !== orderId)].slice(0, RECENT_ORDERS);
}

/**
 * A key of the bar's number pad into the search box: a digit joins the number being typed (after a space when a word
 * is there), and backspace takes the last character back.
 */
export function typeOnPad(query: string, key: string): string {
  if (key === 'backspace') return query.slice(0, -1).trimEnd();
  if (!/^\d$/u.test(key)) return query;
  const last = query.at(-1);
  return last === undefined || /[\d\s:#,.]/u.test(last) ? `${query}${key}` : `${query} ${key}`;
}

// Filters --------------------------------------------------------------------------------------------------------------

/**
 * The finder's filters, one at a time, over every order: «Totes» (the default, and where a new search starts), «En
 * curs» (being prepared or brought), «Sense pagar» (something still to charge), «Lliurades», «Cancel·lades» (with the
 * expired ones). Never kept between visits: a filter left on is how an order «goes missing» (Toast's own help says so).
 */
export type FindScope = 'all' | 'live' | 'unpaid' | 'handedOver' | 'cancelled';

export const FIND_SCOPES: readonly FindScope[] = ['all', 'live', 'unpaid', 'handedOver', 'cancelled'];

export function inScope(order: Pick<Order, 'status' | 'money'>, scope: FindScope): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'live':
      return !isClosed(order);
    case 'unpaid':
      return owes(order) && order.status !== 'cancelled' && order.status !== 'expired';
    case 'handedOver':
      return order.status === 'handedOver';
    case 'cancelled':
      return order.status === 'cancelled' || order.status === 'expired';
  }
}

export interface FoundOrder {
  readonly order: Order;
  /** Why it matched, one per part of the query; empty with no query. */
  readonly matches: readonly FindMatch[];
}

export interface FindResult {
  /** Nothing typed yet (or only a keyword): `found` is the latest orders in the filter, newest first. */
  readonly browsing: boolean;
  readonly found: readonly FoundOrder[];
  /** Matches the filter hides: «2 més a Totes». */
  readonly hidden: number;
}

/**
 * The orders that fit a query and a filter, best first (`searchOrders`); with no query, the filter's orders, newest
 * first. `describe` turns an order into what search knows (the screen keeps those while its orders don't change).
 */
export function findOrders(
  orders: readonly Order[],
  query: string,
  scope: FindScope,
  describe: (order: Order) => SearchableOrder<PersonRole>,
): FindResult {
  const parts = parseOrderQuery(query);
  const results = searchOrders(orders, parts, describe);
  const found = results
    .filter((result) => inScope(result.item, scope))
    .map((result) => ({ order: result.item, matches: result.matches }));
  return { browsing: parts.length === 0, found, hidden: results.length - found.length };
}

/** What a match says beside a result, when the row doesn't show it already: who, a reference, an amount, a time. */
export type MatchHint =
  | { readonly kind: 'person'; readonly person: OrderPerson<PersonRole> }
  | { readonly kind: 'reference'; readonly reference: string }
  | { readonly kind: 'amount'; readonly cents: Cents }
  | { readonly kind: 'time'; readonly moment: OrderMoment };

export function matchHints(matches: readonly FindMatch[]): MatchHint[] {
  const hints: MatchHint[] = [];
  for (const match of matches) {
    switch (match.field) {
      case 'person':
        hints.push({ kind: 'person', person: match.person });
        break;
      case 'reference':
        hints.push({ kind: 'reference', reference: match.reference });
        break;
      case 'amount':
        hints.push({ kind: 'amount', cents: match.cents });
        break;
      case 'time':
        hints.push({ kind: 'time', moment: match.moment });
        break;
      case 'number':
      case 'table':
      case 'customer':
      case 'place':
      case 'line':
        break;
    }
  }
  return hints;
}

// What's going on with it now ----------------------------------------------------------------------------------------

/**
 * Where an order is now, for «on és la meva comanda?»: the screen turns it into one sentence («Llesta a Barra, per
 * recollir · fa 3 min»). Of what's still to hand over, anything being prepared says so first; else what a member
 * carries; else what's waiting ready.
 */
export type OrderNow =
  /** On hold (ADR 0018): nobody makes it until it's paid. `collector` is who said «Hi vaig», which lapses. */
  | {
      readonly kind: 'held';
      readonly since: Timestamp;
      readonly collector?: { readonly memberId: MemberId; readonly at: Timestamp };
      readonly partHandedOver: boolean;
    }
  | {
      readonly kind: 'preparing';
      readonly stations: readonly StationId[];
      readonly since: Timestamp;
      /** Some of the rest is ready already. */
      readonly partReady: boolean;
      /** The customer has part of it. */
      readonly partHandedOver: boolean;
    }
  | {
      readonly kind: 'ready';
      readonly stations: readonly StationId[];
      readonly since: Timestamp;
      readonly handover: Order['handover']['kind'];
      readonly partHandedOver: boolean;
    }
  | { readonly kind: 'taken'; readonly memberId: MemberId; readonly since: Timestamp }
  | { readonly kind: 'handedOver'; readonly at?: Timestamp; readonly memberId?: MemberId }
  | { readonly kind: 'cancelled'; readonly rejected: boolean; readonly reason?: string; readonly at?: Timestamp }
  | { readonly kind: 'expired' };

function stationsOf(lines: readonly OrderLine[]): StationId[] {
  const stations: StationId[] = [];
  for (const line of lines) {
    if (line.kind === 'menuEntry' && !stations.includes(line.stationId)) stations.push(line.stationId);
  }
  return stations;
}

/** The last handover of a line, with who did it. */
function lastHandover(order: Order): { readonly at?: Timestamp; readonly memberId?: MemberId } {
  let last: { at: Timestamp; memberId?: MemberId } | undefined;
  for (const line of order.lines) {
    const mark = line.handedOver;
    if (mark !== undefined && (last === undefined || mark.at > last.at)) last = mark;
  }
  const entry = [...(order.history ?? [])].reverse().find((candidate) => candidate.type === 'order.handed_over');
  const at = order.handedOverAt ?? last?.at ?? order.closedAt;
  const memberId = last?.memberId ?? entry?.memberId;
  return { ...(at === undefined ? {} : { at }), ...(memberId === undefined ? {} : { memberId }) };
}

export function orderNow(order: Order): OrderNow {
  switch (order.status) {
    case 'cancelled': {
      const reason = order.cancellation?.reason;
      return {
        kind: 'cancelled',
        rejected: order.cancellation?.kind === 'rejected',
        ...(reason === undefined ? {} : { reason }),
        ...(order.closedAt === undefined ? {} : { at: order.closedAt }),
      };
    }
    case 'expired':
      return { kind: 'expired' };
    case 'handedOver':
      return { kind: 'handedOver', ...lastHandover(order) };
    case 'awaitingPayment':
    case 'placed':
    case 'ready':
      break;
  }
  const left = linesLeft(order);
  const preparing = left.filter((line) => !isLineReady(line));
  const ready = left.filter(isLineReady);
  const partHandedOver = partlyHandedOver(order);
  if (isOnHold(order) && order.hold !== undefined) {
    const { at, collector } = order.hold;
    return { kind: 'held', since: at, ...(collector === undefined ? {} : { collector }), partHandedOver };
  }
  if (preparing.length > 0) {
    return {
      kind: 'preparing',
      stations: stationsOf(preparing),
      since: queuedSince(order),
      partReady: ready.length > 0,
      partHandedOver,
    };
  }
  const taken = ready.filter((line) => line.taken !== undefined);
  const carrier = taken
    .flatMap((line) => (line.taken === undefined ? [] : [line.taken]))
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  if (carrier !== undefined && taken.length === ready.length) {
    return { kind: 'taken', memberId: carrier.memberId, since: carrier.at };
  }
  if (ready.length === 0) return { kind: 'handedOver', ...lastHandover(order) };
  return {
    kind: 'ready',
    stations: stationsOf(ready),
    since: readySince(order),
    handover: order.handover.kind,
    partHandedOver,
  };
}

/** Names for the sentence: a station's, a member's short name. Undefined when unknown. */
export interface NowNames {
  readonly station: (stationId: StationId) => string | undefined;
  readonly member: (memberId: MemberId) => string | undefined;
}

/** «Es prepara a Barra · fa 6 min · una part llesta», «De camí · Pau · fa 2 min», «Lliurada a les 21:14 · Pau». */
export function nowSentence(now: OrderNow, nowMs: number, names: NowNames): string {
  const text = s.find.now;
  const stations = (ids: readonly StationId[]): string =>
    joinCa(
      ids.flatMap((id) => {
        const name = names.station(id);
        return name === undefined ? [] : [name];
      }),
    );
  const since = (at: Timestamp): string => s.find.ago(minutesSince(at, nowMs));
  switch (now.kind) {
    case 'held': {
      const { collector } = now;
      const going = collector !== undefined && nowMs - Date.parse(collector.at) < COLLECTOR_LAPSE_MS;
      const head = going
        ? text.heldGoing(names.member(collector.memberId) ?? '…', since(collector.at))
        : text.held(since(now.since));
      return now.partHandedOver ? `${head} · ${text.partHandedOver}` : head;
    }
    case 'preparing': {
      const where = stations(now.stations);
      const extras = [...(now.partReady ? [text.partReady] : []), ...(now.partHandedOver ? [text.partHandedOver] : [])];
      const head = where === '' ? text.preparingAnywhere(since(now.since)) : text.preparing(where, since(now.since));
      return [head, ...extras].join(' · ');
    }
    case 'ready': {
      const where = stations(now.stations);
      const head =
        where === ''
          ? text.ready(since(now.since))
          : now.handover === 'pickup'
            ? text.readyPickup(where, since(now.since))
            : now.handover === 'delivery'
              ? text.readyDelivery(where, since(now.since))
              : text.readyHere(where, since(now.since));
      return now.partHandedOver ? `${head} · ${text.partHandedOver}` : head;
    }
    case 'taken':
      return text.taken(names.member(now.memberId) ?? '…', since(now.since));
    case 'handedOver':
      return text.handedOver(
        now.at === undefined ? undefined : clockTime(now.at),
        now.memberId === undefined ? undefined : names.member(now.memberId),
      );
    case 'cancelled':
      return text.cancelled(now.rejected, now.at === undefined ? undefined : clockTime(now.at), now.reason);
    case 'expired':
      return text.expired;
  }
}
