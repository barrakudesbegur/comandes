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
  allTicketsReady,
  type GiveAway,
  type Handover,
  heldStock,
  initialTickets,
  lineStock,
  type Order,
  type OrderLine,
  PAY_NOW_EXPIRY_MS,
  type StationTicket,
  ticketStations,
  type Timestamp,
} from './order.ts';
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
 *   placed → ready            every station ticket is ready; an on-the-spot order then goes on to handedOver at once
 *   ready → placed            a station undoes "ready"
 *   ready → handedOver        collected, delivered, or charged at the table
 *   placed → cancelled        the customer (before ready), a member (unpaid), or a bar rejection
 *   ready → cancelled         a manager only
 *   placed/ready → cancelled  every line was removed (`allLinesRemoved`), whatever the handover
 *
 * Commands return the new order and the effects the caller must carry out (number, stock, refunds, log entries),
 * so the API's Durable Object applies them in the same step.
 */

export type OrderCommand =
  | { readonly kind: 'settlePayment' }
  | { readonly kind: 'expire' }
  | { readonly kind: 'markTicketReady'; readonly stationId: StationId }
  | { readonly kind: 'undoTicketReady'; readonly stationId: StationId }
  | { readonly kind: 'take'; readonly memberId: MemberId }
  | { readonly kind: 'handOver' }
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
  'markTicketReady',
  'undoTicketReady',
  'take',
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
  | { readonly kind: 'member'; readonly memberId: MemberId; readonly managerAuthority: boolean }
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
  readonly lines: readonly NewOrderLine[];
  readonly now: Timestamp;
  /**
   * The stations that prepare nothing (`prepares: false`), such as «Cartrons», whose products are handed out as they
   * are. Their tickets start ready, for every kind of handover, so an order with nothing else to prepare is ready at
   * once (handed over at once, on the spot).
   */
  readonly nonPreparingStations?: readonly StationId[];
  /**
   * On-the-spot orders only: the placing shared device's own station (a «Venda» on the bar's tablet), whose lines are
   * done as the order is placed; `[]` from a personal device. Lines of every other station that prepares wait in its
   * queue («Ara · Ho espera en Pau»), and the order is handed over by itself once they're ready. Lines with no
   * station (custom amounts) are always done. Left out, every line counts as done at once.
   */
  readonly stationsDoneAtOnce?: readonly StationId[];
}

/**
 * The stations an on-the-spot order waits for: those with lines to prepare that aren't done at once, and that do
 * prepare. Empty when it can be handed over straight away.
 */
export function onTheSpotWaitingStations(
  input: Pick<Order, 'lines'> & Pick<NewOrderInput, 'stationsDoneAtOnce' | 'nonPreparingStations'>,
): readonly StationId[] {
  const { stationsDoneAtOnce, nonPreparingStations = [] } = input;
  if (stationsDoneAtOnce === undefined) return [];
  return ticketStations(input).filter(
    (stationId) => !stationsDoneAtOnce.includes(stationId) && !nonPreparingStations.includes(stationId),
  );
}

/** One ticket per station with lines: ready from the start at a station that prepares nothing, preparing elsewhere. */
export function startingTickets(
  order: Pick<Order, 'lines'>,
  nonPreparingStations: readonly StationId[] | undefined,
  now: Timestamp,
): readonly StationTicket[] {
  return initialTickets(order).map((ticket) =>
    nonPreparingStations?.includes(ticket.stationId) === true ? { ...ticket, status: 'ready', readyAt: now } : ticket,
  );
}

/** The first status, from domain.md › Order states. */
export function initialStatus(
  input: Pick<NewOrderInput, 'channel' | 'handover' | 'paymentChoice' | 'stationsDoneAtOnce' | 'nonPreparingStations'> &
    Partial<Pick<NewOrderInput, 'lines'>>,
): Result<Extract<OrderStatus, 'awaitingPayment' | 'placed' | 'handedOver'>, DomainProblem> {
  if (input.channel === 'customer') {
    if (input.handover.kind === 'onTheSpot') {
      return err({ code: 'validation', issues: [{ path: ['handover', 'kind'], message: 'Members only' }] });
    }
    if (input.paymentChoice === undefined) {
      return err({ code: 'validation', issues: [{ path: ['paymentChoice'], message: 'Required for customers' }] });
    }
    return ok(input.paymentChoice === 'payNow' ? 'awaitingPayment' : 'placed');
  }
  if (input.handover.kind !== 'onTheSpot') return ok('placed');
  const waiting = onTheSpotWaitingStations({ ...input, lines: input.lines ?? [] });
  return ok(waiting.length === 0 ? 'handedOver' : 'placed');
}

function addMs(timestamp: Timestamp, ms: number): Timestamp {
  return new Date(Date.parse(timestamp) + ms).toISOString();
}

/** Builds a new order from its priced lines. Stock was reserved by `priceOrder`. */
export function createOrder(input: NewOrderInput): Result<OrderTransition, DomainProblem> {
  const status = initialStatus(input);
  if (!status.ok) return status;
  const { now } = input;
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
    lines: input.lines,
    createdAt: now,
    autoClosed: false,
    version: 1,
  };
  const tickets = startingTickets(base, input.nonPreparingStations, now);
  switch (status.value) {
    case 'awaitingPayment':
      return ok({
        order: { ...base, status: 'awaitingPayment', tickets, expiresAt: addMs(now, PAY_NOW_EXPIRY_MS) },
        effects: [{ kind: 'log', type: 'order.created' }],
      });
    case 'handedOver':
      return ok({
        order: {
          ...base,
          status: 'handedOver',
          tickets: tickets.map((ticket) => ({ ...ticket, status: 'ready', readyAt: now })),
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
      if (input.handover.kind === 'onTheSpot') {
        // No number, never on the ready board: the member who took it waits for the stations it's waiting for.
        const waiting = onTheSpotWaitingStations(input);
        const onTheSpot: Order = {
          ...base,
          status: 'placed',
          tickets: tickets.map((ticket) =>
            waiting.includes(ticket.stationId) ? ticket : { ...ticket, status: 'ready', readyAt: now },
          ),
          placedAt: now,
        };
        return ok({ order: onTheSpot, effects: [{ kind: 'log', type: 'order.placed' }] });
      }
      const placed: Order = { ...base, status: 'placed', tickets, placedAt: now };
      return ok(
        becomeReadyIfNothingToPrepare(placed, now, [{ kind: 'assignNumber' }, { kind: 'log', type: 'order.placed' }]),
      );
    }
  }
}

/**
 * A placed order whose tickets are all ready becomes ready. An on-the-spot order goes on to handed over at once: the
 * member who took it is waiting at the bar.
 */
function becomeReadyIfNothingToPrepare(order: Order, now: Timestamp, effects: readonly OrderEffect[]): OrderTransition {
  if (order.status !== 'placed' || !allTicketsReady(order)) return { order, effects };
  if (order.handover.kind === 'onTheSpot') {
    return {
      order: { ...order, status: 'handedOver', readyAt: now, handedOverAt: now, closedAt: now },
      effects: [...effects, { kind: 'log', type: 'order.ready' }, { kind: 'log', type: 'order.handed_over' }],
    };
  }
  return {
    order: { ...order, status: 'ready', readyAt: now },
    effects: [...effects, { kind: 'log', type: 'order.ready' }],
  };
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
  switch (command.kind) {
    case 'settlePayment':
    case 'expire':
    case 'autoClose':
      return ['system'];
    case 'markTicketReady':
    case 'undoTicketReady':
    case 'take':
    case 'handOver':
      return ['member', 'manager'];
    case 'cancel':
      if (order.status === 'awaitingPayment') return ['customer', 'manager', 'system'];
      if (order.status === 'placed') return paid ? ['customer', 'manager'] : ['customer', 'member', 'manager'];
      return ['manager'];
    case 'reject':
      return order.status === 'placed' && !paid ? ['member', 'manager'] : ['manager'];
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

function withoutReady(order: Order): Order {
  const { readyAt: _readyAt, taken: _taken, ...rest } = order;
  return rest;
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
  order: Order,
  command: OrderCommand,
  context: CommandContext,
): Result<OrderTransition, DomainProblem> {
  const { now } = context;
  switch (command.kind) {
    case 'settlePayment': {
      if (order.status !== 'awaitingPayment') return err(invalid(order, command));
      const placed: Order = { ...withoutExpiry(order), status: 'placed', placedAt: now, version: bump(order) };
      return ok(
        becomeReadyIfNothingToPrepare(placed, now, [{ kind: 'assignNumber' }, { kind: 'log', type: 'order.placed' }]),
      );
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

    case 'markTicketReady': {
      const ticket = order.tickets.find((candidate) => candidate.stationId === command.stationId);
      if (ticket === undefined) return err(invalid(order, command));
      if (ticket.status === 'ready' && (order.status === 'placed' || order.status === 'ready')) {
        return ok({ order, effects: [] });
      }
      if (order.status !== 'placed') return err(invalid(order, command));
      const tickets = setTicket(order.tickets, command.stationId, {
        stationId: command.stationId,
        status: 'ready',
        readyAt: now,
      });
      const updated: Order = { ...order, tickets, version: bump(order) };
      return ok(becomeReadyIfNothingToPrepare(updated, now, [{ kind: 'log', type: 'order.ticket_ready' }]));
    }

    case 'undoTicketReady': {
      const ticket = order.tickets.find((candidate) => candidate.stationId === command.stationId);
      if (ticket === undefined) return err(invalid(order, command));
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      if (ticket.status === 'preparing') return ok({ order, effects: [] });
      const tickets = setTicket(order.tickets, command.stationId, {
        stationId: command.stationId,
        status: 'preparing',
      });
      if (order.status === 'ready') {
        return ok({
          order: { ...withoutReady(order), status: 'placed', tickets, version: bump(order) },
          effects: [
            { kind: 'log', type: 'order.ticket_unready' },
            { kind: 'log', type: 'order.unready' },
          ],
        });
      }
      return ok({
        order: { ...order, tickets, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.ticket_unready' }],
      });
    }

    case 'take': {
      if (order.status !== 'ready' || order.handover.kind !== 'delivery') return err(invalid(order, command));
      if (order.taken?.memberId === command.memberId) return ok({ order, effects: [] });
      return ok({
        order: { ...order, taken: { memberId: command.memberId, at: now }, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.taken' }],
      });
    }

    case 'handOver': {
      if (order.status !== 'ready') return err(invalid(order, command));
      return ok({
        order: { ...order, status: 'handedOver', handedOverAt: now, closedAt: now, version: bump(order) },
        effects: [{ kind: 'log', type: 'order.handed_over' }],
      });
    }

    case 'autoClose': {
      if (order.status !== 'placed' && order.status !== 'ready') return err(invalid(order, command));
      return ok({
        order: {
          ...order,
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
        ...withoutExpiry(order),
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
      const effects: OrderEffect[] = [
        { kind: 'restoreStock', items: heldStock(order.lines) },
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
      return ok(becomeReadyIfNothingToPrepare(updated, now, effects));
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
      ...withoutExpiry(order),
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

function setTicket(
  tickets: readonly StationTicket[],
  stationId: StationId,
  ticket: StationTicket,
): readonly StationTicket[] {
  return tickets.map((candidate) => (candidate.stationId === stationId ? ticket : candidate));
}

/**
 * A payment that settles an unpaid delivery at the table marks it delivered by itself: the order is ready, a member
 * has taken it, and this payment made it paid.
 */
export function handsOverOnPayment(
  order: Pick<Order, 'status' | 'handover' | 'taken'>,
  before: { readonly paymentState: PaymentState },
  after: { readonly paymentState: PaymentState },
): boolean {
  return (
    order.status === 'ready' &&
    order.handover.kind === 'delivery' &&
    order.taken !== undefined &&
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
): Action | undefined {
  const everyday = allowedAuthorities(order, command, context).includes('member');
  switch (command.kind) {
    case 'settlePayment':
    case 'expire':
    case 'autoClose':
      return undefined;
    case 'markTicketReady':
      return 'order.markTicketReady';
    case 'undoTicketReady':
      return 'order.undoTicketReady';
    case 'take':
      return 'order.take';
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
