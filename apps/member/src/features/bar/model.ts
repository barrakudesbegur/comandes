import {
  changeToBring,
  collectorOf,
  countedLineName,
  HOLD_REMINDER_MS,
  isLineReady,
  isOnHold,
  latest,
  lineNameFor,
  linesToBring,
  linesToTake,
  orderLineName,
  PICKUP_WAIT_BEFORE_BRINGING_MS,
  pickupWaitingSince,
  queuedSince,
  type Cents,
  type HandoverPayment,
  type LineId,
  type LineName,
  type MemberId,
  type MenuEntryId,
  type OrderId,
  type PaymentState,
  type StationId,
  type VariantId,
} from '@comandes/domain';

import type { Order } from '@/api';
import { optimisticHandOver, optimisticTicketReady, optimisticTicketUnready } from '@/features/orders/model';

/**
 * The bar view's data, derived from the open orders the live socket keeps in the cache. Pure (no React, no React
 * Native), so the queue's rules are unit tested (test/bar-model.test.ts):
 * - the queue: one station ticket per order still preparing here, oldest first. An order on hold (ADR 0018) is in
 *   neither the queue nor the counts: it waits in `heldOrders` until it's paid or let through;
 * - intents: what this device asked for and the server hasn't confirmed yet (a «Llest» still on its way, or queued
 *   offline), laid over the server's data so a ticket never pops back while its change is in flight;
 * - the ready shelf, the all-day counts and the age timers.
 */
export type Handover = Order['handover'];
export type OrderLine = Order['lines'][number];
export type MenuEntryLine = Extract<OrderLine, { readonly kind: 'menuEntry' }>;
export type LineIllustration = MenuEntryLine['illustration'];

export interface TicketLine {
  /** `orderId:lineId`: what a strike is remembered by. */
  readonly key: string;
  readonly id: LineId;
  readonly quantity: number;
  /** What one is called (ADR 0011): «Estrella» / «Estrelles», «Combinat de rom». */
  readonly lineName: LineName;
  /** With its count, as the ticket reads it: «Estrella», «2 Estrelles», «2 × Patates xips». */
  readonly title: string;
  /** The picks the name doesn't say, for pouring: «Fanta Taronja». */
  readonly otherPicks: readonly string[];
  /** The price label it was sold at (ADR 0013): «Des de la Quina 3». */
  readonly priceLabel: string | undefined;
  readonly note: string | undefined;
  readonly illustration: LineIllustration;
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly alcohol: boolean;
}

export interface StationTicket {
  /** Everything already prepared or handed out with the tray, including bingo cards. */
  readonly toGive: readonly TicketLine[];
  readonly alcohol: boolean;
  /** Whether finishing this ticket can send the entire delivery now. */
  readonly dispatchable: boolean;
  readonly payment: HandoverPayment | undefined;
  readonly paymentPending: boolean;
  /** `orderId:stationId`. */
  readonly key: string;
  readonly orderId: OrderId;
  readonly stationId: StationId;
  readonly number: number | undefined;
  readonly handover: Handover;
  readonly customerName: string | undefined;
  readonly placedBy: MemberId | undefined;
  /** When this station got it: as it was placed, or when it was let through (ADR 0018). The age counts from it. */
  readonly since: string;
  /** Let through after waiting for its money: when the customer ordered, to show the real wait. */
  readonly orderedAt: string | undefined;
  readonly lines: readonly TicketLine[];
  readonly paymentState: PaymentState;
  readonly owedCents: Cents;
  /** The order's other stations still preparing their part («També a Cuina»). */
  readonly otherStations: readonly StationId[];
}

/** An order on hold with something to prepare here (ADR 0018): who has to collect it, and how. */
export interface HeldItem {
  readonly key: string;
  readonly orderId: OrderId;
  readonly number: number | undefined;
  readonly handover: Handover;
  readonly customerName: string | undefined;
  readonly owedCents: Cents;
  /** Since when it waits for its money. */
  readonly heldAt: string;
  /** Who is on the way to collect it, while that still counts. */
  readonly collector: MemberId | undefined;
  /** A pickup that doesn't say where its customer is: they come to the bar to pay. */
  readonly paysHere: boolean;
  readonly payment: HandoverPayment | undefined;
  /** The change to bring, when they said what they'd pay with. */
  readonly changeCents: Cents | undefined;
  /** What it has for this station: «2 Estrelles · Bikini». */
  readonly summary: string;
}

export interface ShelfItem {
  readonly version: number;
  readonly payment: HandoverPayment | undefined;
  readonly paymentPending: boolean;
  readonly dispatchable: boolean;
  readonly key: string;
  readonly orderId: OrderId;
  readonly number: number | undefined;
  readonly handover: Handover;
  readonly customerName: string | undefined;
  readonly readyAt: string;
  readonly paymentState: PaymentState;
  /** What the order costs now (less removed lines, give-aways and refunds), paid or not: the row's price. */
  readonly dueCents: Cents;
  /** What is still to charge of it. */
  readonly owedCents: Cents;
  readonly takenBy: MemberId | undefined;
  /** Who is waiting at the bar for an on-the-spot order. */
  readonly placedBy: MemberId | undefined;
  /** Other stations the order still waits for; empty once the whole order is ready. */
  readonly waitingStations: readonly StationId[];
  /**
   * What the row's button hands over. «Recollida»: the ready lines here and the lines to give with them (`toGive`).
   * A delivery includes every ready line still to hand over, whoever carries it and whatever its station, as
   * one take carries them all (ADR 0012).
   */
  readonly lineIds: readonly LineId[];
  /**
   * What no station prepares (a bingo card), to give with the order: it isn't on the counter, so the shelf lists it.
   * Ready since the order was placed, and handed out wherever the order is collected. What a member already carries
   * isn't listed: they have it.
   */
  readonly toGive: readonly TicketLine[];
  /** A pickup with something ready here: the station hands it over («Recollida»). */
  readonly collectable: boolean;
  /** Ready lines still at the bar, even when waiting for another station. */
  readonly takeable: boolean;
  /**
   * A pickup: since when something of it has waited to be collected (the first part ready, at any station), for
   * «Espera fa 6 min». Undefined for other handovers.
   */
  readonly waitingSince: string | undefined;
  readonly alcohol: boolean;
}

export interface CountRow {
  /** `menuEntryId/lineName`. */
  readonly key: string;
  /** The line name for the count: «Estrella» for one, «Estrelles» for more. */
  readonly name: string;
  readonly quantity: number;
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly illustration: LineIllustration;
}

// Lines and tickets -----------------------------------------------------------------------------------------------

function isMenuEntryLine(line: OrderLine): line is MenuEntryLine {
  return line.kind === 'menuEntry';
}

/** Still to hand over: not removed, not handed over (on its own, or with the whole order). ADR 0010. */
function isLeft(order: Pick<Order, 'status'>, line: OrderLine): boolean {
  return line.removed === undefined && line.handedOver === undefined && order.status !== 'handedOver';
}

/**
 * The lines of a station's ticket: menu entries of that station still to hand over, ready or not. A part handed over
 * (from a tray, or brought already) has left it. Custom amounts have no station.
 */
export function stationLines(order: Pick<Order, 'status' | 'lines'>, stationId: StationId): readonly MenuEntryLine[] {
  return order.lines.filter(
    (line): line is MenuEntryLine => isMenuEntryLine(line) && isLeft(order, line) && line.stationId === stationId,
  );
}

/** The stations with something left to hand over on this order. */
function liveStations(order: Pick<Order, 'status' | 'lines'>): ReadonlySet<StationId> {
  const stations = new Set<StationId>();
  for (const line of order.lines) {
    if (isMenuEntryLine(line) && isLeft(order, line)) stations.add(line.stationId);
  }
  return stations;
}

function ticketLine(orderId: OrderId, line: MenuEntryLine): TicketLine {
  const named = orderLineName(line);
  return {
    key: `${orderId}:${line.id}`,
    id: line.id,
    quantity: line.quantity,
    lineName: named.lineName,
    title: countedLineName(line.quantity, named.lineName),
    otherPicks: named.otherPicks,
    priceLabel: line.priceLabel,
    note: line.note,
    illustration: line.illustration,
    menuEntryId: line.menuEntryId,
    variantId: line.variantId,
    alcohol: line.alcohol,
  };
}

export function placedAt(order: Pick<Order, 'placedAt' | 'createdAt'>): string {
  return order.placedAt ?? order.createdAt;
}

export function ticketKey(orderId: OrderId, stationId: StationId): string {
  return `${orderId}:${stationId}`;
}

function byTime<T>(time: (item: T) => string, number: (item: T) => number | undefined) {
  return (a: T, b: T): number => {
    const order = time(a).localeCompare(time(b));
    if (order !== 0) return order;
    return (number(a) ?? 0) - (number(b) ?? 0);
  };
}

/**
 * The station's queue: one ticket for each placed order with lines still to prepare here, oldest first (screens.md ›
 * Queue). It holds only those lines: a part marked ready waits on the shelf, and a part handed over is gone (ADR 0010).
 */
export function stationQueue(orders: readonly Order[], stationId: StationId): readonly StationTicket[] {
  const tickets: StationTicket[] = [];
  for (const order of orders) {
    if (order.status !== 'placed' || isOnHold(order)) continue;
    const lines = stationLines(order, stationId).filter((line) => !isLineReady(line));
    if (lines.length === 0) continue;
    const live = liveStations(order);
    tickets.push({
      key: ticketKey(order.id, stationId),
      toGive: order.lines
        .filter(isMenuEntryLine)
        .filter((line) => isLeft(order, line) && isLineReady(line) && line.taken === undefined)
        .map((line) => ticketLine(order.id, line)),
      alcohol: order.lines.some((line) => isLeft(order, line) && line.alcohol),
      dispatchable:
        order.handover.kind === 'delivery' &&
        completesOrder(order, stationId) &&
        !order.lines.some((line) => isLeft(order, line) && line.taken !== undefined),
      payment: order.money.balanceCents > 0 ? order.handoverPayment : undefined,
      paymentPending: order.money.pendingCents > 0,
      orderId: order.id,
      stationId,
      number: order.number,
      handover: order.handover,
      customerName: order.customerName,
      placedBy: order.placedBy?.memberId,
      since: queuedSince(order),
      orderedAt: order.releasedAt === undefined ? undefined : placedAt(order),
      lines: lines.map((line) => ticketLine(order.id, line)),
      paymentState: order.paymentState,
      owedCents: order.money.balanceCents,
      otherStations: order.tickets
        .filter((other) => other.stationId !== stationId && other.status === 'preparing' && live.has(other.stationId))
        .map((other) => other.stationId),
    });
  }
  return tickets.sort(
    byTime(
      (ticket) => ticket.since,
      (ticket) => ticket.number,
    ),
  );
}

/**
 * «Esperen el cobrament» (ADR 0018): the orders on hold with something to prepare here, longest waiting first. They
 * aren't in the queue nor in the counts, so nobody starts them by mistake; the strip keeps them from being forgotten.
 */
export function heldOrders(orders: readonly Order[], stationId: StationId, nowMs: number): readonly HeldItem[] {
  const now = new Date(nowMs).toISOString();
  const items = orders.flatMap((order): HeldItem[] => {
    if (!isOnHold(order) || order.hold === undefined) return [];
    const lines = stationLines(order, stationId).filter((line) => !isLineReady(line));
    if (lines.length === 0) return [];
    return [
      {
        key: order.id,
        orderId: order.id,
        number: order.number,
        handover: order.handover,
        customerName: order.customerName,
        owedCents: order.money.balanceCents,
        heldAt: order.hold.at,
        collector: collectorOf(order, now)?.memberId,
        paysHere: order.handover.kind === 'pickup' && order.handover.destination === undefined,
        payment: order.handoverPayment,
        changeCents: changeToBring(order.handoverPayment, order.money.balanceCents),
        summary: lines.map((line) => ticketLine(order.id, line).title).join(' · '),
      },
    ];
  });
  return items.sort(
    byTime(
      (item) => item.heldAt,
      (item) => item.number,
    ),
  );
}

/** Whether an order on hold has waited long with nobody on the way, so its card turns red (ADR 0018). */
export function heldTooLong(item: Pick<HeldItem, 'heldAt' | 'collector'>, nowMs: number): boolean {
  return item.collector === undefined && nowMs - Date.parse(item.heldAt) >= HOLD_REMINDER_MS;
}

/** What a ticket is remembered by for its arrival sound: one let through is new to the bar again. */
export function arrivalKey(ticket: Pick<StationTicket, 'key' | 'since'>): string {
  return `${ticket.key}@${ticket.since}`;
}

/** Who carries a station's ready part (ADR 0012): one member carrying all of it; else nobody yet, it still waits. */
function carrierOf(ready: readonly MenuEntryLine[]): MemberId | undefined {
  const first = ready[0]?.taken?.memberId;
  return first !== undefined && ready.every((line) => line.taken?.memberId === first) ? first : undefined;
}

/**
 * The lines of an order that stations preparing nothing (`prepares: false`, such as «Cartrons») hand out as they are:
 * still to hand over, and ready (since the order was placed). Every preparing station's shelf gives them with the
 * order, and the first to hand them over clears them everywhere (screens.md › Sidebar).
 */
export function linesToHandOut(
  order: Pick<Order, 'status' | 'lines'>,
  handedOut: ReadonlySet<StationId>,
): readonly MenuEntryLine[] {
  return order.lines.filter(
    (line): line is MenuEntryLine =>
      isMenuEntryLine(line) && isLeft(order, line) && handedOut.has(line.stationId) && isLineReady(line),
  );
}

/** The stations that prepare nothing: their lines are handed out wherever the order is collected. */
export function nonPreparingStations(
  stations: readonly { readonly id: StationId; readonly prepares: boolean }[],
): ReadonlySet<StationId> {
  return new Set(stations.filter((station) => !station.prepares).map((station) => station.id));
}

/**
 * The ready shelf (screens.md › Sidebar): what this station finished and hasn't been handed over yet, the whole
 * ticket or the part that's ready (ADR 0010), with what no station prepares to give with it (a bingo card). Ready
 * pickups get «Recollida». Only a complete, unclaimed delivery can be sent in one tap.
 * An order whose only ready part is a card is here too: its number is on the ready board at once. An order with a
 * part still being prepared here or at another station shows which.
 *
 * `stations` says which stations prepare nothing; left out (not loaded yet), none.
 */
export function readyShelf(
  orders: readonly Order[],
  stationId: StationId,
  stations: readonly { readonly id: StationId; readonly prepares: boolean }[] = [],
): readonly ShelfItem[] {
  const handedOut = nonPreparingStations(stations);
  const items: ShelfItem[] = [];
  for (const order of orders) {
    if (order.status !== 'ready' && order.status !== 'placed') continue;
    // On hold, even its cards wait: they go with whoever collects it (ADR 0018).
    if (isOnHold(order)) continue;
    // At a station that prepares nothing itself, its lines are handed out like the others'.
    const ready = handedOut.has(stationId) ? [] : stationLines(order, stationId).filter(isLineReady);
    const handOut = linesToHandOut(order, handedOut);
    const toGive = handOut.filter((line) => line.taken === undefined);
    if (ready.length === 0 && toGive.length === 0) continue;
    const collected = [...ready, ...toGive];
    const handsOver = order.handover.kind === 'delivery' ? linesToBring(order) : collected;
    const live = liveStations(order);
    const waitingStations =
      order.status === 'ready'
        ? []
        : order.tickets
            .filter((other) => other.status === 'preparing' && live.has(other.stationId))
            .map((other) => other.stationId);
    // An on-the-spot order is handed over by itself once ready: it's on the shelf only while it waits for others.
    if (order.handover.kind === 'onTheSpot' && waitingStations.length === 0) continue;
    items.push({
      key: order.id,
      orderId: order.id,
      number: order.number,
      handover: order.handover,
      customerName: order.customerName,
      version: order.version,
      payment: order.money.balanceCents > 0 ? order.handoverPayment : undefined,
      paymentPending: order.money.pendingCents > 0,
      dispatchable:
        order.handover.kind === 'delivery' &&
        order.status === 'ready' &&
        handsOver.length > 0 &&
        handsOver.every((line) => line.taken === undefined),
      readyAt: latest(collected.map((line) => line.readyAt)) ?? order.readyAt ?? order.updatedAt,
      lineIds: handsOver.map((line) => line.id),
      toGive: toGive.map((line) => ticketLine(order.id, line)),
      paymentState: order.paymentState,
      dueCents: order.money.dueCents,
      owedCents: order.money.balanceCents,
      takenBy: carrierOf([...ready, ...handOut]),
      placedBy: order.placedBy?.memberId,
      waitingStations,
      collectable: order.handover.kind === 'pickup',
      takeable: order.handover.kind === 'delivery' && linesToTake(order).length > 0,
      waitingSince: pickupWaitingSince(order),
      alcohol: order.lines.some((line) => line.removed === undefined && line.alcohol),
    });
  }
  return items.sort(
    byTime(
      (item) => item.readyAt,
      (item) => item.number,
    ),
  );
}

/**
 * The all-day counts (screens.md › Sidebar): units of each line name still to prepare, «Estrelles ×14». Lines already
 * struck through on this device count as done.
 */
export function allDayCounts(
  tickets: readonly StationTicket[],
  struck: ReadonlySet<string> = new Set(),
): readonly CountRow[] {
  const rows = new Map<string, CountRow>();
  for (const ticket of tickets) {
    for (const line of ticket.lines) {
      if (struck.has(line.key)) continue;
      const key = `${line.menuEntryId}/${line.lineName.one}`;
      const current = rows.get(key);
      const quantity = (current?.quantity ?? 0) + line.quantity;
      rows.set(key, {
        key,
        name: lineNameFor(quantity, line.lineName),
        quantity,
        menuEntryId: line.menuEntryId,
        variantId: current?.variantId ?? line.variantId,
        illustration: current?.illustration ?? (line.otherPicks.length === 0 ? line.illustration : undefined),
      });
    }
  }
  return [...rows.values()].sort((a, b) =>
    b.quantity === a.quantity ? a.name.localeCompare(b.name, 'ca') : b.quantity - a.quantity,
  );
}

// Intents: changes this device made that the server hasn't confirmed --------------------------------------------

export type TicketIntent =
  | {
      readonly kind: 'ready';
      readonly dispatch?: true;
      readonly orderId: OrderId;
      readonly stationId: StationId;
      /** Only these lines: part of the ticket (ADR 0010). */
      readonly lineIds?: readonly LineId[];
    }
  | { readonly kind: 'dispatch'; readonly orderId: OrderId }
  | {
      readonly kind: 'unready';
      readonly orderId: OrderId;
      readonly stationId: StationId;
      readonly version?: number;
      readonly lineIds?: readonly LineId[];
    }
  | { readonly kind: 'handOver'; readonly orderId: OrderId; readonly lineIds?: readonly LineId[] };

/** Whether «Llest» at this station would finish the order: everything else left is ready already. */
export function completesOrder(order: Order, stationId: StationId): boolean {
  return order.lines.every(
    (line) => !isLeft(order, line) || (isMenuEntryLine(line) && line.stationId === stationId) || isLineReady(line),
  );
}

/**
 * «Llest» at one station (or part of its ticket): those lines are ready, and the order too once everything left is.
 * An on-the-spot order is then handed over by itself: its member is waiting at the bar (domain.md › Handover per
 * kind). The domain's own rule, so the queue shows what the API will do.
 */
export function withTicketReady(order: Order, stationId: StationId, now: string, lineIds?: readonly LineId[]): Order {
  return optimisticTicketReady(order, stationId, now, lineIds);
}

/** «Desfer»: the ticket's ready lines are being prepared again, and a ready order goes back to placed. */
export function withTicketUnready(
  order: Order,
  stationId: StationId,
  now = new Date().toISOString(),
  lineIds?: readonly LineId[],
): Order {
  return optimisticTicketUnready(order, stationId, now, lineIds);
}

/** «Recollida»: the ready part (or all of it) is handed over; the order leaves the open ones once nothing is left. */
export function withHandedOver(order: Order, now: string, lineIds?: readonly LineId[]): Order {
  return optimisticHandOver(order, now, lineIds);
}

export function applyIntent(order: Order, intent: TicketIntent, now: string): Order {
  if (order.id !== intent.orderId) return order;
  switch (intent.kind) {
    case 'dispatch':
      // BarView keeps this row out of the shelf until the authoritative take arrives.
      return order;
    case 'ready':
      return withTicketReady(order, intent.stationId, now, intent.lineIds);
    case 'unready':
      // A newer change (especially a dispatch from another tablet) wins even during a queued undo.
      if (intent.version !== undefined && intent.version !== order.version) return order;
      return withTicketUnready(order, intent.stationId, now, intent.lineIds);
    case 'handOver':
      return withHandedOver(order, now, intent.lineIds);
  }
}

/**
 * Which of `lineIds` are still to hand over, by the open orders as the cache has them now. A payment can have handed a
 * delivery over by itself (domain › handsOverOnPayment), or another device did, while «Lliurar» waited for «Desfer»:
 * naming those lines again would be refused.
 */
export function stillToHandOver(
  orders: readonly Order[],
  orderId: OrderId,
  lineIds: readonly LineId[],
): readonly LineId[] {
  const order = orders.find((candidate) => candidate.id === orderId);
  if (order === undefined) return [];
  const left = new Set(linesToBring(order).map((line) => line.id));
  return lineIds.filter((lineId) => left.has(lineId));
}

/**
 * The orders as they'll be once this device's pending changes land, in the order they were made (a «Llest» then
 * its «Desfer» cancel out). Orders handed over leave the list.
 */
export function applyIntents(
  orders: readonly Order[],
  intents: readonly TicketIntent[],
  now: string,
): readonly Order[] {
  if (intents.length === 0) return orders;
  return orders
    .map((order) => intents.reduce((current, intent) => applyIntent(current, intent, now), order))
    .filter((order) => order.status === 'placed' || order.status === 'ready');
}

/**
 * Whether a pickup on the shelf has waited long enough that nobody is likely to come (ADR 0014): it then offers
 * «Portar-la» beside «Recollida». The domain's `PICKUP_WAIT_BEFORE_BRINGING_MS`, 5 minutes.
 */
export function waitedTooLong(item: Pick<ShelfItem, 'waitingSince'>, now: number): boolean {
  if (item.waitingSince === undefined) return false;
  const since = Date.parse(item.waitingSince);
  return !Number.isNaN(since) && now - since >= PICKUP_WAIT_BEFORE_BRINGING_MS;
}

// Age --------------------------------------------------------------------------------------------------------------

/** From this many minutes a ticket's timer turns amber, and after the late one, red (BarView › renderVals). */
export const AGE_WARN_MINUTES = 5;
export const AGE_LATE_MINUTES = 10;
/** A ticket younger than this wears the «Nova» tag. */
export const NEW_TICKET_MS = 60_000;

export type AgeLevel = 'ok' | 'warn' | 'late';

export function ageMinutes(since: string, now: number): number {
  const start = Date.parse(since);
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((now - start) / 60_000));
}

export function ageLevel(minutes: number): AgeLevel {
  if (minutes < AGE_WARN_MINUTES) return 'ok';
  if (minutes <= AGE_LATE_MINUTES) return 'warn';
  return 'late';
}

export function isNewTicket(since: string, now: number): boolean {
  const start = Date.parse(since);
  return !Number.isNaN(start) && now - start < NEW_TICKET_MS;
}

/** When the age label next changes (the next whole minute), so the clock wakes only when something shows it. */
export function nextAgeChange(since: string, now: number): number {
  const start = Date.parse(since);
  if (Number.isNaN(start)) return 60_000;
  const elapsed = Math.max(0, now - start);
  return 60_000 - (elapsed % 60_000);
}

// Arrivals ---------------------------------------------------------------------------------------------------------

/**
 * Which tickets are new since the last look. The first look (an empty `seen`, before any data) announces nothing:
 * the queue a tablet opens on isn't news. Tickets that come back (a «Desfer») were seen before, so they're silent.
 */
export function arrivals(
  seen: ReadonlySet<string>,
  keys: readonly string[],
  primed: boolean,
): { readonly fresh: readonly string[]; readonly seen: ReadonlySet<string> } {
  const next = new Set(seen);
  const fresh: string[] = [];
  for (const key of keys) {
    if (next.has(key)) continue;
    next.add(key);
    if (primed) fresh.push(key);
  }
  return { fresh, seen: next };
}
