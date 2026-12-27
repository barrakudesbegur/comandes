import {
  actionForOrderCommand,
  allowedAuthorities,
  applyOrderCommand,
  cents,
  collectorOf,
  countedLineName,
  HOLD_REMINDER_MS,
  isLineHandedOver,
  isLineReady,
  isOnHold,
  latest,
  lineStage,
  stationTickets,
  maxCents,
  orderLineName,
  waitingPickups,
  orderMoney,
  planIdCheckFailure,
  planRefund,
  REFUND_ROUTES,
  refundNeededWithout,
  releasesOnPayment,
  sumCents,
  ZERO_CENTS,
  type ApprovalAction,
  type Cents,
  type DeliveryDestination,
  type GiveAwayReason,
  type LineId,
  type LineName,
  type LineStage,
  type LineRemovalReason,
  type MemberId,
  type Order as DomainOrder,
  type OrderActor,
  type OrderCommand,
  type PaymentProvider,
  type StationId,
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
export function alcoholLines(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return linesLeft(order).filter((line) => line.alcohol);
}

// Parts (ADR 0010) ----------------------------------------------------------------------------------------------------

/** Still to hand over: active, and not handed over yet (on its own or with the whole order). */
export function isLeft(order: Pick<Order, 'status'>, line: OrderLine): boolean {
  return isActive(line) && !isLineHandedOver(order, line);
}

/** What's still to hand over. The order stays open while there's some. */
export function linesLeft(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return order.lines.filter((line) => isLeft(order, line));
}

/** Ready and not handed over: what a member can bring, or a customer collect, now. */
export function linesToBring(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return linesLeft(order).filter(isLineReady);
}

/** Part of it is in the customer's hands already, and the rest is still to come. */
export function partlyHandedOver(order: Pick<Order, 'status' | 'lines'>): boolean {
  return (
    (order.status === 'placed' || order.status === 'ready') &&
    order.lines.some((line) => isActive(line) && line.handedOver !== undefined)
  );
}

/** Only part of what's left is ready: bringing it now leaves the rest for later. */
export function onlyPartReady(order: Pick<Order, 'status' | 'lines'>): boolean {
  const ready = linesToBring(order).length;
  return ready > 0 && ready < linesLeft(order).length;
}

/** Where one line is: handed over, on its way with a member («De camí», ADR 0012), ready, or being prepared. */
export type LineProgress = LineStage;

/** A removed line counts as where it was left: the screens tag it as removed anyway. */
export function lineProgress(order: Pick<Order, 'status'>, line: OrderLine): LineProgress {
  return lineStage(order, line) ?? (isLineReady(line) ? 'ready' : 'preparing');
}

/** Ready, not handed over, and nobody carries it: what «M'ho emporto» takes (ADR 0012, the domain's `linesToTake`). */
export function linesNobodyCarries(order: Pick<Order, 'status' | 'lines'>): readonly OrderLine[] {
  return linesToBring(order).filter((line) => line.taken === undefined);
}

/** What this member carries of it: ready, not handed over, taken by them (the domain's `linesTakenBy`). */
export function linesICarry(
  order: Pick<Order, 'status' | 'lines'>,
  memberId: MemberId | undefined,
): readonly OrderLine[] {
  if (memberId === undefined) return [];
  return linesToBring(order).filter((line) => line.taken?.memberId === memberId);
}

/** Who else carries part of it, each once, in the order they took it. */
export function otherCarriers(order: Pick<Order, 'status' | 'lines'>, memberId: MemberId | undefined): MemberId[] {
  const carriers: MemberId[] = [];
  const taken = linesToBring(order)
    .flatMap((line) => (line.taken === undefined || line.taken.memberId === memberId ? [] : [line.taken]))
    .sort((a, b) => a.at.localeCompare(b.at));
  for (const mark of taken) if (!carriers.includes(mark.memberId)) carriers.push(mark.memberId);
  return carriers;
}

/** What a line is called (ADR 0011): its line name, and the picks the name doesn't say («Fanta Taronja»). */
export function namedLine(line: OrderLine): { readonly lineName: LineName; readonly otherPicks: readonly string[] } {
  return orderLineName(line);
}

/** One of it: «Estrella», «Combinat de rom», or a custom amount's description. */
export function lineName(line: OrderLine): string {
  return namedLine(line).lineName.one;
}

/** With its count, the way a line reads: «Estrella», «2 Estrelles», «2 × Patates xips». */
export function lineTitle(line: OrderLine, quantity: number = line.quantity): string {
  return countedLineName(quantity, namedLine(line).lineName);
}

/**
 * What goes under its name: the picks the name doesn't say, then the price label it was sold at (ADR 0013), «Fanta
 * Taronja · Des de la Quina 3». Empty when there's neither.
 */
export function lineDetail(line: OrderLine): string {
  return lineExtras(line).join(' · ');
}

/** The other picks and the price label, in that order. */
export function lineExtras(line: OrderLine): readonly string[] {
  const label = line.kind === 'menuEntry' ? line.priceLabel : undefined;
  return [...namedLine(line).otherPicks, ...(label === undefined ? [] : [label])];
}

/** «2 Estrelles · Aigua»: some lines (the active ones by default), one after another. */
export function lineSummary(order: Pick<Order, 'lines'>, lines: readonly OrderLine[] = activeLines(order)): string {
  return lines.map((line) => lineTitle(line)).join(' · ');
}

// Where it goes -------------------------------------------------------------------------------------------------------

/** Where a member can bring something: a table (with its label as the order kept it), or a place in words. */
export type Spot =
  | { readonly kind: 'table'; readonly tableId: TableId; readonly label: string }
  | { readonly kind: 'place'; readonly place: string };

/** Where an order goes. A pickup may say where the customer will be (`spot`, ADR 0014), to bring it if they don't come. */
export type Destination = Spot | { readonly kind: 'pickup'; readonly spot?: Spot } | { readonly kind: 'onTheSpot' };

type HandoverDestination = Extract<Order['handover'], { kind: 'delivery' }>['destination'];

function spotOf(destination: HandoverDestination): Spot {
  return destination.kind === 'table'
    ? { kind: 'table', tableId: destination.tableId, label: destination.tableLabel }
    : { kind: 'place', place: destination.place };
}

export function destinationOf(order: Pick<Order, 'handover'>): Destination {
  const { handover } = order;
  switch (handover.kind) {
    case 'onTheSpot':
      return { kind: 'onTheSpot' };
    case 'pickup':
      return handover.destination === undefined
        ? { kind: 'pickup' }
        : { kind: 'pickup', spot: spotOf(handover.destination) };
    case 'delivery':
      return spotOf(handover.destination);
  }
}

/** Where a pickup's customer said they'd be (ADR 0014). Undefined for other orders, or a pickup that didn't say. */
export function pickupSpot(order: Pick<Order, 'handover'>): Spot | undefined {
  return order.handover.kind === 'pickup' && order.handover.destination !== undefined
    ? spotOf(order.handover.destination)
    : undefined;
}

/** A pickup a member brought instead (ADR 0014): a delivery now, «Era per recollir». */
export function wasPickup(order: Pick<Order, 'handover'>): boolean {
  return order.handover.kind === 'delivery' && order.handover.fromPickup !== undefined;
}

/** An open pickup: «Portar-la» can turn it into a delivery (ADR 0014), before it's ready or after it waited. */
export function canBring(order: Pick<Order, 'status' | 'handover'>): boolean {
  return order.handover.kind === 'pickup' && (order.status === 'placed' || order.status === 'ready');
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
    const found = destinationOf(orderOf(item));
    // Pickups are one group, whoever said where they'd be.
    const destination: Destination = found.kind === 'pickup' ? { kind: 'pickup' } : found;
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

/** Which orders show. How they're arranged (by table, by status…) is «Ordena i agrupa» (arrange.ts), apart. */
export type OrderFilter = 'all' | 'mine' | 'unpaid' | 'closed';

export const ORDER_FILTERS: readonly OrderFilter[] = ['all', 'mine', 'unpaid', 'closed'];

/** Done with: handed over, cancelled or expired. «Tancades» lists them, so a manager can still refund one. */
export function isClosed(order: Pick<Order, 'status'>): boolean {
  return order.status === 'handedOver' || order.status === 'cancelled' || order.status === 'expired';
}

/** «Meves»: orders I placed or I'm bringing part of. */
export function isMine(order: Pick<Order, 'placedBy' | 'status' | 'lines'>, memberId: MemberId | undefined): boolean {
  if (memberId === undefined) return false;
  return order.placedBy?.memberId === memberId || linesICarry(order, memberId).length > 0;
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

/** An open delivery with some part ready, on hold or not. */
function hasReadyPart(order: Pick<Order, 'status' | 'handover' | 'lines'>): boolean {
  return (
    (order.status === 'ready' || order.status === 'placed') &&
    order.handover.kind === 'delivery' &&
    linesToBring(order).length > 0
  );
}

/**
 * A delivery with something ready to bring: the whole order, or the part that's ready while the rest is prepared. Not
 * while it's on hold (ADR 0018): its ready part (a bingo card) goes with whoever collects it («Porta-li: …»).
 */
export function isReadyDelivery(order: Pick<Order, 'status' | 'handover' | 'lines' | 'hold'>): boolean {
  return hasReadyPart(order) && !isOnHold(order);
}

export interface Assignment {
  readonly memberId: MemberId;
  readonly tableIds: readonly TableId[];
}

export interface DeliveryBoard {
  /** The ones I carry some of («Les que portes»), oldest ready first. */
  readonly carrying: readonly Order[];
  /**
   * Ready deliveries to my assigned tables, by table, with what's ready that I don't carry: lines nobody carries (to
   * take), or else what other members carry («La porta Pau»). Empty when I have none.
   */
  readonly mine: readonly Group<Order>[];
  /** Everything else that's ready, by destination, the same way. */
  readonly others: readonly Group<Order>[];
  /** My assigned tables, by label (for «Tens assignades la 10, 11 i 🌵»). */
  readonly myTables: readonly TableId[];
  /** Deliveries with ready lines nobody carries, announced to me: my tables, plus tables nobody has and places. */
  readonly announced: number;
}

/** Since when what's to bring has been ready: the latest of its lines, or the order's. */
function readyTime(order: Pick<Order, 'readyAt' | 'placedAt' | 'createdAt' | 'status' | 'lines'>): string {
  return latest(linesToBring(order).map((line) => line.readyAt)) ?? order.readyAt ?? placedTime(order);
}

/**
 * Per portar (screens.md › Per portar; ADR 0012): ready deliveries grouped by table, my assigned tables first and then
 * the others; what I carry on top. Two members can carry different parts of one order, so an order I carry part of
 * also shows below while some of it is ready and nobody carries it.
 */
export function deliveryBoard(
  orders: readonly Order[],
  memberId: MemberId | undefined,
  assignments: readonly Assignment[],
): DeliveryBoard {
  const ready = orders.filter(isReadyDelivery).sort((a, b) => readyTime(a).localeCompare(readyTime(b)));
  const mineTables = new Set(assignments.find((entry) => entry.memberId === memberId)?.tableIds ?? []);
  const assignedToAnyone = new Set(assignments.flatMap((entry) => entry.tableIds));
  // What I have in hand stays mine to hand over, even if the rest was put on hold meanwhile.
  const carrying = orders
    .filter((order) => hasReadyPart(order) && linesICarry(order, memberId).length > 0)
    .sort((a, b) => readyTime(a).localeCompare(readyTime(b)));
  // What's ready and not mine: to take, or carried by someone else.
  const rest = ready.filter((order) => linesToBring(order).length > linesICarry(order, memberId).length);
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
    announced: rest.filter((order) => linesNobodyCarries(order).length > 0 && announcedToMe(order)).length,
  };
}

// Per portar: pickups nobody came for (ADR 0014) --------------------------------------------------------------------

/**
 * «Ningú l'ha vinguda a buscar»: open pickups whose ready part has waited at the bar for the domain's
 * `PICKUP_WAIT_BEFORE_BRINGING_MS` (5 minutes) and that say where the customer is, longest waiting first. «Portar-la»
 * brings each one there. Those with nowhere to go stay at the bar; their detail asks «On és?». One on hold is
 * collected first (ADR 0018), with its ready part: it isn't here.
 */
export function pickupsToBring<O extends Order>(orders: readonly O[], nowMs: number): readonly O[] {
  return waitingPickups(orders, new Date(nowMs).toISOString()).filter(
    (order) => pickupSpot(order) !== undefined && !isOnHold(order),
  );
}

// Per cobrar: orders on hold (ADR 0018) -------------------------------------------------------------------------------

/** Where the customer of an order on hold is: its delivery's destination, or what a pickup said. Undefined at the bar. */
export function collectSpot(order: Pick<Order, 'handover'>): Spot | undefined {
  const destination = destinationOf(order);
  return destination.kind === 'table' || destination.kind === 'place' ? destination : pickupSpot(order);
}

/** What's ready of an order on hold (a bingo card), to give when collecting: «Porta-li: 2 Cartrons normals». */
export function linesToGiveOnCollect(order: Pick<Order, 'status' | 'lines' | 'hold'>): readonly string[] {
  return isOnHold(order) ? linesNobodyCarries(order).map((line) => lineTitle(line)) : [];
}

/**
 * Whether «Cobrar abans de preparar» applies (the domain's rule for `hold`): placed, still owing, with something to
 * prepare, and not on the spot, whose member is waiting for it.
 */
export function canHold(order: Pick<Order, 'status' | 'hold' | 'handover' | 'lines' | 'money'>): boolean {
  return (
    order.status === 'placed' &&
    !isOnHold(order) &&
    order.handover.kind !== 'onTheSpot' &&
    order.money.balanceCents > 0 &&
    linesLeft(order).some((line) => !isLineReady(line))
  );
}

/** Whether «Canviar destí» applies: an open pickup or delivery. */
export function canChangeHandover(order: Pick<Order, 'status' | 'handover'>): boolean {
  return (order.status === 'placed' || order.status === 'ready') && order.handover.kind !== 'onTheSpot';
}

/** An order on hold waits long when nobody is on the way after the domain's `HOLD_REMINDER_MS` (4 minutes). */
export function waitsToBeCollected(order: Pick<Order, 'status' | 'hold'>, nowMs: number): boolean {
  const { hold } = order;
  if (!isOnHold(order) || hold === undefined) return false;
  if (collectorOf(order, new Date(nowMs).toISOString()) !== undefined) return false;
  return nowMs - Date.parse(hold.at) >= HOLD_REMINDER_MS;
}

export interface CollectBoard {
  /** The ones I said I'd go for. */
  readonly going: readonly Order[];
  /** Nobody is on the way: my tables first, then the longest waiting. */
  readonly waiting: readonly Order[];
  /** Another member is on the way. */
  readonly taken: readonly Order[];
  /** Of the ones waiting, those told to me: my tables, tables nobody has, and places. */
  readonly announced: number;
}

/**
 * «Cobrar abans de preparar» (ADR 0018): orders on hold whose customer is somewhere on the floor, for whoever walks
 * around with the datàfon. A pickup that doesn't say where is the bar's: its customer comes.
 */
export function collectBoard(
  orders: readonly Order[],
  memberId: MemberId | undefined,
  assignments: readonly Assignment[],
  nowMs: number,
): CollectBoard {
  const now = new Date(nowMs).toISOString();
  const held = orders
    .filter((order) => isOnHold(order) && collectSpot(order) !== undefined)
    .sort((a, b) => (a.hold?.at ?? '').localeCompare(b.hold?.at ?? ''));
  const mineTables = new Set(assignments.find((entry) => entry.memberId === memberId)?.tableIds ?? []);
  const assignedToAnyone = new Set(assignments.flatMap((entry) => entry.tableIds));
  const tableOf = (order: Order): TableId | undefined => {
    const spot = collectSpot(order);
    return spot?.kind === 'table' ? spot.tableId : undefined;
  };
  const atMine = (order: Order): boolean => {
    const tableId = tableOf(order);
    return tableId !== undefined && mineTables.has(tableId);
  };
  const waiting = held.filter((order) => collectorOf(order, now) === undefined);
  return {
    going: held.filter((order) => memberId !== undefined && collectorOf(order, now)?.memberId === memberId),
    waiting: [...waiting.filter(atMine), ...waiting.filter((order) => !atMine(order))],
    taken: held.filter((order) => {
      const collector = collectorOf(order, now);
      return collector !== undefined && collector.memberId !== memberId;
    }),
    announced: waiting.filter((order) => {
      const tableId = tableOf(order);
      return tableId === undefined || mineTables.has(tableId) || !assignedToAnyone.has(tableId);
    }).length,
  };
}

/** The tab bar's counts: my open orders, and what's for me in Per portar (what I carry plus what's announced to me). */
export function badgeCounts(
  orders: readonly Order[],
  memberId: MemberId | undefined,
  assignments: readonly Assignment[],
  nowMs: number = Date.now(),
): { readonly comandes: number; readonly perPortar: number } {
  const board = deliveryBoard(orders, memberId, assignments);
  const collect = collectBoard(orders, memberId, assignments, nowMs);
  return {
    comandes: orders.filter((order) => isMine(order, memberId)).length,
    perPortar:
      board.carrying.length +
      board.announced +
      pickupsToBring(orders, nowMs).length +
      collect.going.length +
      collect.announced,
  };
}

// Handover and the age check ------------------------------------------------------------------------------------------

export interface RefundRouteTotal {
  readonly route: RefundRoute;
  readonly amountCents: Cents;
}

/**
 * The order the ways back are listed in: the cash first (the member hands it over now), then the cards, then the
 * datàfon. A record, so a route added to the domain fails the typecheck here instead of being dropped.
 */
const ROUTE_RANK: Readonly<Record<RefundRoute, number>> = {
  cashBox: 0,
  stripe: 1,
  paycomet: 2,
  redsys: 3,
  externalTerminal: 4,
};
const ROUTE_ORDER: readonly RefundRoute[] = [...REFUND_ROUTES].sort((a, b) => ROUTE_RANK[a] - ROUTE_RANK[b]);

/** Refund allocations added up by how the money goes back (a cash box, Stripe, a bank, the external terminal). */
export function refundRoutes(
  allocations: readonly Pick<RefundAllocation, 'route' | 'amountCents'>[],
): RefundRouteTotal[] {
  const totals = new Map<RefundRoute, Cents>();
  for (const allocation of allocations) {
    totals.set(allocation.route, cents((totals.get(allocation.route) ?? 0) + allocation.amountCents));
  }
  return ROUTE_ORDER.flatMap((route) => {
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

/** Who took a payment on the customer's phone (ADR 0015): absent means Stripe. Nobody for the other methods. */
export function phoneProvider(payment: Payment): PaymentProvider | undefined {
  return payment.method === 'customerPhone' ? (payment.provider ?? 'stripe') : undefined;
}

/**
 * A bank's reference for a payment it took, to look it up in its panel: PAYCOMET's `order`, or Redsys's order number
 * (ADR 0017).
 */
export function bankReference(payment: Payment): string | undefined {
  if (payment.method !== 'customerPhone') return undefined;
  if (payment.provider === 'paycomet') return payment.paycometOrder;
  return payment.provider === 'redsys' ? payment.redsysOrder : undefined;
}

/**
 * The provider to name next to a payment on the customer's phone («Al mòbil del client 8,00 € · Redsys»), or
 * undefined to name none. A bank is always named. Stripe only while another provider is around, set up for the
 * event (`eventProviders`, from `Event.onlinePayments.available`) or on this order, so an event on Stripe alone reads
 * as it always has.
 */
export function shownProvider(
  payment: Payment,
  order: Pick<Order, 'payments'>,
  eventProviders: readonly PaymentProvider[] | undefined,
): PaymentProvider | undefined {
  const provider = phoneProvider(payment);
  if (provider !== 'stripe') return provider;
  const around = new Set<PaymentProvider>(eventProviders);
  for (const other of order.payments) {
    const used = phoneProvider(other);
    if (used !== undefined) around.add(used);
  }
  return [...around].some((candidate) => candidate !== 'stripe') ? 'stripe' : undefined;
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
export function idCheckOutcome(order: Order, among?: readonly LineId[]): IdCheckOutcome | undefined {
  const plan = planIdCheckFailure(order, order.payments, order.refunds, among);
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
  /** Something is picked to hand over. */
  readonly canHandOver: boolean;
  /** Charging too: it still owes money. */
  readonly owes: boolean;
  /** Handing these over leaves the rest of the order for later. */
  readonly partial: boolean;
  /**
   * The lines to name in the command. Left out only when it's everything left and all of it is ready: without names the
   * server hands over just what's ready, so an order nobody marked «Llest» would be refused, and one half ready would
   * leave the rest behind.
   */
  readonly lineIds: readonly LineId[] | undefined;
}

/**
 * The lines a handover starts with picked (ADR 0010, 0012): what I carry; when I carry nothing, what's ready and nobody
 * carries; when others carry all of it, everything ready (the bar handing it over itself, say).
 */
export function defaultPick(order: Pick<Order, 'status' | 'lines'>, memberId?: MemberId): readonly LineId[] {
  const mine = linesICarry(order, memberId);
  if (mine.length > 0) return mine.map((line) => line.id);
  const free = linesNobodyCarries(order);
  return (free.length > 0 ? free : linesToBring(order)).map((line) => line.id);
}

/** The handover of `picked` (the lines the member carries): the no-under-18 notice when they hold alcohol. */
export function handoverPlan(order: Order, picked: readonly LineId[] = defaultPick(order)): HandoverPlan {
  const left = linesLeft(order);
  const chosen = new Set(picked);
  const handing = left.filter((line) => chosen.has(line.id));
  const alcohol = handing.filter((line) => line.alcohol);
  const open = order.status === 'placed' || order.status === 'ready';
  return {
    askId: alcohol.length > 0 && open,
    alcohol,
    idCheck: idCheckOutcome(order, picked),
    canHandOver: open && handing.length > 0,
    owes: owes(order),
    partial: handing.length > 0 && handing.length < left.length,
    lineIds:
      handing.length === left.length && linesToBring(order).length === left.length
        ? undefined
        : handing.map((line) => line.id),
  };
}

// Who may: when a manager's PIN is needed -------------------------------------------------------------------------

export type ManagedChange =
  | { readonly kind: 'removeLine'; readonly lineId: LineId; readonly reason: LineRemovalReason }
  | { readonly kind: 'giveAwayLine'; readonly lineId: LineId; readonly reason: GiveAwayReason }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'reject'; readonly reason: string };

export interface ChangeRule {
  /** Whether it's a manager's action here (paid, or ready). */
  readonly manager: boolean;
  /** The permission action, for `POST /approvals`. */
  readonly action: ApprovalAction | undefined;
  /** What goes back if it's done. */
  readonly refundCents: Cents;
}

function command(change: ManagedChange): OrderCommand {
  return change.kind === 'cancel' ? { kind: 'cancel' } : change;
}

/** Whether a member can still change the order's lines: removed or given away (not what's handed over already). */
export function canChangeLines(order: Pick<Order, 'status' | 'lines'>): boolean {
  return (order.status === 'placed' || order.status === 'ready') && linesLeft(order).length > 0;
}

/** The domain's rule for a change to this order: everyday work, or a manager's action, and what it refunds. */
export function changeRule(order: Order, change: ManagedChange): ChangeRule {
  const context = { payments: order.payments, refunds: order.refunds };
  const allowed = allowedAuthorities(order, command(change), context);
  const refundCents =
    change.kind === 'cancel' || change.kind === 'reject'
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
function bumped<T extends Pick<Order, 'version' | 'updatedAt'>>(order: T, now: Timestamp): T {
  return { ...order, version: order.version + 1, updatedAt: now };
}

/** A line with the marks the domain gave it (ready, handed over, taken), and nothing else changed. */
function withMarks(line: OrderLine, next: DomainOrder['lines'][number] | undefined): OrderLine {
  if (next === undefined) return line;
  const marks = {
    ...(next.readyAt === undefined ? {} : { readyAt: next.readyAt }),
    ...(next.handedOver === undefined ? {} : { handedOver: next.handedOver }),
    ...(next.taken === undefined ? {} : { taken: next.taken }),
  };
  if (line.kind === 'menuEntry') {
    const { readyAt: _readyAt, handedOver: _handedOver, taken: _taken, ...base } = line;
    return { ...base, ...marks };
  }
  const { readyAt: _readyAt, handedOver: _handedOver, taken: _taken, ...base } = line;
  return { ...base, ...marks };
}

/** The order as the domain's command left it: its status, times, taken mark, line marks and tickets. */
function fromDomain(order: Order, next: DomainOrder, now: Timestamp): Order {
  const byId = new Map(next.lines.map((line) => [line.id, line]));
  const {
    readyAt: _readyAt,
    handedOverAt: _handedOverAt,
    closedAt: _closedAt,
    taken: _taken,
    hold: _hold,
    releasedAt: _releasedAt,
    ...rest
  } = order;
  const lines = order.lines.map((line) => withMarks(line, byId.get(line.id)));
  return withMoney({
    ...bumped(rest, now),
    status: next.status,
    handover: next.handover,
    lines,
    tickets: stationTickets({ status: next.status, lines }).map((ticket) => ({
      ...ticket,
      lineIds: [...ticket.lineIds],
    })),
    ...(next.readyAt === undefined ? {} : { readyAt: next.readyAt }),
    ...(next.handedOverAt === undefined ? {} : { handedOverAt: next.handedOverAt }),
    ...(next.closedAt === undefined ? {} : { closedAt: next.closedAt }),
    ...(next.taken === undefined ? {} : { taken: next.taken }),
    ...(next.hold === undefined ? {} : { hold: next.hold }),
    ...(next.releasedAt === undefined ? {} : { releasedAt: next.releasedAt }),
  });
}

/**
 * A ticket, handover or hold command, applied by the domain's own rules (ADR 0010), so the app shows exactly what the API
 * will do: a part ready, a part handed over, the order ready or closed once its lines say so. Unchanged when the
 * domain refuses it (the server will say why).
 */
export function optimisticCommand(
  order: Order,
  command: Extract<
    OrderCommand,
    {
      kind:
        | 'markTicketReady'
        | 'undoTicketReady'
        | 'handOver'
        | 'take'
        | 'bring'
        | 'changeHandover'
        | 'hold'
        | 'goCollect'
        | 'release';
    }
  >,
  memberId: MemberId | undefined,
  now: Timestamp,
): Order {
  const actor: OrderActor =
    memberId === undefined ? { kind: 'system' } : { kind: 'member', memberId, managerAuthority: false };
  const result = applyOrderCommand(order, command, { now, actor, payments: order.payments, refunds: order.refunds });
  if (!result.ok || result.value.effects.length === 0) return order;
  return fromDomain(order, result.value.order, now);
}

/** «Lliurat», «Recollida»: `lineIds` (what the member carries), or everything ready. */
export function optimisticHandOver(
  order: Order,
  now: Timestamp,
  lineIds?: readonly LineId[],
  memberId?: MemberId,
): Order {
  return optimisticCommand(order, { kind: 'handOver', ...(lineIds === undefined ? {} : { lineIds }) }, memberId, now);
}

/** «Llest» on one station's ticket (or part of it), from any device. */
export function optimisticTicketReady(
  order: Order,
  stationId: StationId,
  now: Timestamp,
  lineIds?: readonly LineId[],
): Order {
  return optimisticCommand(
    order,
    { kind: 'markTicketReady', stationId, ...(lineIds === undefined ? {} : { lineIds }) },
    undefined,
    now,
  );
}

/** «Desfer» on one station's ticket. */
export function optimisticTicketUnready(
  order: Order,
  stationId: StationId,
  now: Timestamp,
  lineIds?: readonly LineId[],
): Order {
  return optimisticCommand(
    order,
    { kind: 'undoTicketReady', stationId, ...(lineIds === undefined ? {} : { lineIds }) },
    undefined,
    now,
  );
}

/**
 * «M'ho emporto» (ADR 0012), by the domain's rule: the ready lines nobody carries become mine; with none, what others
 * carry moves to me. The order's `taken` follows its lines.
 */
export function optimisticTake(order: Order, memberId: MemberId, now: Timestamp): Order {
  return optimisticCommand(order, { kind: 'take', memberId }, memberId, now);
}

/**
 * «Portar-la» (ADR 0014), by the domain's rule: the pickup becomes a delivery to `destination` (or where the customer
 * said they'd be), marked as brought by me, and what's ready goes with me at once.
 */
export function optimisticBring(
  order: Order,
  memberId: MemberId,
  now: Timestamp,
  destination?: DeliveryDestination,
): Order {
  return optimisticCommand(
    order,
    { kind: 'bring', memberId, take: true, ...(destination === undefined ? {} : { destination }) },
    memberId,
    now,
  );
}

/** «Cobrar abans» (ADR 0018): out of the stations' queues until it's paid or let through. */
export function optimisticHold(order: Order, memberId: MemberId | undefined, now: Timestamp): Order {
  return optimisticCommand(order, { kind: 'hold' }, memberId, now);
}

/** «Hi vaig»: I go to collect it. */
export function optimisticGoCollect(order: Order, memberId: MemberId, now: Timestamp): Order {
  return optimisticCommand(order, { kind: 'goCollect', memberId }, memberId, now);
}

/** «Preparar igualment»: its stations get it now, unpaid. */
export function optimisticRelease(order: Order, memberId: MemberId | undefined, now: Timestamp): Order {
  return optimisticCommand(order, { kind: 'release' }, memberId, now);
}

/** «Canviar destí»: to another table or place, or to collect at the bar. */
export function optimisticChangeHandover(
  order: Order,
  handover: Extract<OrderCommand, { kind: 'changeHandover' }>['handover'],
  memberId: MemberId | undefined,
  now: Timestamp,
): Order {
  return optimisticCommand(order, { kind: 'changeHandover', handover }, memberId, now);
}

/** An order on hold with nothing left to pay goes to its stations, as the API does with the same change. */
export function releasedOncePaid(order: Order, now: Timestamp): Order {
  if (!releasesOnPayment(order, order.money)) return order;
  const { hold: _hold, ...rest } = order;
  return { ...rest, releasedAt: now };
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
  return releasedOncePaid(withMoney({ ...bumped(order, now), lines }), now);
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
  return releasedOncePaid(withMoney({ ...bumped(order, now), lines }), now);
}

export function optimisticCancel(order: Order, reason: string | undefined, memberId: MemberId, now: Timestamp): Order {
  return withMoney({
    ...bumped(order, now),
    status: 'cancelled',
    closedAt: now,
    cancellation: { kind: 'cancelled', by: 'member', memberId, ...(reason === undefined ? {} : { reason }) },
  });
}

/** «Rebutjar»: cancelled by the bar, with the reason the customer sees. */
export function optimisticReject(order: Order, reason: string, memberId: MemberId, now: Timestamp): Order {
  return withMoney({
    ...bumped(order, now),
    status: 'cancelled',
    closedAt: now,
    cancellation: { kind: 'rejected', by: 'member', memberId, reason },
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
