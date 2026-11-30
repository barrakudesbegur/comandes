import type {
  Cents,
  LineId,
  MemberId,
  MenuEntryId,
  OrderId,
  PaymentState,
  StationId,
  VariantId,
} from '@comandes/domain';

import type { Order } from '@/api';

/**
 * The bar view's data, derived from the open orders the live socket keeps in the cache. Pure (no React, no React
 * Native), so the queue's rules are unit tested (test/bar-model.test.ts):
 * - the queue: one station ticket per order still preparing here, oldest first;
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
  /** The product, with its variant when it has several («Combinat Gin»). */
  readonly name: string;
  readonly options: readonly string[];
  readonly note: string | undefined;
  readonly illustration: LineIllustration;
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly alcohol: boolean;
}

export interface StationTicket {
  /** `orderId:stationId`. */
  readonly key: string;
  readonly orderId: OrderId;
  readonly stationId: StationId;
  readonly number: number | undefined;
  readonly handover: Handover;
  readonly customerName: string | undefined;
  readonly placedBy: MemberId | undefined;
  /** When it was placed: what the age timer counts from. */
  readonly placedAt: string;
  readonly lines: readonly TicketLine[];
  readonly paymentState: PaymentState;
  readonly owedCents: Cents;
  /** The order's other stations still preparing their part («També a Cuina»). */
  readonly otherStations: readonly StationId[];
}

export interface ShelfItem {
  readonly key: string;
  readonly orderId: OrderId;
  readonly number: number | undefined;
  readonly handover: Handover;
  readonly customerName: string | undefined;
  readonly readyAt: string;
  readonly paymentState: PaymentState;
  readonly owedCents: Cents;
  readonly takenBy: MemberId | undefined;
  /** Who is waiting at the bar for an on-the-spot order. */
  readonly placedBy: MemberId | undefined;
  /** Other stations the order still waits for; empty once the whole order is ready. */
  readonly waitingStations: readonly StationId[];
  /** A ready pickup: the station hands it over («Recollida»). */
  readonly collectable: boolean;
  readonly alcohol: boolean;
}

export interface CountRow {
  /** `menuEntryId/variantId`. */
  readonly key: string;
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

/** The lines a station prepares: menu entries of that station, not removed. Custom amounts have no station. */
export function stationLines(order: Pick<Order, 'lines'>, stationId: StationId): readonly MenuEntryLine[] {
  return order.lines.filter(
    (line): line is MenuEntryLine =>
      isMenuEntryLine(line) && line.removed === undefined && line.stationId === stationId,
  );
}

/** The stations with something left to prepare on this order. */
function liveStations(order: Pick<Order, 'lines'>): ReadonlySet<StationId> {
  const stations = new Set<StationId>();
  for (const line of order.lines) {
    if (isMenuEntryLine(line) && line.removed === undefined) stations.add(line.stationId);
  }
  return stations;
}

function lineName(line: MenuEntryLine): string {
  return line.variantName === undefined ? line.productName : `${line.productName} ${line.variantName}`;
}

function ticketLine(orderId: OrderId, line: MenuEntryLine): TicketLine {
  return {
    key: `${orderId}:${line.id}`,
    id: line.id,
    quantity: line.quantity,
    name: lineName(line),
    options: line.options.map((option) => option.name),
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
 * The station's queue: one ticket for each placed order whose ticket here is still preparing and has lines to
 * prepare, oldest first (screens.md › Queue).
 */
export function stationQueue(orders: readonly Order[], stationId: StationId): readonly StationTicket[] {
  const tickets: StationTicket[] = [];
  for (const order of orders) {
    if (order.status !== 'placed') continue;
    const ticket = order.tickets.find((candidate) => candidate.stationId === stationId);
    if (ticket?.status !== 'preparing') continue;
    const lines = stationLines(order, stationId);
    if (lines.length === 0) continue;
    const live = liveStations(order);
    tickets.push({
      key: ticketKey(order.id, stationId),
      orderId: order.id,
      stationId,
      number: order.number,
      handover: order.handover,
      customerName: order.customerName,
      placedBy: order.placedBy?.memberId,
      placedAt: placedAt(order),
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
      (ticket) => ticket.placedAt,
      (ticket) => ticket.number,
    ),
  );
}

/**
 * The ready shelf (screens.md › Sidebar): what this station finished and hasn't been handed over yet. Ready pickups
 * get «Recollida»; deliveries wait for a member («Esperant algú», «De camí · Marc»). An order whose part here is
 * ready but waits for another station shows which.
 */
export function readyShelf(orders: readonly Order[], stationId: StationId): readonly ShelfItem[] {
  const items: ShelfItem[] = [];
  for (const order of orders) {
    if (order.status !== 'ready' && order.status !== 'placed') continue;
    const ticket = order.tickets.find((candidate) => candidate.stationId === stationId);
    if (ticket?.status !== 'ready') continue;
    if (stationLines(order, stationId).length === 0) continue;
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
      readyAt: ticket.readyAt ?? order.readyAt ?? order.updatedAt,
      paymentState: order.paymentState,
      owedCents: order.money.balanceCents,
      takenBy: order.taken?.memberId,
      placedBy: order.placedBy?.memberId,
      waitingStations,
      collectable: order.status === 'ready' && order.handover.kind === 'pickup',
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
 * The all-day counts (screens.md › Sidebar): units of each entry still to prepare, «Cervesa ×14». Lines already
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
      const key = `${line.menuEntryId}/${line.variantId}`;
      const current = rows.get(key);
      rows.set(key, {
        key,
        name: line.name,
        quantity: (current?.quantity ?? 0) + line.quantity,
        menuEntryId: line.menuEntryId,
        variantId: line.variantId,
        illustration: current?.illustration ?? (line.options.length === 0 ? line.illustration : undefined),
      });
    }
  }
  return [...rows.values()].sort((a, b) =>
    b.quantity === a.quantity ? a.name.localeCompare(b.name, 'ca') : b.quantity - a.quantity,
  );
}

// Intents: changes this device made that the server hasn't confirmed --------------------------------------------

export type TicketIntent =
  | { readonly kind: 'ready'; readonly orderId: OrderId; readonly stationId: StationId }
  | { readonly kind: 'unready'; readonly orderId: OrderId; readonly stationId: StationId }
  | { readonly kind: 'handOver'; readonly orderId: OrderId };

function withoutReadyAt<T extends { readonly readyAt?: string }>(value: T): Omit<T, 'readyAt'> {
  const { readyAt: _readyAt, ...rest } = value;
  return rest;
}

/** Whether «Llest» at this station would finish the order: every other station with lines is ready already. */
export function completesOrder(order: Order, stationId: StationId): boolean {
  const live = liveStations(order);
  return order.tickets.every(
    (candidate) => candidate.stationId === stationId || !live.has(candidate.stationId) || candidate.status === 'ready',
  );
}

/**
 * «Llest» at one station: its ticket is ready, and the order too once every station with lines is. An on-the-spot
 * order is then handed over by itself: its member is waiting at the bar (domain.md › Handover per kind).
 */
export function withTicketReady(order: Order, stationId: StationId, now: string): Order {
  if (order.status !== 'placed') return order;
  const ticket = order.tickets.find((candidate) => candidate.stationId === stationId);
  if (ticket === undefined || ticket.status === 'ready') return order;
  const tickets = order.tickets.map((candidate) =>
    candidate.stationId === stationId ? { ...candidate, status: 'ready' as const, readyAt: now } : candidate,
  );
  const live = liveStations(order);
  const allReady = tickets.every((candidate) => !live.has(candidate.stationId) || candidate.status === 'ready');
  if (!allReady) return { ...order, tickets };
  return order.handover.kind === 'onTheSpot'
    ? { ...order, tickets, status: 'handedOver', readyAt: now, handedOverAt: now, closedAt: now }
    : { ...order, tickets, status: 'ready', readyAt: now };
}

/** «Desfer»: the ticket is preparing again, and a ready order goes back to placed. */
export function withTicketUnready(order: Order, stationId: StationId): Order {
  if (order.status !== 'placed' && order.status !== 'ready') return order;
  const ticket = order.tickets.find((candidate) => candidate.stationId === stationId);
  if (ticket?.status !== 'ready') return order;
  const tickets = order.tickets.map((candidate) =>
    candidate.stationId === stationId ? { ...withoutReadyAt(candidate), status: 'preparing' as const } : candidate,
  );
  return order.status === 'ready' ? { ...withoutReadyAt(order), tickets, status: 'placed' } : { ...order, tickets };
}

/** «Recollida»: a ready order is handed over, and leaves the open orders. */
export function withHandedOver(order: Order, now: string): Order {
  if (order.status !== 'ready') return order;
  return { ...order, status: 'handedOver', handedOverAt: now, closedAt: now };
}

export function applyIntent(order: Order, intent: TicketIntent, now: string): Order {
  if (order.id !== intent.orderId) return order;
  switch (intent.kind) {
    case 'ready':
      return withTicketReady(order, intent.stationId, now);
    case 'unready':
      return withTicketUnready(order, intent.stationId);
    case 'handOver':
      return withHandedOver(order, now);
  }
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
