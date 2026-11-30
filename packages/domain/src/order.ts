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

interface LineMarks {
  readonly id: LineId;
  readonly giveAway?: GiveAway;
  readonly removed?: LineRemoval;
}

export type MenuEntryOrderLine = MenuEntryLineSnapshot & LineMarks;
export type CustomAmountOrderLine = CustomAmountLineSnapshot & LineMarks;
export type OrderLine = MenuEntryOrderLine | CustomAmountOrderLine;

/** The order's lines for one station. It's ready when that station marks it ready. */
export interface StationTicket {
  readonly stationId: StationId;
  readonly status: TicketStatus;
  readonly readyAt?: Timestamp;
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
  readonly readyAt?: Timestamp;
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

/** The stations that have something to prepare, in the order their first line appears. */
export function ticketStations(order: Pick<Order, 'lines'>): readonly StationId[] {
  const stations: StationId[] = [];
  for (const line of activeLines(order)) {
    if (line.kind === 'menuEntry' && !stations.includes(line.stationId)) stations.push(line.stationId);
  }
  return stations;
}

/** One preparing ticket per station with lines, for a new order. */
export function initialTickets(order: Pick<Order, 'lines'>): readonly StationTicket[] {
  return ticketStations(order).map((stationId) => ({ stationId, status: 'preparing' }));
}

/**
 * The tickets that still matter: a ticket whose lines were all removed has nothing to prepare, so it no longer holds
 * the order back.
 */
export function liveTickets(order: Pick<Order, 'lines' | 'tickets'>): readonly StationTicket[] {
  const stations = new Set(ticketStations(order));
  return order.tickets.filter((ticket) => stations.has(ticket.stationId));
}

/** The order is ready when all its tickets are. An order with nothing to prepare is ready at once. */
export function allTicketsReady(order: Pick<Order, 'lines' | 'tickets'>): boolean {
  return liveTickets(order).every((ticket) => ticket.status === 'ready');
}

/** The lines of one station's ticket, for the bar view. */
export function ticketLines(order: Pick<Order, 'lines'>, stationId: StationId): readonly MenuEntryOrderLine[] {
  return activeLines(order).filter(
    (line): line is MenuEntryOrderLine => line.kind === 'menuEntry' && line.stationId === stationId,
  );
}

/** Units of each entry still to prepare at a station, for the bar view's all-day counts («Cervesa ×14»). */
export function allDayCounts(
  orders: Iterable<Pick<Order, 'status' | 'lines' | 'tickets'>>,
  stationId: StationId,
): ReadonlyMap<string, { readonly name: string; readonly quantity: number }> {
  const counts = new Map<string, { name: string; quantity: number }>();
  for (const order of orders) {
    if (order.status !== 'placed') continue;
    const ticket = order.tickets.find((candidate) => candidate.stationId === stationId);
    if (ticket?.status !== 'preparing') continue;
    for (const line of ticketLines(order, stationId)) {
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
