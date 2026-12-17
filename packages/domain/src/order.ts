import {
  CLOSED_ORDER_STATUSES,
  OPEN_ORDER_STATUSES,
  type CancellationKind,
  type CancelledBy,
  type GiveAwayReason,
  type LineRemovalReason,
  type OrderChannel,
  type OrderStatus,
  type PaymentChoice,
  type TicketStatus,
} from './enums.ts';
import type {
  ApiClientId,
  CollaboratorId,
  CustomerId,
  DeviceId,
  EventId,
  LineId,
  MemberId,
  OrderId,
  StationId,
  TableId,
} from './ids.ts';
import type { HandoverPayment } from './pay-first.ts';
import type { CustomAmountLineSnapshot, MenuEntryLineSnapshot } from './pricing.ts';
import type { StockRequest } from './stock.ts';

/** ISO 8601 in UTC, e.g. `2026-12-27T21:30:00.000Z`. */
export type Timestamp = string;

/** Where a delivery goes. A table keeps its label as it was when the order was placed. */
export type DeliveryDestination =
  | { readonly kind: 'table'; readonly tableId: TableId; readonly tableLabel: string }
  | { readonly kind: 'place'; readonly place: string };

/** A pickup a member brought instead (ADR 0014): who switched it to a delivery, and when. */
export interface FromPickup {
  readonly memberId: MemberId;
  readonly at: Timestamp;
}

/**
 * How the customer gets the order. A pickup may say where the customer will be (ADR 0014), so it can be brought to
 * them when they don't come, or straight away; a pickup brought is a delivery with `fromPickup`.
 */
export type Handover =
  | { readonly kind: 'pickup'; readonly destination?: DeliveryDestination }
  | { readonly kind: 'delivery'; readonly destination: DeliveryDestination; readonly fromPickup?: FromPickup }
  | { readonly kind: 'onTheSpot' };

export interface GiveAway {
  readonly reason: GiveAwayReason;
  readonly note?: string;
  /** With `collaborator`: who it went to, and their name as it was then. */
  readonly collaboratorId?: CollaboratorId;
  readonly collaboratorName?: string;
  /** With `member`: whose own drink it was, when the member said. */
  readonly recipientMemberId?: MemberId;
  /** Who gave it away. */
  readonly memberId: MemberId;
  readonly at: Timestamp;
}

/** A removed line counts for nothing and gives its stock back. */
export interface LineRemoval {
  readonly reason: LineRemovalReason;
  readonly note?: string;
  readonly memberId: MemberId;
  readonly at: Timestamp;
}

/**
 * A line handed over to the customer (ADR 0010): who did it, on which device, and when. A member hands over exactly
 * what they carry, so an order can be handed over in parts. Who is left out only when nobody is known (an older
 * record, or a payment's automatic handover with nobody bringing it).
 */
export interface LineHandover {
  readonly memberId?: MemberId;
  readonly deviceId?: DeviceId;
  readonly at: Timestamp;
}

interface LineMarks {
  readonly id: LineId;
  readonly giveAway?: GiveAway;
  readonly removed?: LineRemoval;
  /** When its station marked it ready (at placing, for a station that prepares nothing). */
  readonly readyAt?: Timestamp;
  /** When it was handed over, and by whom. Absent on lines of orders handed over whole before ADR 0010. */
  readonly handedOver?: LineHandover;
  /**
   * «De camí» (ADR 0012): the member carrying it, and since when. Only on a ready line; a line handed over keeps it,
   * as who brought it.
   */
  readonly taken?: Taken;
}

export type MenuEntryOrderLine = MenuEntryLineSnapshot & LineMarks;
export type CustomAmountOrderLine = CustomAmountLineSnapshot & LineMarks;
export type OrderLine = MenuEntryOrderLine | CustomAmountOrderLine;

/**
 * The order's lines for one station that aren't handed over yet. It's ready when all of them are. Worked out from the
 * lines (`stationTickets`); orders keep a copy for readers from before lines carried their own marks (ADR 0010).
 */
export interface StationTicket {
  readonly stationId: StationId;
  readonly status: TicketStatus;
  readonly readyAt?: Timestamp;
}

/** A station ticket with the lines it holds, as the API shows it. */
export interface StationTicketView extends StationTicket {
  readonly lineIds: readonly LineId[];
}

export interface Cancellation {
  readonly kind: CancellationKind;
  readonly by: CancelledBy;
  /** Shown to the customer. Required for a rejection. */
  readonly reason?: string;
  readonly memberId?: MemberId;
}

/** «M'ho emporto»: a member is bringing it, since `at`. */
export interface Taken {
  readonly memberId: MemberId;
  readonly at: Timestamp;
}

/**
 * «Cobrar abans» (ADR 0018): an unpaid order nobody prepares until it's paid, or until a member lets it through. The
 * order stays placed, with its number and its stock; its lines are in no station's queue and in no count.
 */
export interface Hold {
  readonly at: Timestamp;
  /** The member who put it on hold. Absent when the event's rule did, as it was placed (`startsOnHold`). */
  readonly memberId?: MemberId;
  /** «Hi vaig»: the member going to collect, and since when, so two don't walk to the same table. It lapses. */
  readonly collector?: Taken;
  /** When the floor was told again because nobody had gone. */
  readonly remindedAt?: Timestamp;
}

/** How long «Hi vaig» counts: after it, the order is anyone's to collect again. */
export const COLLECTOR_LAPSE_MS = 5 * 60 * 1000;

/**
 * A hold let go this soon after it began was a slip, undone: the order keeps its place in its stations' queues, as if
 * it had never left them. Later, it's new to them from when it's let through.
 */
export const HOLD_UNDO_MS = 60 * 1000;

/** How long an order waits on hold with nobody going before the floor is told again, once. */
export const HOLD_REMINDER_MS = 4 * 60 * 1000;

/** Who is on their way to collect it at `now`, if anyone still is. */
export function collectorOf(order: Pick<Order, 'status' | 'hold'>, now: Timestamp): Taken | undefined {
  const collector = isOnHold(order) ? order.hold?.collector : undefined;
  if (collector === undefined) return undefined;
  return Date.parse(now) - Date.parse(collector.at) < COLLECTOR_LAPSE_MS ? collector : undefined;
}

/**
 * When the floor is told again about an order on hold: 4 minutes after it was held, or after who was going should have
 * been there. Only once, and never for a pickup with no location: its customer comes to the bar.
 */
export function holdReminderAt(order: Pick<Order, 'status' | 'hold' | 'handover'>): Timestamp | undefined {
  const { hold, handover } = order;
  if (!isOnHold(order) || hold === undefined || hold.remindedAt !== undefined) return undefined;
  if (handover.kind === 'onTheSpot' || handover.destination === undefined) return undefined;
  const at =
    hold.collector === undefined
      ? Date.parse(hold.at) + HOLD_REMINDER_MS
      : Date.parse(hold.collector.at) + COLLECTOR_LAPSE_MS;
  return new Date(at).toISOString();
}

/** One customer's request for products at an event. Payments and refunds are separate records. */
export interface Order {
  readonly id: OrderId;
  readonly eventId: EventId;
  /** The number to call out. Absent while awaiting payment, and for on-the-spot orders. */
  readonly number?: number;
  readonly status: OrderStatus;
  readonly channel: OrderChannel;
  readonly apiClientId?: ApiClientId;
  readonly customerId?: CustomerId;
  readonly customerName?: string;
  readonly placedBy?: { readonly memberId: MemberId; readonly deviceId: DeviceId };
  readonly handover: Handover;
  /** Customer orders only. */
  readonly paymentChoice?: PaymentChoice;
  /** How the customer says they'll pay at handover, when they said. */
  readonly handoverPayment?: HandoverPayment;
  /** While it waits for its money before it's prepared (ADR 0018). Only on a placed order with something to prepare. */
  readonly hold?: Hold;
  /** When its last hold ended: its stations got it then, so they queue it by this and not by `placedAt`. */
  readonly releasedAt?: Timestamp;
  readonly lines: readonly OrderLine[];
  readonly tickets: readonly StationTicket[];
  /**
   * A copy of the latest line `taken` among the lines still to hand over (ADR 0012), for readers from before lines
   * carried it. Absent when nobody carries anything of it.
   */
  readonly taken?: Taken;
  readonly cancellation?: Cancellation;
  readonly createdAt: Timestamp;
  readonly placedAt?: Timestamp;
  /** When everything still to hand over became ready. */
  readonly readyAt?: Timestamp;
  /** When its last part was handed over. */
  readonly handedOverAt?: Timestamp;
  readonly closedAt?: Timestamp;
  /** When an order awaiting payment expires. */
  readonly expiresAt?: Timestamp;
  /** Set when the event's closing closed it. */
  readonly autoClosed: boolean;
  /** Goes up by one on every change, for `If-Match`. */
  readonly version: number;
}

/** An order paid now expires if nothing is paid within this time, and gives its stock back. */
export const PAY_NOW_EXPIRY_MS = 15 * 60 * 1000;

const OPEN = new Set<OrderStatus>(OPEN_ORDER_STATUSES);
const CLOSED = new Set<OrderStatus>(CLOSED_ORDER_STATUSES);

export function isOpenOrder(status: OrderStatus): boolean {
  return OPEN.has(status);
}

export function isClosedOrder(status: OrderStatus): boolean {
  return CLOSED.has(status);
}

/** Whether the order waits for its money before anyone prepares it (ADR 0018). */
export function isOnHold(order: Pick<Order, 'status' | 'hold'>): boolean {
  return order.status === 'placed' && order.hold !== undefined;
}

/** Since when its stations have had it to prepare: when it was let through, else when it was placed. */
export function queuedSince(order: Pick<Order, 'releasedAt' | 'placedAt' | 'createdAt'>): Timestamp {
  return order.releasedAt ?? order.placedAt ?? order.createdAt;
}

/** Lines that still count: not removed. Give-aways count as lines (they're prepared and handed over) but cost nothing. */
export function activeLines(order: Pick<Order, 'lines'>): readonly OrderLine[] {
  return order.lines.filter((line) => line.removed === undefined);
}

export function hasAlcohol(order: Pick<Order, 'lines'>): boolean {
  return activeLines(order).some((line) => line.alcohol);
}

/** The station that prepares a line. Custom amounts have none. */
export function lineStation(line: OrderLine): StationId | undefined {
  return line.kind === 'menuEntry' ? line.stationId : undefined;
}

/** Ready to hand over: its station marked it, nobody prepares it (a custom amount), or it's handed over already. */
export function isLineReady(line: OrderLine): boolean {
  return line.kind === 'customAmount' || line.readyAt !== undefined || line.handedOver !== undefined;
}

/**
 * Handed over: on its own (ADR 0010), or with the whole order (orders handed over before lines carried the mark, and
 * those the event's closing closed).
 */
export function isLineHandedOver(order: Pick<Order, 'status'>, line: OrderLine): boolean {
  return line.handedOver !== undefined || order.status === 'handedOver';
}

/** What's still to hand over: the active lines not handed over yet. The order stays open while there are some. */
export function linesToHandOver(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return activeLines(order).filter((line) => !isLineHandedOver(order, line));
}

/** «Per portar»: what's ready and not handed over yet, to bring or to collect. */
export function linesToBring(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return linesToHandOver(order).filter(isLineReady);
}

/** What's still to prepare, at one station or at all of them: the station's queue. */
export function linesToPrepare(
  order: Pick<Order, 'status' | 'lines'>,
  stationId?: StationId,
): readonly MenuEntryOrderLine[] {
  return linesToHandOver(order).filter(
    (line): line is MenuEntryOrderLine =>
      line.kind === 'menuEntry' && !isLineReady(line) && (stationId === undefined || line.stationId === stationId),
  );
}

/** «Per agafar» (ADR 0012): what's ready to bring that nobody carries yet. A take marks these. */
export function linesToTake(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return linesToBring(order).filter((line) => line.taken === undefined);
}

/** What one member carries (ADR 0012): the lines to bring that they took. What they hand over by default. */
export function linesTakenBy(order: Pick<Order, 'status' | 'lines'>, memberId: MemberId): readonly OrderLine[] {
  return linesToBring(order).filter((line) => line.taken?.memberId === memberId);
}

/**
 * How long a pickup waits ready at the bar before members are told to bring it (ADR 0014): 5 minutes. The customer
 * got a push and their number is on the ready board the moment it's ready, and the hall is small enough to cross in
 * under a minute, so a few minutes leaves room to finish a card's line or a song before walking over. Beyond that a
 * bikini is going cold and a beer warm, and the player most likely missed it: better to bring it. Members may bring
 * one sooner, straight away if they like; this only decides when the apps start asking.
 */
export const PICKUP_WAIT_BEFORE_BRINGING_MS = 5 * 60 * 1000;

/**
 * Since when an open pickup has had something waiting to be collected: the earliest of its lines ready and not handed
 * over (the first thing that started going cold). Undefined for other handovers, or with nothing to collect.
 */
export function pickupWaitingSince(order: Pick<Order, 'status' | 'lines' | 'handover'>): Timestamp | undefined {
  if (order.handover.kind !== 'pickup' || (order.status !== 'placed' && order.status !== 'ready')) return undefined;
  let first: Timestamp | undefined;
  for (const line of linesToBring(order)) {
    const at = line.readyAt ?? line.handedOver?.at;
    if (at !== undefined && (first === undefined || at < first)) first = at;
  }
  return first;
}

/**
 * «Ningú l'ha vinguda a buscar» (ADR 0014): the open pickups with something that has waited to be collected for
 * `PICKUP_WAIT_BEFORE_BRINGING_MS` or more at `now`, longest waiting first. With or without a location: the apps
 * offer to bring those that have one, and ask «On és?» for the rest.
 */
export function waitingPickups<O extends Pick<Order, 'status' | 'lines' | 'handover'>>(
  orders: Iterable<O>,
  now: Timestamp,
): readonly O[] {
  const cutoff = Date.parse(now) - PICKUP_WAIT_BEFORE_BRINGING_MS;
  const waiting: { readonly order: O; readonly since: Timestamp }[] = [];
  for (const order of orders) {
    const since = pickupWaitingSince(order);
    if (since !== undefined && Date.parse(since) <= cutoff) waiting.push({ order, since });
  }
  return waiting.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0)).map(({ order }) => order);
}

/** How long something must have waited ready before a pickup brought reads «No t'hem vist»: their push had time to land. */
const MISSED_AFTER_MS = 60 * 1000;

/**
 * Whether a pickup was brought after something of it had waited ready to be collected (ADR 0014): «No t'hem vist».
 * At least a minute, so a pickup brought straight away isn't blamed on the customer, even with a line that was ready
 * the moment it was placed (a bingo card). A part they did collect doesn't count. False for any order that wasn't a
 * pickup.
 */
export function broughtAfterWaiting(order: {
  readonly handover: Handover;
  readonly lines: readonly {
    readonly removed?: unknown;
    readonly readyAt?: Timestamp | undefined;
    readonly handedOver?: { readonly at: Timestamp } | undefined;
  }[];
}): boolean {
  if (order.handover.kind !== 'delivery' || order.handover.fromPickup === undefined) return false;
  const switchedAt = Date.parse(order.handover.fromPickup.at);
  return order.lines.some(
    (line) =>
      line.removed === undefined &&
      line.readyAt !== undefined &&
      (line.handedOver === undefined || Date.parse(line.handedOver.at) >= switchedAt) &&
      switchedAt - Date.parse(line.readyAt) >= MISSED_AFTER_MS,
  );
}

/** Where one line stands, for the apps (ADR 0012). Only what actually left the bar reads «De camí» (`taken`). */
export type LineStage = 'preparing' | 'ready' | 'taken' | 'handedOver';

/**
 * Where one line stands: handed over (on its own, or with the whole order), on its way (a member carries it), ready
 * (waiting at the bar), or still being prepared. Undefined for a removed line, which no longer counts.
 */
export function lineStage(order: Pick<Order, 'status'>, line: OrderLine): LineStage | undefined {
  if (line.removed !== undefined) return undefined;
  if (isLineHandedOver(order, line)) return 'handedOver';
  if (!isLineReady(line)) return 'preparing';
  return line.taken === undefined ? 'ready' : 'taken';
}

/**
 * The order's copy of its lines' `taken` (ADR 0012): the latest among the lines still to hand over. Undefined when
 * nobody carries anything of it.
 */
export function latestTaken(order: Pick<Order, 'status' | 'lines'>): Taken | undefined {
  let last: Taken | undefined;
  for (const line of linesToHandOver(order)) {
    if (line.taken !== undefined && (last === undefined || line.taken.at >= last.at)) last = line.taken;
  }
  return last;
}

/**
 * Lines of orders stored before lines carried `taken` (ADR 0012): the order's taken mark goes on the lines that were
 * to bring then. Run it after their readiness is settled (`withTicketReadiness`). The same lines back when there's
 * nothing to do: no order-level mark, or a line already carries its own (the order is in the new shape).
 */
export function withTakenLines<L extends OrderLine>(
  order: Pick<Order, 'status' | 'taken'> & { readonly lines: readonly L[] },
): readonly L[] {
  const { taken } = order;
  if (taken === undefined || order.lines.some((line) => line.taken !== undefined)) return order.lines;
  return order.lines.map((line) =>
    line.removed === undefined && !isLineHandedOver(order, line) && isLineReady(line) ? { ...line, taken } : line,
  );
}

/** The marks a line gathers after it's placed: what a change to it can move. */
const LINE_MARKS = ['readyAt', 'handedOver', 'taken', 'removed', 'giveAway'] as const;

/** A mark as text, whatever the order of its fields. Marks are flat: a timestamp, or an object of plain values. */
function markKey(mark: OrderLine[(typeof LINE_MARKS)[number]]): string {
  if (mark === undefined) return '';
  if (typeof mark === 'string') return mark;
  return JSON.stringify(Object.entries(mark).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The lines a change touched (the `lineIds` of webhooks' and members' `change`): those whose marks differ between
 * the order before and after (ready, handed over, taken, removed, given away). Every line, for a new order.
 */
export function changedLineIds(
  before: Pick<Order, 'lines'> | undefined,
  after: Pick<Order, 'lines'>,
): readonly LineId[] {
  if (before === undefined) return after.lines.map((line) => line.id);
  const was = new Map(before.lines.map((line) => [line.id, line]));
  return after.lines
    .filter((line) => {
      const old = was.get(line.id);
      return old === undefined || LINE_MARKS.some((mark) => markKey(old[mark]) !== markKey(line[mark]));
    })
    .map((line) => line.id);
}

/** The latest of some timestamps, or undefined when there are none. ISO 8601 in UTC sorts as text. */
export function latest(timestamps: readonly (Timestamp | undefined)[]): Timestamp | undefined {
  let last: Timestamp | undefined;
  for (const at of timestamps) {
    if (at !== undefined && (last === undefined || at > last)) last = at;
  }
  return last;
}

/** The stations that have something to prepare, in the order their first line appears. */
export function ticketStations(order: Pick<Order, 'lines'>): readonly StationId[] {
  const stations: StationId[] = [];
  for (const line of activeLines(order)) {
    if (line.kind === 'menuEntry' && !stations.includes(line.stationId)) stations.push(line.stationId);
  }
  return stations;
}

/**
 * The station tickets (ADR 0010): one per station with lines still to hand over, holding those lines, ready when all
 * of them are, in the order their first line appears. A part already handed over leaves its ticket; a ticket whose
 * lines are all handed over or removed is gone.
 */
export function stationTickets(order: Pick<Order, 'status' | 'lines'>): readonly StationTicketView[] {
  const byStation = new Map<StationId, MenuEntryOrderLine[]>();
  for (const line of linesToHandOver(order)) {
    if (line.kind !== 'menuEntry') continue;
    const lines = byStation.get(line.stationId);
    if (lines === undefined) byStation.set(line.stationId, [line]);
    else lines.push(line);
  }
  return [...byStation.entries()].map(([stationId, lines]) => {
    const lineIds = lines.map((line) => line.id);
    if (!lines.every(isLineReady)) return { stationId, status: 'preparing', lineIds };
    const readyAt = latest(lines.map((line) => line.readyAt ?? line.handedOver?.at));
    return { stationId, status: 'ready', ...(readyAt === undefined ? {} : { readyAt }), lineIds };
  });
}

/** The tickets an order keeps with it: `stationTickets` without their lines. */
export function storedTickets(order: Pick<Order, 'status' | 'lines'>): readonly StationTicket[] {
  return stationTickets(order).map(({ lineIds: _lineIds, ...ticket }) => ticket);
}

/** The order is ready when everything still to hand over is. An order with nothing to prepare is ready at once. */
export function allTicketsReady(order: Pick<Order, 'status' | 'lines'>): boolean {
  return linesToHandOver(order).every(isLineReady);
}

/** The lines of one station's ticket, for the bar view: its lines still to hand over, ready or not. */
export function ticketLines(
  order: Pick<Order, 'status' | 'lines'>,
  stationId: StationId,
): readonly MenuEntryOrderLine[] {
  return linesToHandOver(order).filter(
    (line): line is MenuEntryOrderLine => line.kind === 'menuEntry' && line.stationId === stationId,
  );
}

/**
 * Where an open order (placed or ready) stands, from its lines (ADR 0010): handed over once nothing is left to hand
 * over, ready once everything left is ready, placed otherwise.
 */
export function progressStatus(
  order: Pick<Order, 'status' | 'lines'>,
): Extract<OrderStatus, 'placed' | 'ready' | 'handedOver'> {
  const left = linesToHandOver(order);
  if (left.length === 0) return 'handedOver';
  return left.every(isLineReady) ? 'ready' : 'placed';
}

/**
 * Lines of orders stored before lines carried their own marks (ADR 0010) take their readiness from their station's
 * ticket. Harmless on newer orders, whose tickets always agree with their lines.
 */
export function withTicketReadiness<L extends OrderLine>(
  lines: readonly L[],
  tickets: readonly StationTicket[],
  fallbackAt: Timestamp,
): readonly L[] {
  return lines.map((line) => {
    const stationId = lineStation(line);
    if (stationId === undefined || line.readyAt !== undefined || line.handedOver !== undefined) return line;
    const ticket = tickets.find((candidate) => candidate.stationId === stationId);
    return ticket?.status === 'ready' ? { ...line, readyAt: ticket.readyAt ?? fallbackAt } : line;
  });
}

/**
 * An order's lines as the rules want them, whenever it was stored: readiness from the station tickets for orders from
 * before lines carried their own marks (ADR 0010), then the order's taken mark on the lines that were to bring, for
 * orders from before lines carried `taken` (ADR 0012). The same lines back when nothing changes.
 */
export function upgradeLines<L extends OrderLine>(
  order: Pick<Order, 'status' | 'taken' | 'tickets' | 'readyAt' | 'placedAt' | 'createdAt'> & {
    readonly lines: readonly L[];
  },
): readonly L[] {
  const marked = order.lines.some((line) => line.readyAt !== undefined || line.handedOver !== undefined);
  const keepReadiness = marked || !order.tickets.some((ticket) => ticket.status === 'ready');
  const lines = keepReadiness
    ? order.lines
    : withTicketReadiness(order.lines, order.tickets, order.readyAt ?? order.placedAt ?? order.createdAt);
  return withTakenLines({ status: order.status, ...(order.taken === undefined ? {} : { taken: order.taken }), lines });
}

/**
 * Units of each entry still to prepare at a station, for the bar view's all-day counts («Cervesa ×14»). Orders on hold
 * aren't to prepare yet, so they don't count.
 */
export function allDayCounts(
  orders: Iterable<Pick<Order, 'status' | 'lines' | 'hold'>>,
  stationId: StationId,
): ReadonlyMap<string, { readonly name: string; readonly quantity: number }> {
  const counts = new Map<string, { name: string; quantity: number }>();
  for (const order of orders) {
    if (order.status !== 'placed' || isOnHold(order)) continue;
    for (const line of linesToPrepare(order, stationId)) {
      const name = line.variantName === undefined ? line.productName : `${line.productName} · ${line.variantName}`;
      const key = `${line.menuEntryId}/${line.variantId}`;
      const current = counts.get(key) ?? { name, quantity: 0 };
      current.quantity += line.quantity;
      counts.set(key, current);
    }
  }
  return counts;
}

/** The stock an order's active lines hold, per line: the entry's units and the stock items taken. Custom amounts hold none. */
export function heldStock(lines: readonly OrderLine[]): readonly StockRequest[] {
  return lines
    .filter((line): line is MenuEntryOrderLine => line.kind === 'menuEntry' && line.removed === undefined)
    .map(lineStock);
}

/** What one menu-entry line holds: its units of the entry, and the stock items it took. */
export function lineStock(line: MenuEntryOrderLine): StockRequest {
  return {
    menuEntryId: line.menuEntryId,
    quantity: line.quantity,
    ...(line.stockItems === undefined || line.stockItems.length === 0 ? {} : { stockItems: line.stockItems }),
  };
}
