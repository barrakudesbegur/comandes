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
import type { CustomAmountLineSnapshot, MenuEntryLineSnapshot } from './pricing.ts';
import type { StockRequest } from './stock.ts';

/** ISO 8601 in UTC, e.g. `2026-12-27T21:30:00.000Z`. */
export type Timestamp = string;

/** Where a delivery goes. A table keeps its label as it was when the order was placed. */
export type DeliveryDestination =
  | { readonly kind: 'table'; readonly tableId: TableId; readonly tableLabel: string }
  | { readonly kind: 'place'; readonly place: string };

/** How the customer gets the order. */
export type Handover =
  | { readonly kind: 'pickup' }
  | { readonly kind: 'delivery'; readonly destination: DeliveryDestination }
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

export interface Taken {
  readonly memberId: MemberId;
  readonly at: Timestamp;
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
  readonly lines: readonly OrderLine[];
  readonly tickets: readonly StationTicket[];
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

/** Units of each entry still to prepare at a station, for the bar view's all-day counts («Cervesa ×14»). */
export function allDayCounts(
  orders: Iterable<Pick<Order, 'status' | 'lines'>>,
  stationId: StationId,
): ReadonlyMap<string, { readonly name: string; readonly quantity: number }> {
  const counts = new Map<string, { name: string; quantity: number }>();
  for (const order of orders) {
    if (order.status !== 'placed') continue;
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
