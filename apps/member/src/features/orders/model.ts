import {
  actionForOrderCommand,
  allowedAuthorities,
  cents,
  maxCents,
  orderMoney,
  planIdCheckFailure,
  planRefund,
  refundNeededWithout,
  sumCents,
  ZERO_CENTS,
  type Action,
  type Cents,
  type GiveAwayReason,
  type LineId,
  type LineRemovalReason,
  type MemberId,
  type OrderCommand,
  type RefundAllocation,
  type RefundRoute,
  type TableId,
  type Timestamp,
} from '@comandes/domain';

import type { Order } from '@/api';

/**
 * The orders feature's rules, free of React Native so they're unit tested (test/orders-model.test.ts): the list's
 * filters and groups, the Per portar board, what a handover with alcohol does when the ID check fails, when a manager's
 * PIN is needed, and the optimistic versions of each change. The money and permission rules themselves are the
 * domain's (`planIdCheckFailure`, `allowedAuthorities`, `orderMoney`), so the app predicts exactly what the API does.
 */

export type OrderLine = Order['lines'][number];
export type Payment = Order['payments'][number];
export type Refund = Order['refunds'][number];

// Lines -------------------------------------------------------------------------------------------------------------

/** Still on the order: not removed (a given-away line is still handed over). */
export function isActive(line: OrderLine): boolean {
  return line.removed === undefined;
}

export function activeLines(order: Pick<Order, 'lines'>): readonly OrderLine[] {
  return order.lines.filter(isActive);
}

/** The alcohol still to hand over: these need the ID check («Demana el DNI»). */
export function alcoholLines(order: Pick<Order, 'lines'>): readonly OrderLine[] {
  return activeLines(order).filter((line) => line.alcohol);
}

/** What a line is called on a list: «Cervesa», «Combinat», or a custom amount's description. */
export function lineName(line: OrderLine): string {
  return line.kind === 'menuEntry' ? line.productName : line.description;
}

/** Its variant and options, «Gin · Tònica». Empty when there are none. */
export function lineDetail(line: OrderLine): string {
  if (line.kind === 'customAmount') return '';
  const parts = [...(line.variantName === undefined ? [] : [line.variantName]), ...line.options.map((o) => o.name)];
  return parts.join(' · ');
}

/** «2 × Cervesa · Aigua»: the active lines, one after another. */
export function lineSummary(order: Pick<Order, 'lines'>): string {
  return activeLines(order)
    .map((line) => (line.quantity > 1 ? `${String(line.quantity)} × ${lineName(line)}` : lineName(line)))
    .join(' · ');
}

// Where it goes -------------------------------------------------------------------------------------------------------

export type Destination =
  | { readonly kind: 'table'; readonly tableId: TableId; readonly label: string }
  | { readonly kind: 'place'; readonly place: string }
  | { readonly kind: 'pickup' }
  | { readonly kind: 'onTheSpot' };

export function destinationOf(order: Pick<Order, 'handover'>): Destination {
  const { handover } = order;
  if (handover.kind !== 'delivery') return { kind: handover.kind };
  const { destination } = handover;
  return destination.kind === 'table'
    ? { kind: 'table', tableId: destination.tableId, label: destination.tableLabel }
    : { kind: 'place', place: destination.place };
}

export function destinationKey(destination: Destination): string {
  switch (destination.kind) {
    case 'table':
      return `table:${destination.tableId}`;
    case 'place':
      return `place:${destination.place.trim().toLocaleLowerCase('ca')}`;
    case 'pickup':
    case 'onTheSpot':
      return destination.kind;
  }
}

const INTEGER = /^\d+$/u;

/** Table labels in the order people expect: 2 before 10, numbers before words and emoji. */
export function compareLabels(a: string, b: string): number {
  const aNumber = INTEGER.test(a);
  const bNumber = INTEGER.test(b);
  if (aNumber && bNumber) return Number(a) - Number(b);
  if (aNumber !== bNumber) return aNumber ? -1 : 1;
  return a.localeCompare(b, 'ca');
}

const kindRank: Readonly<Record<Destination['kind'], number>> = { table: 0, place: 1, pickup: 2, onTheSpot: 3 };

/** Tables (by label), then places, then pickups, then on the spot. */
export function compareDestinations(a: Destination, b: Destination): number {
  if (a.kind !== b.kind) return kindRank[a.kind] - kindRank[b.kind];
  if (a.kind === 'table' && b.kind === 'table') return compareLabels(a.label, b.label);
  if (a.kind === 'place' && b.kind === 'place') return a.place.localeCompare(b.place, 'ca');
  return 0;
}

export interface Group<T> {
  readonly key: string;
  readonly destination: Destination;
  readonly items: readonly T[];
}

/** Groups by where each one goes, in `compareDestinations` order, keeping each group's items in their given order. */
export function groupByDestination<T>(items: readonly T[], orderOf: (item: T) => Pick<Order, 'handover'>): Group<T>[] {
  const groups = new Map<string, { destination: Destination; items: T[] }>();
  for (const item of items) {
    const destination = destinationOf(orderOf(item));
    const key = destinationKey(destination);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { destination, items: [item] });
    else group.items.push(item);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, destination: group.destination, items: group.items }))
    .sort((a, b) => compareDestinations(a.destination, b.destination));
}

// Comandes: the list --------------------------------------------------------------------------------------------------

export type OrderFilter = 'all' | 'mine' | 'unpaid' | 'byTable' | 'closed';

export const ORDER_FILTERS: readonly OrderFilter[] = ['all', 'mine', 'unpaid', 'byTable', 'closed'];

/** Done with: handed over, cancelled or expired. «Tancades» lists them, so a manager can still refund one. */
export function isClosed(order: Pick<Order, 'status'>): boolean {
  return order.status === 'handedOver' || order.status === 'cancelled' || order.status === 'expired';
}

/** «Meves»: orders I placed or I'm bringing. */
export function isMine(order: Pick<Order, 'placedBy' | 'taken'>, memberId: MemberId | undefined): boolean {
  if (memberId === undefined) return false;
  return order.placedBy?.memberId === memberId || order.taken?.memberId === memberId;
}

/** Something still to charge. */
export function owes(order: Pick<Order, 'money'>): boolean {
  return order.money.balanceCents > 0;
}

function placedTime(order: Pick<Order, 'placedAt' | 'createdAt'>): string {
  return order.placedAt ?? order.createdAt;
}

/**
 * The orders the list shows: the open ones, plus orders handed over that still owe money (they stay until someone
 * charges them), newest first, without duplicates.
 */
export function listedOrders(open: readonly Order[], owing: readonly Order[]): Order[] {
  const byId = new Map<string, Order>();
  for (const order of [...open, ...owing.filter((candidate) => candidate.status === 'handedOver' && owes(candidate))]) {
    const current = byId.get(order.id);
    if (current === undefined || order.seq > current.seq) byId.set(order.id, order);
  }
  return [...byId.values()].sort((a, b) => placedTime(b).localeCompare(placedTime(a)));
}

export function filterOrders(orders: readonly Order[], filter: OrderFilter, memberId: MemberId | undefined): Order[] {
  switch (filter) {
    case 'all':
    case 'byTable':
      return [...orders];
    case 'mine':
      return orders.filter((order) => isMine(order, memberId));
    case 'unpaid':
      return orders.filter(owes);
    case 'closed':
      return orders.filter(isClosed);
  }
}

// Per portar: the board -----------------------------------------------------------------------------------------------

export function isReadyDelivery(order: Pick<Order, 'status' | 'handover'>): boolean {
  return order.status === 'ready' && order.handover.kind === 'delivery';
}

export interface Assignment {
  readonly memberId: MemberId;
  readonly tableIds: readonly TableId[];
}

export interface DeliveryBoard {
  /** The ones I took («Les que portes»), oldest ready first. */
  readonly carrying: readonly Order[];
  /** Ready deliveries to my assigned tables, by table. Empty when I have none. */
  readonly mine: readonly Group<Order>[];
  /** Everything else that's ready to take, by destination. Those somebody else took have `taken`. */
  readonly others: readonly Group<Order>[];
  /** My assigned tables, by label (for «Tens assignades la 10, 11 i 🌵»). */
  readonly myTables: readonly TableId[];
  /** Untaken ready deliveries announced to me: my tables, plus tables nobody has and places. */
  readonly announced: number;
}

function readyTime(order: Pick<Order, 'readyAt' | 'placedAt' | 'createdAt'>): string {
  return order.readyAt ?? placedTime(order);
}

/**
 * Per portar (screens.md › Per portar): ready deliveries grouped by table, my assigned tables first and then the
 * others; the ones I took on top.
 */
export function deliveryBoard(
  orders: readonly Order[],
  memberId: MemberId | undefined,
  assignments: readonly Assignment[],
): DeliveryBoard {
  const ready = orders.filter(isReadyDelivery).sort((a, b) => readyTime(a).localeCompare(readyTime(b)));
  const mineTables = new Set(assignments.find((entry) => entry.memberId === memberId)?.tableIds ?? []);
  const assignedToAnyone = new Set(assignments.flatMap((entry) => entry.tableIds));
  const carrying = ready.filter((order) => memberId !== undefined && order.taken?.memberId === memberId);
  const rest = ready.filter((order) => !carrying.includes(order));
  const atMyTables = (order: Order): boolean => {
    const destination = destinationOf(order);
    return destination.kind === 'table' && mineTables.has(destination.tableId);
  };
  const announcedToMe = (order: Order): boolean => {
    const destination = destinationOf(order);
    if (destination.kind !== 'table') return true;
    return mineTables.has(destination.tableId) || !assignedToAnyone.has(destination.tableId);
  };
  const labels = new Map<TableId, string>();
  for (const order of ready) {
    const destination = destinationOf(order);
    if (destination.kind === 'table') labels.set(destination.tableId, destination.label);
  }
  return {
    carrying,
    mine: groupByDestination(rest.filter(atMyTables), (order) => order),
    others: groupByDestination(
      rest.filter((order) => !atMyTables(order)),
      (order) => order,
    ),
    myTables: [...mineTables],
    announced: rest.filter((order) => order.taken === undefined && announcedToMe(order)).length,
  };
}

/** The tab bar's counts: my open orders, and what's for me in Per portar (what I carry plus what's announced to me). */
export function badgeCounts(
  orders: readonly Order[],
  memberId: MemberId | undefined,
  assignments: readonly Assignment[],
): { readonly comandes: number; readonly perPortar: number } {
  const board = deliveryBoard(orders, memberId, assignments);
  return {
    comandes: orders.filter((order) => isMine(order, memberId)).length,
    perPortar: board.carrying.length + board.announced,
  };
}

// Handover and the age check ------------------------------------------------------------------------------------------

export interface RefundRouteTotal {
  readonly route: RefundRoute;
  readonly amountCents: Cents;
}

/** Refund allocations added up by how the money goes back (Stripe, a cash box, the external terminal). */
export function refundRoutes(
  allocations: readonly Pick<RefundAllocation, 'route' | 'amountCents'>[],
): RefundRouteTotal[] {
  const totals = new Map<RefundRoute, Cents>();
  for (const allocation of allocations) {
    totals.set(allocation.route, cents((totals.get(allocation.route) ?? 0) + allocation.amountCents));
  }
  const order: readonly RefundRoute[] = ['cashBox', 'stripe', 'externalTerminal'];
  return order.flatMap((route) => {
    const amountCents = totals.get(route);
    return amountCents === undefined ? [] : [{ route, amountCents }];
  });
}

/** How an amount would go back: by the methods it was paid with, newest payment first (the domain's `planRefund`). */
export function refundPlan(order: Order, amountCents: Cents): RefundRouteTotal[] {
  if (amountCents <= 0) return [];
  const plan = planRefund(order.payments, order.refunds, amountCents);
  return plan.ok ? refundRoutes(plan.value) : [];
}

export interface IdCheckOutcome {
  /** The alcohol lines «No ha passat el DNI» removes. */
  readonly lineIds: readonly LineId[];
  /** What those lines were worth. */
  readonly removedCents: Cents;
  /** What goes back, and how. */
  readonly refundCents: Cents;
  readonly refunds: readonly RefundRouteTotal[];
  /** What's left to hand over, and what it still owes. */
  readonly linesLeft: readonly OrderLine[];
  readonly dueAfterCents: Cents;
  readonly balanceAfterCents: Cents;
  /** Whether anything was paid before (to say «No estava pagada: no cal tornar res»). */
  readonly wasPaid: boolean;
}

/**
 * What «No ha passat el DNI» does (domain.md › Alcohol): the alcohol lines go, with `idCheckFailed`, no PIN needed;
 * what was paid for them goes back by the method it was paid with. Undefined when there's no alcohol to remove or the
 * order can't change any more.
 */
export function idCheckOutcome(order: Order): IdCheckOutcome | undefined {
  const plan = planIdCheckFailure(order, order.payments, order.refunds);
  if (!plan.ok || plan.value.lineIds.length === 0) return undefined;
  const removed = new Set<LineId>(plan.value.lineIds);
  const money = order.money;
  const dueAfterCents = maxCents(ZERO_CENTS, cents(money.dueCents - plan.value.removedCents));
  const paidAfter = cents(money.paidCents - plan.value.refundCents);
  return {
    lineIds: plan.value.lineIds,
    removedCents: plan.value.removedCents,
    refundCents: plan.value.refundCents,
    refunds: refundRoutes(plan.value.refunds),
    linesLeft: activeLines(order).filter((line) => !removed.has(line.id)),
    dueAfterCents,
    balanceAfterCents: maxCents(ZERO_CENTS, cents(dueAfterCents - paidAfter)),
    wasPaid: money.paidCents > 0,
  };
}

/** What a handover shows: whether to ask for ID, and what failing it would do. */
export interface HandoverPlan {
  readonly askId: boolean;
  readonly alcohol: readonly OrderLine[];
  readonly idCheck: IdCheckOutcome | undefined;
  /** Lliurar needs the order ready; a placed one waits for the bar. */
  readonly canHandOver: boolean;
  /** Charging first: it still owes money. */
  readonly owes: boolean;
}

export function handoverPlan(order: Order): HandoverPlan {
  const alcohol = alcoholLines(order);
  return {
    askId: alcohol.length > 0 && (order.status === 'placed' || order.status === 'ready'),
    alcohol,
    idCheck: idCheckOutcome(order),
    canHandOver: order.status === 'ready',
    owes: owes(order),
  };
}

// Who may: when a manager's PIN is needed -------------------------------------------------------------------------

export type ManagedChange =
  | { readonly kind: 'removeLine'; readonly lineId: LineId; readonly reason: LineRemovalReason }
  | { readonly kind: 'giveAwayLine'; readonly lineId: LineId; readonly reason: GiveAwayReason }
  | { readonly kind: 'cancel' };

export interface ChangeRule {
  /** Whether it's a manager's action here (paid, or ready). */
  readonly manager: boolean;
  /** The permission action, for `POST /approvals`. */
  readonly action: Action | undefined;
  /** What goes back if it's done. */
  readonly refundCents: Cents;
}

function command(change: ManagedChange): OrderCommand {
  return change.kind === 'cancel' ? { kind: 'cancel' } : change;
}

/** The domain's rule for a change to this order: everyday work, or a manager's action, and what it refunds. */
export function changeRule(order: Order, change: ManagedChange): ChangeRule {
  const context = { payments: order.payments, refunds: order.refunds };
  const allowed = allowedAuthorities(order, command(change), context);
  const refundCents =
    change.kind === 'cancel'
      ? maxCents(ZERO_CENTS, order.money.paidCents)
      : refundNeededWithout(order, context, change.lineId);
  return {
    manager: !allowed.includes('member'),
    action: actionForOrderCommand(order, command(change), context),
    refundCents,
  };
}

export interface Viewer {
  readonly memberId: MemberId | undefined;
  /** A manager of this event (or an admin). */
  readonly manager: boolean;
  /** A shared device: the acting member is picked, not verified, so manager actions always need a PIN. */
  readonly shared: boolean;
}

/** Whether to ask for a manager's PIN before doing it. A manager on their own phone is trusted. */
export function needsPin(rule: ChangeRule, viewer: Viewer): boolean {
  return rule.manager && (viewer.shared || !viewer.manager);
}

/** Who can approve on the pad: the event's managers who have a PIN. */
export function approvers<T extends { readonly manager: boolean; readonly hasPin: boolean }>(
  roster: readonly T[],
): T[] {
  return roster.filter((member) => member.manager && member.hasPin);
}

// Optimistic changes ------------------------------------------------------------------------------------------------

/** The order with its money worked out again by the domain's rule, after its lines or status changed. */
export function withMoney(order: Order): Order {
  const money = orderMoney(order, order.payments, order.refunds);
  return {
    ...order,
    paymentState: money.paymentState,
    refunded: money.refunded,
    money: {
      itemsCents: money.itemsCents,
      giveAwayCents: money.giveAwayCents,
      dueCents: money.dueCents,
      paidCents: money.paidCents,
      balanceCents: money.balanceCents,
      refundedCents: money.refundedCents,
      pendingCents: money.pendingCents,
      vat: [...money.vat],
    },
  };
}

/**
 * Each command bumps the order's version by one, so a change queued after this one sends the `If-Match` it will
 * have. `seq` stays: the server's answer (or the socket) has a newer one and replaces this guess.
 */
function bumped(order: Order, now: Timestamp): Order {
  return { ...order, version: order.version + 1, updatedAt: now };
}

export function optimisticHandOver(order: Order, now: Timestamp): Order {
  return { ...bumped(order, now), status: 'handedOver', handedOverAt: now };
}

export function optimisticTake(order: Order, memberId: MemberId, now: Timestamp): Order {
  return { ...bumped(order, now), taken: { memberId, at: now } };
}

export function optimisticRemoveLine(
  order: Order,
  change: { readonly lineId: LineId; readonly reason: LineRemovalReason; readonly note?: string },
  memberId: MemberId,
  now: Timestamp,
): Order {
  const removed = {
    reason: change.reason,
    memberId,
    at: now,
    ...(change.note === undefined ? {} : { note: change.note }),
  };
  const lines = order.lines.map((line) => (line.id === change.lineId ? { ...line, removed } : line));
  return withMoney({ ...bumped(order, now), lines });
}

export function optimisticGiveAway(
  order: Order,
  change: { readonly lineId: LineId; readonly reason: GiveAwayReason; readonly note?: string },
  memberId: MemberId,
  now: Timestamp,
): Order {
  const giveAway = {
    reason: change.reason,
    memberId,
    at: now,
    ...(change.note === undefined ? {} : { note: change.note }),
  };
  const lines = order.lines.map((line) => (line.id === change.lineId ? { ...line, giveAway } : line));
  return withMoney({ ...bumped(order, now), lines });
}

export function optimisticCancel(order: Order, reason: string | undefined, memberId: MemberId, now: Timestamp): Order {
  return withMoney({
    ...bumped(order, now),
    status: 'cancelled',
    closedAt: now,
    cancellation: { kind: 'cancelled', by: 'member', memberId, ...(reason === undefined ? {} : { reason }) },
  });
}

/** The sum of some lines, for «la comanda baixa 3,00 €». */
export function linesTotal(lines: readonly OrderLine[]): Cents {
  return sumCents(lines.map((line) => line.totalCents));
}

// Time --------------------------------------------------------------------------------------------------------------

function lastSunday(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
}

/** Europe/Madrid's offset from UTC at a moment, in minutes: CEST from the last Sunday of March to October's. */
export function madridOffsetMinutes(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const summer = ms >= lastSunday(year, 2) && ms < lastSunday(year, 9);
  return summer ? 120 : 60;
}

/**
 * «21:11», in the event's time zone (Europe/Madrid, the only one the contract allows). Worked out by hand, like
 * `formatEur`, so it doesn't depend on the device's ICU data.
 */
export function clockTime(iso: Timestamp): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const local = new Date(ms + madridOffsetMinutes(ms) * 60_000);
  return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
}

/** Whole minutes since a moment, never negative. */
export function minutesSince(iso: Timestamp, nowMs: number): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.floor((nowMs - ms) / 60_000));
}

export function readySince(order: Order): Timestamp {
  return readyTime(order);
}
