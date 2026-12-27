import { giveAwayIssue } from './collaborators.ts';
import type {
  GiveAwayReason,
  LineRemovalReason,
  OrderStatus,
  PaymentChoice,
  PaymentState,
  RefundReason,
} from './enums.ts';
import type { EventLogEntryType } from './event-log.ts';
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
} from './ids.ts';
import { type Cents, cents, maxCents, ZERO_CENTS } from './money.ts';
import {
  activeLines,
  collectorOf,
  type DeliveryDestination,
  type GiveAway,
  type Handover,
  heldStock,
  HOLD_UNDO_MS,
  holdReminderAt,
  isLineReady,
  latest,
  latestTaken,
  type Hold,
  isOnHold,
  type LineHandover,
  lineStation,
  lineStock,
  linesToBring,
  linesToHandOver,
  linesToPrepare,
  type Order,
  type OrderLine,
  PAY_NOW_EXPIRY_MS,
  progressStatus,
  storedTickets,
  type Taken,
  type Timestamp,
  upgradeLines,
} from './order.ts';
import type { HandoverPayment } from './pay-first.ts';
import { chargeableLines, orderMoney, type PaymentRecord, type RefundRecord } from './payment.ts';
import type { Action } from './permissions.ts';
import type { LineSnapshot } from './pricing.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';
import type { StockRequest } from './stock.ts';

/**
 * The order state machine (domain.md › Order states):
 *
 *   [new] → awaitingPayment   a customer order paid now
 *   [new] → placed            a customer order paid at handover, a member order, or an on-the-spot order that
 *                             other stations still prepare
 *   [new] → handedOver        on the spot, with nothing left to prepare
 *   awaitingPayment → placed  its payment succeeded; it gets its number
 *   awaitingPayment → expired nothing paid within 15 minutes
 *   placed → ready            everything still to hand over is ready; an on-the-spot order then goes on to handedOver
 *   ready → placed            a station undoes "ready"
 *   placed/ready → handedOver its last part is handed over (collected, delivered, or charged at the table)
 *   awaitingPayment → placed  the customer pays at handover instead (`payAtHandover`); it gets its number
 *   placed → placed           on hold until it's paid, or let through (`hold`, `release`, ADR 0018), status unchanged
 *   placed/ready → placed/ready a pickup a member brings becomes a delivery (`bring`, ADR 0014), status unchanged
 *   placed → cancelled        the customer (before ready), a member (unpaid), or a bar rejection
 *   ready → cancelled         a manager only
 *   placed/ready → cancelled  every line was removed (`allLinesRemoved`), whatever the handover
 *
 * Progress is kept per line (ADR 0010): a station marks its lines ready, and a member hands over the lines they carry,
 * so an order can be handed over in parts. It stays placed or ready, holding its number, until every line is handed
 * over; its status follows from its lines (`progressStatus`).
 *
 * Commands return the new order and the effects the caller must carry out (number, stock, refunds, log entries),
 * so the API's Durable Object applies them in the same step.
 */

export type OrderCommand =
  | { readonly kind: 'settlePayment' }
  | { readonly kind: 'expire' }
  /**
   * «Pagar quan me la portin», on an order that was to be paid now: it's placed, unpaid, as if the customer had chosen
   * that from the start. `onHold` is the event's rule for it (`startsOnHold`). Asking again changes nothing, and
   * neither does asking once it was paid meanwhile.
   */
  | { readonly kind: 'payAtHandover'; readonly onHold: boolean; readonly handoverPayment?: HandoverPayment }
  /** How the customer says they'll pay at handover; left out, they take it back. */
  | { readonly kind: 'setHandoverPayment'; readonly handoverPayment?: HandoverPayment }
  /** «Cobrar abans» (ADR 0018): an unpaid order leaves the stations' queues until it's paid or let through. */
  | { readonly kind: 'hold' }
  /** «Hi vaig» (ADR 0018): a member goes to collect an order on hold. Another one saying it takes over. */
  | { readonly kind: 'goCollect'; readonly memberId: MemberId }
  /** Nobody has gone in a while: the floor is told again (`holdReminderAt`). */
  | { readonly kind: 'remindHold' }
  /**
   * «Preparar igualment», or its money arrived (`paid`): the stations get it. A member letting it go straight after
   * holding it undoes a slip; a payment never does.
   */
  | { readonly kind: 'release'; readonly paid?: boolean }
  /** «Llest»: the station's lines still to prepare, or only `lineIds` of them (part of its ticket). */
  | { readonly kind: 'markTicketReady'; readonly stationId: StationId; readonly lineIds?: readonly LineId[] }
  /** «Desfer»: the station's ready lines not handed over yet, or only `lineIds` of them. */
  | { readonly kind: 'undoTicketReady'; readonly stationId: StationId; readonly lineIds?: readonly LineId[] }
  | { readonly kind: 'take'; readonly memberId: MemberId }
  /**
   * «Portar-la» (ADR 0014): a pickup becomes a delivery, to its own location or to `destination` (which replaces it).
   * With `take`, the member also takes what's ready, as `take` does.
   */
  | {
      readonly kind: 'bring';
      readonly memberId: MemberId;
      readonly destination?: DeliveryDestination;
      readonly take?: boolean;
    }
  /**
   * «Canviar destí»: the customer sits down, moves to another table, or will collect it after all. To a delivery or a
   * pickup; not for an order on the spot, whose member is waiting for it. The same one again changes nothing.
   */
  | { readonly kind: 'changeHandover'; readonly handover: Exclude<Handover, { readonly kind: 'onTheSpot' }> }
  /** Hands over `lineIds` (what the member carries), or, left out, everything ready that isn't handed over yet. */
  | { readonly kind: 'handOver'; readonly lineIds?: readonly LineId[] }
  | { readonly kind: 'cancel'; readonly reason?: string }
  | { readonly kind: 'reject'; readonly reason: string }
  | { readonly kind: 'autoClose' }
  | { readonly kind: 'removeLine'; readonly lineId: LineId; readonly reason: LineRemovalReason; readonly note?: string }
  | {
      readonly kind: 'giveAwayLine';
      readonly lineId: LineId;
      readonly reason: GiveAwayReason;
      readonly note?: string;
      /** With `collaborator`: who, and their name now (kept on the line). */
      readonly collaboratorId?: CollaboratorId;
      readonly collaboratorName?: string;
      /** With `member`: whose own drink. */
      readonly recipientMemberId?: MemberId;
    };

export type OrderCommandKind = OrderCommand['kind'];

export const ORDER_COMMAND_KINDS = [
  'settlePayment',
  'expire',
  'payAtHandover',
  'setHandoverPayment',
  'hold',
  'goCollect',
  'remindHold',
  'release',
  'markTicketReady',
  'undoTicketReady',
  'take',
  'bring',
  'changeHandover',
  'handOver',
  'cancel',
  'reject',
  'autoClose',
  'removeLine',
  'giveAwayLine',
] as const satisfies readonly OrderCommandKind[];

/** Who is asking. For a member, `managerAuthority` is whether the request carries a manager's authority (domain › permissions). */
export type OrderActor =
  | { readonly kind: 'customer'; readonly customerId: CustomerId }
  | {
      readonly kind: 'member';
      readonly memberId: MemberId;
      readonly managerAuthority: boolean;
      /** The device they're on, recorded on the lines they hand over. */
      readonly deviceId?: DeviceId;
    }
  | { readonly kind: 'system' };

/** The authority a command needs. `manager` includes admins and members holding a manager's PIN approval. */
export type Authority = 'customer' | 'member' | 'manager' | 'system';

export type OrderEffect =
  /** Give the order the next order number (see `allocateOrderNumber`). */
  | { readonly kind: 'assignNumber' }
  | { readonly kind: 'restoreStock'; readonly items: readonly StockRequest[] }
  /** Return money by the original methods (see `planRefund`). */
  | {
      readonly kind: 'refund';
      readonly amountCents: Cents;
      readonly reason: RefundReason;
      readonly lineIds: readonly LineId[];
    }
  /** Cancel PaymentIntents still waiting (the customer's phone, a Tap to Pay in progress). */
  | { readonly kind: 'cancelPendingPayments' }
  | { readonly kind: 'log'; readonly type: EventLogEntryType };

export interface OrderTransition {
  readonly order: Order;
  readonly effects: readonly OrderEffect[];
}

export interface CommandContext {
  readonly now: Timestamp;
  readonly payments: readonly PaymentRecord[];
  readonly refunds: readonly RefundRecord[];
  /** Who is doing it, recorded on removals, give-aways, rejections and cancellations. */
  readonly actor: OrderActor;
}

// Creating --------------------------------------------------------------------------------------------------

export type NewOrderLine = LineSnapshot & {
  readonly id: LineId;
  readonly giveAway?: GiveAway;
  /**
   * Members only: handed over as the order is placed, such as a beer from the tray of a member walking between the
   * tables (ADR 0010). It never shows in a station's queue.
   */
  readonly handOverNow?: boolean;
};

export interface NewOrderInput {
  readonly id: OrderId;
  readonly eventId: EventId;
  readonly channel: Order['channel'];
  readonly apiClientId?: ApiClientId;
  readonly customerId?: CustomerId;
  readonly customerName?: string;
  readonly placedBy?: { readonly memberId: MemberId; readonly deviceId: DeviceId };
  readonly handover: Handover;
  readonly paymentChoice?: PaymentChoice;
  /** Customer orders paid at handover: how they say they'll pay. */
  readonly handoverPayment?: HandoverPayment;
  /**
   * Customer orders paid at handover: the event's rule holds it until it's paid (`startsOnHold`, ADR 0018). Ignored
   * when nobody has anything to prepare on it.
   */
  readonly onHold?: boolean;
  readonly lines: readonly NewOrderLine[];
  readonly now: Timestamp;
  /**
   * The stations that prepare nothing (`prepares: false`), such as «Cartrons», whose products are handed out as they
   * are. Their lines start ready, for every kind of handover, so an order with nothing else to prepare is ready at
   * once (handed over at once, on the spot).
   */
  readonly nonPreparingStations?: readonly StationId[];
  /**
   * On-the-spot orders only: the placing shared device's own station (a «Venda» on the bar's tablet), whose lines are
   * done as the order is placed; `[]` from a personal device. Lines of every other station that prepares wait in its
   * queue («Ara · Ho espera en Pau»), and are handed over by themselves once they're ready. Lines with no station
   * (custom amounts) are always done. Left out, every line counts as done at once.
   */
  readonly stationsDoneAtOnce?: readonly StationId[];
}

/** Whether a new line is handed over as the order is placed (ADR 0010). */
function doneAtOnce(
  input: Pick<NewOrderInput, 'handover' | 'stationsDoneAtOnce' | 'nonPreparingStations'>,
  line: OrderLine & { readonly handOverNow?: boolean },
): boolean {
  if (line.handOverNow === true) return true;
  if (input.handover.kind !== 'onTheSpot') return false;
  const stationId = lineStation(line);
  const { stationsDoneAtOnce, nonPreparingStations = [] } = input;
  return (
    stationId === undefined ||
    stationsDoneAtOnce === undefined ||
    stationsDoneAtOnce.includes(stationId) ||
    nonPreparingStations.includes(stationId)
  );
}

/**
 * The stations an on-the-spot order waits for: those with lines to prepare that aren't done at once, and that do
 * prepare. Empty when it can be handed over straight away.
 */
export function onTheSpotWaitingStations(
  input: Pick<Order, 'lines'> & Pick<NewOrderInput, 'stationsDoneAtOnce' | 'nonPreparingStations'>,
): readonly StationId[] {
  if (input.stationsDoneAtOnce === undefined) return [];
  const stations: StationId[] = [];
  for (const line of activeLines(input)) {
    const stationId = lineStation(line);
    if (stationId === undefined || stations.includes(stationId)) continue;
    if (!doneAtOnce({ ...input, handover: { kind: 'onTheSpot' } }, line)) stations.push(stationId);
  }
  return stations;
}

/**
 * A new order's lines with their first marks: ready at a station that prepares nothing, and handed over (to the member
 * placing it) when done at once. `handOverNow` is a request, not a mark: it's never kept.
 */
export function startingLines(
  input: Pick<NewOrderInput, 'handover' | 'stationsDoneAtOnce' | 'nonPreparingStations' | 'placedBy' | 'now'> & {
    readonly lines: readonly NewOrderLine[];
  },
): readonly OrderLine[] {
  const { now, placedBy, nonPreparingStations = [] } = input;
  const by: LineHandover = { ...(placedBy ?? {}), at: now };
  return input.lines.map((line): OrderLine => {
    const { handOverNow: _handOverNow, ...kept } = line;
    if (doneAtOnce(input, line)) {
      return kept.kind === 'menuEntry' ? { ...kept, readyAt: now, handedOver: by } : { ...kept, handedOver: by };
    }
    if (kept.kind === 'menuEntry' && nonPreparingStations.includes(kept.stationId)) return { ...kept, readyAt: now };
    return kept;
  });
}

/** The first status, from domain.md › Order states. */
export function initialStatus(
  input: Pick<NewOrderInput, 'channel' | 'handover' | 'paymentChoice' | 'stationsDoneAtOnce' | 'nonPreparingStations'> &
    Partial<Pick<NewOrderInput, 'lines'>>,
): Result<Extract<OrderStatus, 'awaitingPayment' | 'placed' | 'handedOver'>, DomainProblem> {
  const lines = input.lines ?? [];
  if (input.channel === 'customer') {
    if (input.handover.kind === 'onTheSpot') {
      return err({ code: 'validation', issues: [{ path: ['handover', 'kind'], message: 'Members only' }] });
    }
    const atOnce = lines.findIndex((line) => line.handOverNow === true);
    if (atOnce !== -1) {
      return err({ code: 'validation', issues: [{ path: ['lines', atOnce, 'handOverNow'], message: 'Members only' }] });
    }
    if (input.paymentChoice === undefined) {
      return err({ code: 'validation', issues: [{ path: ['paymentChoice'], message: 'Required for customers' }] });
    }
    return ok(input.paymentChoice === 'payNow' ? 'awaitingPayment' : 'placed');
  }
  if (input.handover.kind !== 'onTheSpot' && !lines.some((line) => line.handOverNow === true)) return ok('placed');
  const everyLineAtOnce = lines.every((line) => doneAtOnce(input, line));
  return ok(everyLineAtOnce ? 'handedOver' : 'placed');
}

function addMs(timestamp: Timestamp, ms: number): Timestamp {
  return new Date(Date.parse(timestamp) + ms).toISOString();
}

/** Builds a new order from its priced lines. Stock was reserved by `priceOrder`. */
export function createOrder(input: NewOrderInput): Result<OrderTransition, DomainProblem> {
  const status = initialStatus(input);
  if (!status.ok) return status;
  const { now } = input;
  const lines = startingLines(input);
  const base = {
    id: input.id,
    eventId: input.eventId,
    channel: input.channel,
    ...(input.apiClientId === undefined ? {} : { apiClientId: input.apiClientId }),
    ...(input.customerId === undefined ? {} : { customerId: input.customerId }),
    ...(input.customerName === undefined || input.customerName.trim() === ''
      ? {}
      : { customerName: input.customerName.trim() }),
    ...(input.placedBy === undefined ? {} : { placedBy: input.placedBy }),
    handover: input.handover,
    ...(input.channel === 'customer' && input.paymentChoice !== undefined
      ? { paymentChoice: input.paymentChoice }
      : {}),
    ...(input.paymentChoice === 'atHandover' && input.handoverPayment !== undefined
      ? { handoverPayment: input.handoverPayment }
      : {}),
    lines,
    createdAt: now,
    autoClosed: false,
    version: 1,
  };
  switch (status.value) {
    case 'awaitingPayment':
      return ok({
        order: {
          ...base,
          status: 'awaitingPayment',
          tickets: storedTickets({ status: 'awaitingPayment', lines }),
          expiresAt: addMs(now, PAY_NOW_EXPIRY_MS),
        },
        effects: [{ kind: 'log', type: 'order.created' }],
      });
    case 'handedOver':
      // Everything was handed over as it was placed: no number, never on the ready board.
      return ok({
        order: {
          ...base,
          status: 'handedOver',
          tickets: [],
          placedAt: now,
          readyAt: now,
          handedOverAt: now,
          closedAt: now,
        },
        effects: [
          { kind: 'log', type: 'order.placed' },
          { kind: 'log', type: 'order.handed_over' },
        ],
      });
    case 'placed': {
      const placed: Order = {
        ...base,
        status: 'placed',
        tickets: storedTickets({ status: 'placed', lines }),
        placedAt: now,
        ...(input.onHold === true && input.paymentChoice === 'atHandover' ? { hold: { at: now } } : {}),
      };
      // On the spot: no number, never on the ready board. The member who took it waits for the stations it needs.
      const effects: OrderEffect[] =
        input.handover.kind === 'onTheSpot'
          ? [{ kind: 'log', type: 'order.placed' }]
          : [{ kind: 'assignNumber' }, { kind: 'log', type: 'order.placed' }];
      return ok(settle(placed, placed, now, effects));
    }
  }
}

/**
 * After a change to an open order's lines (ADR 0010): an on-the-spot order whose lines left are all ready is handed
 * over to its member, who waits at the bar; then the status follows the lines (`progressStatus`), with the entry
 * each move makes, and the order's taken mark follows its lines' (`latestTaken`, ADR 0012). `before` is the order as
 * it was before the command, to tell what moved.
 */
function settle(before: Order, changed: Order, now: Timestamp, effects: readonly OrderEffect[]): OrderTransition {
  if (changed.status !== 'placed' && changed.status !== 'ready') return { order: changed, effects };
  let order = changed;
  const left = linesToHandOver(order);
  const handsItself = order.handover.kind === 'onTheSpot' && left.length > 0 && left.every(isLineReady);
  if (handsItself) {
    const by: LineHandover = { ...(order.placedBy ?? {}), at: now };
    const ids = new Set(left.map((line) => line.id));
    order = { ...order, lines: order.lines.map((line) => (ids.has(line.id) ? handedOverLine(line, by) : line)) };
  }
  const status = progressStatus(order);
  const log = (type: EventLogEntryType): OrderEffect => ({ kind: 'log', type });
  let next: Order;
  const added: OrderEffect[] = [];
  if (status === 'handedOver') {
    const handedOverAt = latest(activeLines(order).map((line) => line.handedOver?.at)) ?? now;
    next = {
      ...order,
      status: 'handedOver',
      readyAt: order.readyAt ?? handedOverAt,
      handedOverAt,
      closedAt: now,
    };
    // An on-the-spot order that waited was ready the moment it was handed over (its member gets the ready push).
    if (handsItself && before.status === 'placed') added.push(log('order.ready'));
    added.push(log('order.handed_over'));
  } else if (status === 'ready') {
    next = order.status === 'ready' ? order : { ...order, status: 'ready', readyAt: now };
    if (order.status !== 'ready') added.push(log('order.ready'));
  } else {
    next = order.status === 'placed' ? order : { ...withoutReadyAt(order), status: 'placed' };
    if (order.status === 'ready') added.push(log('order.unready'));
  }
  // Nothing left to prepare: there's nothing to hold back any more.
  if (next.hold !== undefined && linesToPrepare(next).length === 0) next = withoutHold(next);
  const taken = latestTaken(next);
  next = taken === undefined ? withoutTaken(next) : { ...next, taken };
  return { order: { ...next, tickets: storedTickets(next) }, effects: [...effects, ...added] };
}

// Who may -------------------------------------------------------------------------------------------------------

/** The authorities that may run a command on this order right now, from domain.md › Order states and Who may do what. */
export function allowedAuthorities(
  order: Pick<Order, 'status' | 'lines'>,
  command: OrderCommand,
  context: Pick<CommandContext, 'payments' | 'refunds'>,
): readonly Authority[] {
  const { paidCents } = orderMoney(order, context.payments, context.refunds);
  const paid = paidCents > 0;
  // Part of it is in the customer's hands already (ADR 0010): only a manager can call the rest off.
  const partHandedOver = order.lines.some((line) => line.handedOver !== undefined);
  switch (command.kind) {
    case 'settlePayment':
    case 'expire':
    case 'remindHold':
    case 'autoClose':
      return ['system'];
    case 'payAtHandover':
    case 'setHandoverPayment':
      return ['customer'];
    // Its money arrived (the system), or a member trusts the customer.
    case 'release':
      return ['member', 'manager', 'system'];
    case 'hold':
    case 'goCollect':
    case 'markTicketReady':
    case 'undoTicketReady':
    case 'take':
    case 'bring':
    case 'changeHandover':
    case 'handOver':
      return ['member', 'manager'];
    case 'cancel':
      if (order.status === 'awaitingPayment') return ['customer', 'manager', 'system'];
      if (partHandedOver) return ['manager'];
      if (order.status === 'placed') return paid ? ['customer', 'manager'] : ['customer', 'member', 'manager'];
      return ['manager'];
    case 'reject':
      return order.status === 'placed' && !paid && !partHandedOver ? ['member', 'manager'] : ['manager'];
    case 'removeLine': {
      if (command.reason === 'idCheckFailed') return ['member', 'manager'];
      return refundNeededWithout(order, context, command.lineId) > 0 ? ['manager'] : ['member', 'manager'];
    }
    case 'giveAwayLine':
      return refundNeededWithout(order, context, command.lineId) > 0 ? ['manager'] : ['member', 'manager'];
  }
}

/**
 * Whether the actor may run the command. A member without a manager's authority gets `approvalRequired` for a
 * manager command, so a shared device can ask for a PIN; a customer may only act on their own order.
 */
export function checkOrderActor(
  order: Pick<Order, 'status' | 'lines' | 'customerId'>,
  command: OrderCommand,
  actor: OrderActor,
  context: Pick<CommandContext, 'payments' | 'refunds'>,
): Result<Authority, DomainProblem> {
  const allowed = allowedAuthorities(order, command, context);
  const action = `order.${command.kind}`;
  switch (actor.kind) {
    case 'system':
      return allowed.includes('system') ? ok('system') : err({ code: 'forbidden', action });
    case 'customer':
      if (order.customerId !== actor.customerId) return err({ code: 'forbidden', action });
      if (!allowed.includes('customer')) return err({ code: 'forbidden', action });
      if (command.kind === 'cancel' && paidAtTheBar(context.payments)) return err({ code: 'cancelNeedsBar' });
      return ok('customer');
    case 'member':
      if (allowed.includes('member')) return ok(actor.managerAuthority ? 'manager' : 'member');
      if (allowed.includes('manager')) {
        return actor.managerAuthority ? ok('manager') : err({ code: 'approvalRequired', action });
      }
      return err({ code: 'forbidden', action });
  }
}

/**
 * A customer may cancel their own order while it awaits payment or is placed, paid or not: what they paid on their
 * phone goes back automatically through Stripe. Money taken any other way (cash, Tap to Pay, the external terminal)
 * has to be returned by the bar, so the customer is sent there (`cancelNeedsBar`).
 */
export function paidAtTheBar(payments: readonly PaymentRecord[]): boolean {
  return payments.some((payment) => payment.status === 'succeeded' && payment.method !== 'customerPhone');
}

/**
 * How much would have to go back if a line stopped costing money (removed, or given away): what is paid beyond the
 * new due amount. A line that already costs nothing changes nothing.
 */
export function refundNeededWithout(
  order: Pick<Order, 'status' | 'lines'>,
  context: Pick<CommandContext, 'payments' | 'refunds'>,
  lineId: LineId,
): Cents {
  const money = orderMoney(order, context.payments, context.refunds);
  const line = chargeableLines(order, context.refunds).find((candidate) => candidate.id === lineId);
  if (line === undefined) return ZERO_CENTS;
  const dueAfter = maxCents(ZERO_CENTS, cents(money.dueCents - line.totalCents));
  return maxCents(ZERO_CENTS, cents(money.paidCents - dueAfter));
}

// Applying ------------------------------------------------------------------------------------------------------

function invalid(order: Order, command: OrderCommand, lineId?: LineId): DomainProblem {
  return {
    code: 'invalidTransition',
    orderId: order.id,
    orderStatus: order.status,
    command: command.kind,
    ...(lineId === undefined ? {} : { lineId }),
  };
}

function bump(order: Order): number {
  return order.version + 1;
}

function withoutReadyAt(order: Order): Order {
  const { readyAt: _readyAt, ...rest } = order;
  return rest;
}

function withoutTaken(order: Order): Order {
  const { taken: _taken, ...rest } = order;
  return rest;
}

/**
 * The lines after a member takes what's ready to bring (ADR 0012): the lines nobody carries, so taking again adds what
 * got ready since. With none left, the take moves to them what other members carry (the order was stuck); what they
 * carry already stays. Undefined when it would change nothing.
 */
function takenLines(order: Order, memberId: MemberId, now: Timestamp): readonly OrderLine[] | undefined {
  const toBring = linesToBring(order);
  const untaken = toBring.filter((line) => line.taken === undefined);
  const taking = untaken.length > 0 ? untaken : toBring.filter((line) => line.taken?.memberId !== memberId);
  if (taking.length === 0) return undefined;
  const taken: Taken = { memberId, at: now };
  const ids = new Set(taking.map((line) => line.id));
  return order.lines.map((line) => (ids.has(line.id) ? { ...line, taken } : line));
}

/** A line ready no more: nobody can be carrying it either (ADR 0012). */
function unreadyLine(line: OrderLine): OrderLine {
  const { readyAt: _readyAt, taken: _taken, ...rest } = line;
  return rest;
}

function lineWithoutTaken(line: OrderLine): OrderLine {
  const { taken: _taken, ...rest } = line;
  return rest;
}

/** A line handed over: ready too, if nobody had marked it (the bar gave it straight to the member). */
function handedOverLine(line: OrderLine, by: LineHandover): OrderLine {
  if (line.kind === 'menuEntry') return { ...line, readyAt: line.readyAt ?? by.at, handedOver: by };
  return { ...line, handedOver: by };
}

/**
 * Who hands a line over: the acting member on their device; for a payment's automatic handover (the system, or a
 * customer's own phone), the member carrying the line.
 */
function handedOverBy(line: OrderLine, actor: OrderActor, now: Timestamp): LineHandover {
  if (actor.kind === 'member') {
    return { memberId: actor.memberId, ...(actor.deviceId === undefined ? {} : { deviceId: actor.deviceId }), at: now };
  }
  return { ...(line.taken === undefined ? {} : { memberId: line.taken.memberId }), at: now };
}

/**
 * The lines a command names, all of them on the order and still to hand over; with `stationId`, all at that station.
 * Returns the first that isn't, as a problem.
 */
function pickLines(
  order: Order,
  command: OrderCommand,
  lineIds: readonly LineId[],
  stationId?: StationId,
): Result<readonly OrderLine[], DomainProblem> {
  const picked: OrderLine[] = [];
  for (const lineId of new Set(lineIds)) {
    const line = order.lines.find((candidate) => candidate.id === lineId);
    if (
      line === undefined ||
      line.removed !== undefined ||
      line.handedOver !== undefined ||
      (stationId !== undefined && lineStation(line) !== stationId)
    ) {
      return err(invalid(order, command, lineId));
    }
    picked.push(line);
  }
  return ok(picked);
}

function sameDestination(a: DeliveryDestination | undefined, b: DeliveryDestination | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind === 'table') return b.kind === 'table' && a.tableId === b.tableId;
  return b.kind === 'place' && a.place === b.place;
}

/**
 * The handover after «Canviar destí», or undefined when it's the one it has. A pickup a member brought keeps saying so
 * (`fromPickup`) at its new table.
 */
function changedHandover(
  from: Exclude<Handover, { readonly kind: 'onTheSpot' }>,
  to: Exclude<Handover, { readonly kind: 'onTheSpot' }>,
): Handover | undefined {
  if (from.kind === to.kind && sameDestination(from.destination, to.destination)) return undefined;
  if (to.kind === 'pickup') {
    return to.destination === undefined ? { kind: 'pickup' } : { kind: 'pickup', destination: to.destination };
  }
  const fromPickup = from.kind === 'delivery' ? from.fromPickup : undefined;
  return { kind: 'delivery', destination: to.destination, ...(fromPickup === undefined ? {} : { fromPickup }) };
}

function withoutHold(order: Order): Order {
  const { hold: _hold, ...rest } = order;
  return rest;
}

/**
 * An order let through: no hold, and its stations get it now (`releasedAt`). A member who lets it go straight after it
 * was held (`HOLD_UNDO_MS`) undoes a slip: it stays where it was in their queues, as if never held. A payment always
 * lets it through, so the customer's «Pagada» step stays.
 */
function released(order: Order, now: Timestamp, slip: boolean): Order {
  const undone = slip && order.hold !== undefined && Date.parse(now) - Date.parse(order.hold.at) < HOLD_UNDO_MS;
  return undone ? withoutHold(order) : { ...withoutHold(order), releasedAt: now };
}

function withHandoverPayment(order: Order, handoverPayment: HandoverPayment | undefined): Order {
  const { handoverPayment: _before, ...rest } = order;
  return handoverPayment === undefined ? rest : { ...rest, handoverPayment };
}

function sameHandoverPayment(a: HandoverPayment | undefined, b: HandoverPayment | undefined): boolean {
  const cash = (payment: HandoverPayment | undefined) => (payment?.method === 'cash' ? payment.cashCents : undefined);
  return a?.method === b?.method && cash(a) === cash(b);
}

function withoutExpiry(order: Order): Order {
  const { expiresAt: _expiresAt, ...rest } = order;
  return rest;
}

/**
 * Applies a command, checking only the order's state. Check who may run it first with `checkOrderActor`. Applying
 * the same command again is harmless where that makes sense (marking a ready ticket ready, taking an order you took).
 */
export function applyOrderCommand(
  stored: Order,
  command: OrderCommand,
  context: CommandContext,
): Result<OrderTransition, DomainProblem> {
  const { now } = context;
  const order = withLineMarks(stored);
  switch (command.kind) {
    case 'settlePayment': {
      if (order.status !== 'awaitingPayment') return err(invalid(order, command));
      const placed: Order = { ...withoutExpiry(order), status: 'placed', placedAt: now, version: bump(order) };
      return ok(settle(order, placed, now, [{ kind: 'assignNumber' }, { kind: 'log', type: 'order.placed' }]));
    }

    case 'expire': {
      if (order.status !== 'awaitingPayment') return err(invalid(order, command));
      return ok({
        order: { ...withoutExpiry(order), status: 'expired', closedAt: now, version: bump(order) },
        effects: [
          { kind: 'restoreStock', items: heldStock(order.lines) },
          { kind: 'cancelPendingPayments' },
          { kind: 'log', type: 'order.expired' },
        ],
      });
    }

    case 'payAtHandover': {
      // Asked twice, or paid meanwhile on the bank's page: it's placed already, and that's what was wanted.
      if (order.status === 'placed' || order.status === 'ready' || order.status === 'handedOver') {
        return ok({ order: stored, effects: [] });
      }
      if (order.status !== 'awaitingPayment') return err(invalid(order, command));
      const hold: Hold | undefined = command.onHold ? { at: now } : undefined;
      const placed: Order = {
        ...withHandoverPayment(withoutExpiry(order), command.handoverPayment),
        status: 'placed',
        paymentChoice: 'atHandover',
        placedAt: now,
        ...(hold === undefined ? {} : { hold }),
        version: bump(order),
      };
      // A try still open at the bank is given up here; if its money arrives all the same, it counts.
      return ok(
        settle(order, placed, now, [
          { kind: 'cancelPendingPayments' },
          { kind: 'assignNumber' },
          { kind: 'log', type: 'order.placed' },
        ]),
      );
    }

    case 'setHandoverPayment': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      if (order.paymentChoice !== 'atHandover') return err(invalid(order, command));
      if (sameHandoverPayment(order.handoverPayment, command.handoverPayment)) {
        return ok({ order: stored, effects: [] });
      }
      const updated: Order = { ...withHandoverPayment(order, command.handoverPayment), version: bump(order) };
      return ok({ order: updated, effects: [{ kind: 'log', type: 'order.handover_payment_changed' }] });
    }

    case 'hold': {
      if (isOnHold(order)) return ok({ order: stored, effects: [] });
      const { balanceCents } = orderMoney(order, context.payments, context.refunds);
      // Only what still owes and has something to prepare; on the spot, the member is waiting for it.
      if (
        order.status !== 'placed' ||
        order.handover.kind === 'onTheSpot' ||
        balanceCents === 0 ||
        linesToPrepare(order).length === 0
      ) {
        return err(invalid(order, command));
      }
      const { actor } = context;
      const hold: Hold = { at: now, ...(actor.kind === 'member' ? { memberId: actor.memberId } : {}) };
      return ok({
        order: { ...order, hold, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.held' }],
      });
    }

    case 'goCollect': {
      const { hold } = order;
      if (!isOnHold(order) || hold === undefined) return err(invalid(order, command));
      if (hold.collector?.memberId === command.memberId && collectorOf(order, now) !== undefined) {
        return ok({ order: stored, effects: [] });
      }
      const collector: Taken = { memberId: command.memberId, at: now };
      return ok({
        order: { ...order, hold: { ...hold, collector }, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.hold_claimed' }],
      });
    }

    case 'remindHold': {
      const { hold } = order;
      const at = holdReminderAt(order);
      if (hold === undefined || at === undefined || at > now) return ok({ order: stored, effects: [] });
      return ok({
        order: { ...order, hold: { ...hold, remindedAt: now }, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.hold_reminded' }],
      });
    }

    case 'release': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      if (order.hold === undefined) return ok({ order: stored, effects: [] });
      return ok({
        order: {
          ...released(order, now, command.paid !== true && context.actor.kind === 'member'),
          version: bump(order),
        },
        effects: [{ kind: 'log', type: 'order.released' }],
      });
    }

    case 'markTicketReady': {
      if (!order.lines.some((line) => lineStation(line) === command.stationId)) return err(invalid(order, command));
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      // On hold, nobody makes it (ADR 0018): a «Llest» sent before the hold landed, from a tablet offline, is refused.
      if (isOnHold(order)) return err(invalid(order, command));
      const named =
        command.lineIds === undefined ? undefined : pickLines(order, command, command.lineIds, command.stationId);
      if (named !== undefined && !named.ok) return named;
      const marking = (named?.value ?? linesToHandOver(order)).filter(
        (line) => lineStation(line) === command.stationId && !isLineReady(line),
      );
      // Marking ready what's ready already (or handed over) is harmless.
      if (marking.length === 0) return ok({ order: stored, effects: [] });
      const ids = new Set(marking.map((line) => line.id));
      const lines = order.lines.map((line) => (ids.has(line.id) ? { ...line, readyAt: now } : line));
      const updated: Order = { ...order, lines, version: bump(order) };
      return ok(settle(order, updated, now, [{ kind: 'log', type: 'order.ticket_ready' }]));
    }

    case 'undoTicketReady': {
      if (!order.lines.some((line) => lineStation(line) === command.stationId)) return err(invalid(order, command));
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      const named =
        command.lineIds === undefined ? undefined : pickLines(order, command, command.lineIds, command.stationId);
      if (named !== undefined && !named.ok) return named;
      const undoing = (named?.value ?? linesToHandOver(order)).filter(
        (line) => lineStation(line) === command.stationId && line.readyAt !== undefined,
      );
      // Nothing ready here that isn't handed over: nothing to undo. A part handed over stays handed over.
      if (undoing.length === 0) return ok({ order: stored, effects: [] });
      const ids = new Set(undoing.map((line) => line.id));
      const lines = order.lines.map((line) => (ids.has(line.id) ? unreadyLine(line) : line));
      const updated: Order = { ...order, lines, version: bump(order) };
      return ok(settle(order, updated, now, [{ kind: 'log', type: 'order.ticket_unready' }]));
    }

    case 'take': {
      // A delivery with something ready to bring: all of it, or the part that's ready while the rest is prepared.
      if (order.handover.kind !== 'delivery' || (order.status !== 'placed' && order.status !== 'ready')) {
        return err(invalid(order, command));
      }
      if (linesToBring(order).length === 0) return err(invalid(order, command));
      // On hold, nothing of it leaves the bar: it goes with whoever collects (ADR 0018).
      if (isOnHold(order)) return err(invalid(order, command));
      const lines = takenLines(order, command.memberId, now);
      if (lines === undefined) return ok({ order: stored, effects: [] });
      const updated: Order = { ...order, lines, version: bump(order) };
      return ok(settle(order, updated, now, [{ kind: 'log', type: 'order.taken' }]));
    }

    case 'bring': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      const { handover } = order;
      // Brought already: asking again changes nothing (a retry, or two members tapping at once).
      if (handover.kind === 'delivery' && handover.fromPickup !== undefined) return ok({ order: stored, effects: [] });
      if (handover.kind !== 'pickup') return err(invalid(order, command));
      const destination = command.destination ?? handover.destination;
      if (destination === undefined) {
        return err({
          code: 'validation',
          issues: [{ path: ['destination'], message: 'Say where to bring it: a table or a place' }],
        });
      }
      const brought: Order = {
        ...order,
        handover: { kind: 'delivery', destination, fromPickup: { memberId: command.memberId, at: now } },
        version: bump(order),
      };
      const effects: OrderEffect[] = [{ kind: 'log', type: 'order.handover_changed' }];
      // With `take`, what's ready goes with the member at once, by the take's rules; with nothing ready, it's only
      // switched, and taken once it's ready.
      const lines = command.take === true && !isOnHold(order) ? takenLines(brought, command.memberId, now) : undefined;
      if (lines === undefined) return ok(settle(order, brought, now, effects));
      return ok(settle(order, { ...brought, lines }, now, [...effects, { kind: 'log', type: 'order.taken' }]));
    }

    case 'changeHandover': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      const { handover } = order;
      if (handover.kind === 'onTheSpot') return err(invalid(order, command));
      const next = changedHandover(handover, command.handover);
      if (next === undefined) return ok({ order: stored, effects: [] });
      // Nobody carries a pickup: what a member had taken waits at the bar again.
      const lines =
        next.kind === 'pickup'
          ? order.lines.map((line) => (line.handedOver === undefined ? lineWithoutTaken(line) : line))
          : order.lines;
      const changed: Order = { ...order, handover: next, lines, version: bump(order) };
      return ok(settle(order, changed, now, [{ kind: 'log', type: 'order.handover_changed' }]));
    }

    case 'handOver': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      const named = command.lineIds === undefined ? undefined : pickLines(order, command, command.lineIds);
      if (named !== undefined && !named.ok) return named;
      const handing = named?.value ?? linesToBring(order);
      if (handing.length === 0) return err(invalid(order, command));
      const { actor } = context;
      const ids = new Set(handing.map((line) => line.id));
      // The member brought what they carried (ADR 0012): what they carried and didn't hand over is to bring again.
      // What other members carry stays theirs.
      const lines = order.lines.map((line) => {
        if (ids.has(line.id)) return handedOverLine(line, handedOverBy(line, actor, now));
        const carried = actor.kind === 'member' && line.taken?.memberId === actor.memberId;
        return carried && line.handedOver === undefined ? lineWithoutTaken(line) : line;
      });
      const updated: Order = { ...order, lines, version: bump(order) };
      const settled = settle(order, updated, now, []);
      if (settled.order.status === 'handedOver') return ok(settled);
      return ok({ ...settled, effects: [{ kind: 'log', type: 'order.lines_handed_over' }, ...settled.effects] });
    }

    case 'autoClose': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      return ok({
        order: {
          ...withoutHold(order),
          status: 'handedOver',
          handedOverAt: now,
          closedAt: now,
          autoClosed: true,
          version: bump(order),
        },
        effects: [{ kind: 'log', type: 'order.handed_over' }],
      });
    }

    case 'cancel':
    case 'reject': {
      if (order.status !== 'awaitingPayment' && order.status !== 'placed' && order.status !== 'ready') {
        return err(invalid(order, command));
      }
      const reason = command.reason?.trim();
      if (command.kind === 'reject' && (reason === undefined || reason === '')) {
        return err({ code: 'validation', issues: [{ path: ['reason'], message: 'A rejection needs a reason' }] });
      }
      const { paidCents } = orderMoney(order, context.payments, context.refunds);
      const { actor } = context;
      const cancelled: Order = {
        ...withoutHold(withoutExpiry(order)),
        status: 'cancelled',
        closedAt: now,
        cancellation: {
          kind: command.kind === 'reject' ? 'rejected' : 'cancelled',
          by: actor.kind,
          ...(reason === undefined || reason === '' ? {} : { reason }),
          ...(actor.kind === 'member' ? { memberId: actor.memberId } : {}),
        },
        version: bump(order),
      };
      // What the customer already has was used: only the rest goes back to stock.
      const notHandedOver = order.lines.filter((line) => line.handedOver === undefined);
      const effects: OrderEffect[] = [
        { kind: 'restoreStock', items: heldStock(notHandedOver) },
        { kind: 'cancelPendingPayments' },
      ];
      if (paidCents > 0) {
        effects.push({
          kind: 'refund',
          amountCents: paidCents,
          reason: 'orderCancelled',
          lineIds: chargeableLines(order, context.refunds).map((line) => line.id),
        });
      }
      effects.push({ kind: 'log', type: 'order.cancelled' });
      return ok({ order: cancelled, effects });
    }

    case 'removeLine':
    case 'giveAwayLine': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command, command.lineId));
      const line = order.lines.find((candidate) => candidate.id === command.lineId);
      if (line?.removed !== undefined || line === undefined) return err(invalid(order, command, command.lineId));
      if (context.actor.kind !== 'member') return err({ code: 'forbidden', action: `order.${command.kind}` });
      const note = command.note?.trim();
      const by = { ...(note === undefined || note === '' ? {} : { note }), memberId: context.actor.memberId, at: now };
      if (command.kind === 'removeLine') {
        if (command.reason === 'idCheckFailed' && !line.alcohol) return err(invalid(order, command, command.lineId));
        // The customer has it already: a manager refunds it instead (ADR 0010).
        if (line.handedOver !== undefined) return err(invalid(order, command, command.lineId));
      } else {
        if (line.giveAway !== undefined) return ok({ order, effects: [] });
        const issue = giveAwayIssue(command);
        if (issue !== undefined) return err({ code: 'validation', issues: [GIVE_AWAY_ISSUES[issue]] });
      }
      const refundCents = refundNeededWithout(order, context, line.id);
      const lines = order.lines.map((candidate): OrderLine => {
        if (candidate.id !== line.id) return candidate;
        return command.kind === 'removeLine'
          ? { ...candidate, removed: { reason: command.reason, ...by } }
          : { ...candidate, giveAway: { reason: command.reason, ...recipientOf(command), ...by } };
      });
      const updated: Order = { ...order, lines, version: bump(order) };
      const effects: OrderEffect[] = [];
      if (command.kind === 'removeLine' && line.kind === 'menuEntry') {
        effects.push({ kind: 'restoreStock', items: [lineStock(line)] });
      }
      if (refundCents > 0) {
        const reason: RefundReason =
          command.kind === 'giveAwayLine'
            ? 'givenAway'
            : command.reason === 'idCheckFailed'
              ? 'idCheckFailed'
              : 'lineRemoved';
        effects.push({ kind: 'refund', amountCents: refundCents, reason, lineIds: [line.id] });
      }
      effects.push({
        kind: 'log',
        type: command.kind === 'removeLine' ? 'order.line_removed' : 'order.line_given_away',
      });
      if (activeLines(updated).length === 0) return ok(cancelEmptyOrder(updated, context, effects));
      // What it still owed went with the line: there's nothing to wait for.
      if (isOnHold(updated) && orderMoney(updated, context.payments, context.refunds).balanceCents === 0) {
        return ok(
          settle(order, released(updated, now, false), now, [...effects, { kind: 'log', type: 'order.released' }]),
        );
      }
      return ok(settle(order, updated, now, effects));
    }
  }
}

/** How a line give-away's issue reads as a validation issue, pointing into the request body. */
const GIVE_AWAY_ISSUES = {
  giveAwayNoteRequired: { path: ['note'], message: 'Needed when the reason is other' },
  giveAwayCollaboratorRequired: { path: ['collaboratorId'], message: 'Needed when the reason is collaborator' },
  giveAwayCollaboratorUnknown: { path: ['collaboratorId'], message: 'No such collaborator at this event' },
  giveAwayRecipientMismatch: { path: ['reason'], message: 'The recipient doesn’t go with this reason' },
} as const;

/** The recipient fields a give-away mark keeps. */
function recipientOf(command: Extract<OrderCommand, { kind: 'giveAwayLine' }>): Partial<GiveAway> {
  return {
    ...(command.collaboratorId === undefined ? {} : { collaboratorId: command.collaboratorId }),
    ...(command.collaboratorName === undefined ? {} : { collaboratorName: command.collaboratorName }),
    ...(command.recipientMemberId === undefined ? {} : { recipientMemberId: command.recipientMemberId }),
  };
}

/**
 * An order whose every line was removed has nothing left to prepare, hand over or pay for: it's cancelled
 * (`allLinesRemoved`), whatever its handover. Its stock and money were already given back line by line; payments
 * still pending are cancelled. Given-away lines still count as lines, so they keep an order alive.
 */
function cancelEmptyOrder(order: Order, context: CommandContext, effects: readonly OrderEffect[]): OrderTransition {
  const { actor, now } = context;
  return {
    order: {
      ...withoutHold(withoutExpiry(order)),
      status: 'cancelled',
      closedAt: now,
      cancellation: {
        kind: 'allLinesRemoved',
        by: actor.kind,
        ...(actor.kind === 'member' ? { memberId: actor.memberId } : {}),
      },
    },
    effects: [...effects, { kind: 'cancelPendingPayments' }, { kind: 'log', type: 'order.cancelled' }],
  };
}

/**
 * An order as the rules want it, whenever it was stored (`upgradeLines`): lines of orders from before lines carried
 * their own marks (ADR 0010) take their readiness from their station's ticket, and those from before lines carried
 * `taken` (ADR 0012) take the order's taken mark on the lines that were to bring. Returns the same order when nothing
 * changes.
 */
export function withLineMarks(order: Order): Order {
  const lines = upgradeLines(order);
  return lines === order.lines ? order : { ...order, lines };
}

/** Whether a payment just taken lets an order on hold through: nothing is left to pay (ADR 0018). */
export function releasesOnPayment(
  order: Pick<Order, 'status' | 'hold'>,
  after: { readonly balanceCents: Cents },
): boolean {
  return isOnHold(order) && after.balanceCents === 0;
}

/**
 * A payment that settles an unpaid delivery at the table marks it delivered by itself: everything left is ready,
 * members carry all of it (ADR 0012), and this payment made it paid. Kept for apps that charge before handing over;
 * the member app hands over the lines it carries first and then charges (ADR 0010). A partial handover drops what
 * the member carried and didn't hand over, and a line that got ready after the take is carried by nobody, so a
 * payment taken then never hands over a part nobody brought.
 */
export function handsOverOnPayment(
  order: Pick<Order, 'status' | 'handover' | 'lines'>,
  before: { readonly paymentState: PaymentState },
  after: { readonly paymentState: PaymentState },
): boolean {
  return (
    order.status === 'ready' &&
    order.handover.kind === 'delivery' &&
    linesToHandOver(order).every((line) => line.taken !== undefined) &&
    before.paymentState !== 'paid' &&
    after.paymentState === 'paid'
  );
}

/**
 * The permission action a member's command counts as, for `authorize` and the audit log. The same command can be
 * everyday work or a manager's action depending on the order: cancelling is everyday work while nothing is paid.
 * System commands (settling a payment, expiry, the closing) aren't member actions.
 */
export function actionForOrderCommand(
  order: Pick<Order, 'status' | 'lines'>,
  command: OrderCommand,
  context: Pick<CommandContext, 'payments' | 'refunds'>,
): Extract<Action, `order.${string}`> | undefined {
  const everyday = allowedAuthorities(order, command, context).includes('member');
  switch (command.kind) {
    case 'settlePayment':
    case 'expire':
    case 'remindHold':
    case 'autoClose':
      return undefined;
    // The customer's own, never a member's action.
    case 'payAtHandover':
    case 'setHandoverPayment':
      return undefined;
    case 'hold':
      return 'order.hold';
    case 'goCollect':
      return 'order.goCollect';
    case 'release':
      return 'order.release';
    case 'markTicketReady':
      return 'order.markTicketReady';
    case 'undoTicketReady':
      return 'order.undoTicketReady';
    case 'take':
      return 'order.take';
    case 'bring':
      return 'order.bring';
    case 'changeHandover':
      return 'order.changeHandover';
    case 'handOver':
      return 'order.handOver';
    case 'cancel':
      return everyday ? 'order.cancelUnpaid' : 'order.cancelPaidOrReady';
    case 'reject':
      return everyday ? 'order.rejectUnpaid' : 'order.cancelPaidOrReady';
    case 'removeLine':
      if (command.reason === 'idCheckFailed') return 'order.removeLineIdCheckFailed';
      return everyday ? 'order.removeUnpaidLine' : 'order.removePaidLine';
    case 'giveAwayLine':
      return everyday ? 'order.giveAway' : 'order.giveAwayPaidLine';
  }
}
