import {
  ApprovalInput,
  BringInput,
  ChangeHandoverInput,
  GiveAwayInput,
  OrderReason,
  PaymentInput,
  PinInput,
  PROBLEMS,
  RefundInput,
  RemoveLineInput,
  StockAdjustInput,
  StockItemInput,
  StockItemPatch,
  LinesInput as LinesBody,
  TakeInput,
  toProblemBody,
} from '@comandes/contract';
import {
  adjustedCount,
  calculateChange,
  cents,
  handsOverOnPayment,
  isId,
  isOnHold,
  isWeakPin,
  newToken,
  planRefund,
  quinaVenueMap,
  refundAmountForLines,
  withStockAvailability,
  type Cents,
  type DeliveryDestination,
  type EventLogEntryType,
  type LineId,
  type MemberId,
  type ProblemCode,
  type RefundReason,
  type TableId,
} from '@comandes/domain';

import { apiBase, type Menu, type Order, type StockItem, type Tables } from '@/api';

import {
  changeRule,
  optimisticBring,
  optimisticCancel,
  optimisticChangeHandover,
  optimisticGiveAway,
  optimisticGoCollect,
  optimisticHandOver,
  optimisticHold,
  optimisticRelease,
  releasedOncePaid,
  optimisticTicketReady,
  optimisticTicketUnready,
  isMine,
  isReadyDelivery,
  optimisticRemoveLine,
  optimisticTake,
  withMoney,
  type ManagedChange,
} from '../model.ts';
import type { Assignments, VenueMap } from '../queries.ts';
import { refundableCents } from '../refund.ts';
import {
  activity,
  assignments,
  at,
  BAR,
  cashBoxes,
  event,
  EVENT_ID,
  fixtureId,
  LAIA,
  LIVE_CUSTOMERS,
  makeOrder,
  me,
  ONA,
  PAU,
  menu,
  orders as fixtureOrders,
  roster,
  setFixtureClock,
  stockItems as fixtureStockItems,
  table,
  CACTUS,
  unpaidOrders,
} from './fixtures.ts';

/**
 * A fake of the comandes API for dev builds, so the member app's orders screens run with no Worker: start Expo with
 * `EXPO_PUBLIC_FAKE_API=1` and sign in with «Entrada de prova». It answers the API's routes the member app uses (sign-in,
 * me, the event, its menu, venue and roster, orders and their commands, payments, cash boxes, «Fet al teu nom»,
 * approvals), and the member WebSocket, with the Quina's night from the mockups (fixtures.ts). Every answer has the
 * contract's shape, and the app checks it strictly like any other.
 *
 * The bar plays itself: every 25 s it marks the oldest placed order ready, and three new customer orders arrive, a
 * little apart, so the lists show arrivals. Any PIN approves except 0000, which is wrong.
 *
 * It patches the global `fetch` and `WebSocket` for the API's URLs only (Metro's own sockets go through). Release
 * builds never install it (install.ts).
 */

const now = (): string => new Date().toISOString();

interface State {
  readonly orders: Map<string, Order>;
  stockItems: StockItem[];
  seq: number;
  cashIn: number;
  cashOut: number;
  arrivals: number;
}

let state: State | undefined;

// The venue: the Quina's own map ------------------------------------------------------------------------------------

/**
 * The venue the fake serves is the Quina's own map (packages/domain › quina-venue.ts), the one production has, never a
 * copy: 25 tables A1–E5 in five long tables, and «Premis», «Escenari» and «Barra». Its tables take the fixtures' ids,
 * column by column (A1 is `tb001`, A2 `tb002`… E5 `tb025`), so the fixtures' orders land on them: a table past 25 goes
 * to the one 20 before it, and «🌵» to E1, by the stage. Each order's table label is the map's, so «taula C2» finds
 * them and a table's sheet reads as at the Quina.
 */
function venueMap(): VenueMap {
  let tablesMade = 0;
  let landmarksMade = 0;
  const { map } = quinaVenueMap(undefined, {
    table: () => table((tablesMade += 1)),
    landmark: () => fixtureId('landmark', (landmarksMade += 1)),
  });
  return { ...map, tables: [...map.tables], landmarks: [...map.landmarks], areas: [...map.areas], version: 3 };
}

function tables(): Tables {
  const map = venueMap();
  return {
    tables: map.tables.map(({ id, label }) => ({ id, label })),
    areas: [],
    version: map.version,
    map: {
      width: map.width,
      height: map.height,
      tables: map.tables.map(({ id, shape, x, y, width, height, rotation }) => ({
        id,
        shape,
        x,
        y,
        width,
        height,
        rotation,
      })),
      landmarks: map.landmarks,
      areas: [],
    },
  };
}

/** The Quina table a fixture's table becomes. */
function quinaTable(tableId: TableId): TableId {
  if (tableId === CACTUS) return table(21);
  const n = Number(tableId.slice(2));
  return Number.isInteger(n) && n > 25 ? table(n - 20) : tableId;
}

/** An order with its table (or the one its pickup's customer said) on the Quina map, by the map's label. */
function atQuina(order: Order): Order {
  const labels = new Map(venueMap().tables.map((candidate) => [candidate.id, candidate.label]));
  const moved = (destination: DeliveryDestination): DeliveryDestination => {
    if (destination.kind !== 'table') return destination;
    const tableId = quinaTable(destination.tableId);
    return { kind: 'table', tableId, tableLabel: labels.get(tableId) ?? destination.tableLabel };
  };
  const { handover } = order;
  if (handover.kind === 'delivery') {
    return { ...order, handover: { ...handover, destination: moved(handover.destination) } };
  }
  if (handover.kind === 'pickup' && handover.destination !== undefined) {
    return { ...order, handover: { ...handover, destination: moved(handover.destination) } };
  }
  return order;
}

/** The fixtures' assigned tables, on the Quina map. */
function quinaAssignments(): Assignments {
  return {
    assignments: assignments().assignments.map((assignment) => ({
      ...assignment,
      tableIds: [...new Set(assignment.tableIds.map(quinaTable))],
    })),
  };
}

/**
 * Earlier in the night: closed orders that are no longer on the bar view, for «Cercar» to find
 * (docs/plan-order-finder.md). The 2, collected at the bar 40 minutes ago, is the one the user couldn't find.
 */
function earlierOrders(): Order[] {
  const collected = makeOrder({
    n: 40,
    number: 2,
    status: 'handedOver',
    // A pickup whose customer said they'd be at table 12: it's in table 12's history too.
    where: { pickup: { table: table(12), label: '12' } },
    by: PAU,
    minutes: -48,
    customerName: 'Marta',
    lines: [{ entry: 'Cervesa', qty: 2 }, { entry: 'Aigua' }],
    payments: [{ method: 'cash', amount: 650, minutes: -48, by: PAU }],
  });
  const handedOver = { memberId: ONA, at: at(-40) };
  const rejected = makeOrder({
    n: 41,
    number: 5,
    status: 'placed',
    where: { table: table(3), label: '3' },
    minutes: -30,
    customerName: 'Pere',
    lines: [{ entry: 'Combinat', options: ['Gin', 'Tònica'] }],
  });
  return [
    {
      ...collected,
      lines: collected.lines.map((line) => ({ ...line, handedOver })),
      history: (collected.history ?? []).map((entry) =>
        entry.type === 'order.handed_over' ? { ...entry, at: handedOver.at, memberId: ONA } : entry,
      ),
      handedOverAt: handedOver.at,
      closedAt: handedOver.at,
      updatedAt: handedOver.at,
    },
    withMoney({
      ...rejected,
      status: 'cancelled',
      tickets: [],
      cancellation: { kind: 'rejected', by: 'member', memberId: LAIA, reason: "S'ha acabat la tònica" },
      history: [
        ...(rejected.history ?? []),
        { seq: rejected.seq + 1, type: 'order.cancelled', at: at(-27), memberId: LAIA },
      ],
      closedAt: at(-27),
      updatedAt: at(-27),
      seq: rejected.seq + 1,
    }),
  ];
}

function fresh(): State {
  setFixtureClock(Date.now() - 12 * 60_000);
  const orders = new Map<string, Order>(
    [...fixtureOrders(), ...unpaidOrders(), ...earlierOrders()].map((order) => [order.id, atQuina(order)]),
  );
  return { orders, stockItems: fixtureStockItems(), seq: 2000, cashIn: 650, cashOut: 0, arrivals: 0 };
}

function db(): State {
  state ??= fresh();
  return state;
}

// Answers -------------------------------------------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A problem+json answer, as the Worker encodes it. */
function problem(failure: { readonly code: ProblemCode } & Readonly<Record<string, unknown>>, instance?: string) {
  const { code, ...data } = failure;
  const definition = PROBLEMS[code];
  const error = { code, status: definition.status, message: definition.title, data };
  return new Response(JSON.stringify(toProblemBody(error, instance === undefined ? {} : { instance })), {
    status: definition.status,
    headers: { 'content-type': 'application/problem+json' },
  });
}

const notFound = (path: string): Response => problem({ code: 'notFound' }, path);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(order: Order, command: string, lineId?: LineId): Response {
  return problem({
    code: 'invalidTransition',
    orderId: order.id,
    orderStatus: order.status,
    command,
    ...(lineId === undefined ? {} : { lineId }),
  });
}

// The socket ------------------------------------------------------------------------------------------------------

const sockets = new Set<FakeLiveSocket>();

class FakeLiveSocket {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: string }) => void) | null = null;
  onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  private lastSeq = 0;

  constructor() {
    setTimeout(() => {
      this.readyState = 1;
      sockets.add(this);
      this.onopen?.({});
      const data = db();
      const open = [...data.orders.values()].filter((order) => order.status === 'placed' || order.status === 'ready');
      this.deliver({
        type: 'snapshot',
        seq: data.seq,
        at: now(),
        event: event(),
        menu: shownMenu(),
        orders: open,
        stockItems: data.stockItems,
      });
    }, 150);
  }

  deliver(message: { readonly seq: number } & Record<string, unknown>): void {
    if (this.readyState !== 1) return;
    const body = message['type'] === 'snapshot' ? message : { ...message, prevSeq: this.lastSeq };
    this.lastSeq = message.seq;
    this.onmessage?.({ data: JSON.stringify(body) });
  }

  send(data: string): void {
    if (data === 'ping') {
      setTimeout(() => {
        this.onmessage?.({ data: 'pong' });
      }, 20);
    }
  }

  close(code = 1000): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    sockets.delete(this);
    this.onclose?.({ code, reason: '' });
  }
}

/** Saves a changed order with the next `seq`, and tells every open socket. */
function save(order: Order, type: EventLogEntryType, memberId?: MemberId): Order {
  const data = db();
  data.seq += 1;
  const entry: NonNullable<Order['history']>[number] = {
    seq: data.seq,
    type,
    at: now(),
    ...(memberId === undefined ? {} : { memberId, identification: 'session' as const }),
  };
  const saved: Order = { ...order, seq: data.seq, updatedAt: now(), history: [...(order.history ?? []), entry] };
  data.orders.set(saved.id, saved);
  for (const socket of sockets) {
    socket.deliver({
      type: 'order.upserted',
      seq: data.seq,
      at: now(),
      order: saved,
      change: { type, ...(memberId === undefined ? {} : { memberId, identification: 'session' }) },
    });
  }
  return saved;
}

// Stock items -------------------------------------------------------------------------------------------------------

/** The menu as the API shows it: what the stock items say on each linked variant and option. */
function shownMenu(): Menu {
  const { stockItems } = db();
  const shown = menu();
  return {
    ...shown,
    entries: shown.entries.map((entry) =>
      withStockAvailability(entry, (id) => stockItems.find((item) => item.id === id)),
    ),
  };
}

/** Saves a changed stock item and tells every socket, with the menu entries it shows on. */
function saveStockItem(item: StockItem): StockItem {
  const data = db();
  const exists = data.stockItems.some((candidate) => candidate.id === item.id);
  data.stockItems = exists
    ? data.stockItems.map((candidate) => (candidate.id === item.id ? item : candidate))
    : [...data.stockItems, item].sort((a, b) => a.name.localeCompare(b.name, 'ca'));
  const deliver = (message: Record<string, unknown>): void => {
    data.seq += 1;
    for (const socket of sockets) socket.deliver({ ...message, seq: data.seq, at: now() });
  };
  deliver({ type: 'stock_item.updated', stockItem: item });
  for (const entry of shownMenu().entries) {
    const linked =
      entry.variants.some((variant) => variant.stockLink?.stockItemId === item.id) ||
      entry.optionGroups.some((group) => group.options.some((option) => option.stockLink?.stockItemId === item.id));
    if (linked) deliver({ type: 'menu.entry_updated', entry });
  }
  return item;
}

async function stockCommand(request: Request, method: string, rest: string): Promise<Response | undefined> {
  const data = db();
  if (method === 'GET' && rest === '/stock-items') return json({ items: data.stockItems });
  if (method === 'POST' && rest === '/stock-items') {
    const input = StockItemInput.safeParse(await body(request));
    if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
    const { name, remaining } = input.data;
    const item: StockItem = {
      id: fixtureId('stockItem', 100 + data.stockItems.length),
      name,
      ...(remaining === undefined ? {} : { remaining, initial: remaining }),
      version: 1,
      updatedAt: now(),
    };
    return json(saveStockItem(item), 201);
  }
  const one = /^\/stock-items\/([^/]+)(\/adjust)?$/u.exec(rest);
  const item = data.stockItems.find((candidate) => candidate.id === one?.[1]);
  if (one === null) return undefined;
  if (item === undefined) return notFound(rest);
  if (method === 'PATCH' && one[2] === undefined) {
    const input = StockItemPatch.safeParse(await body(request));
    if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
    const version = ifMatch(request);
    if (version === undefined) return problem({ code: 'preconditionRequired' });
    if (version !== item.version) return problem({ code: 'versionConflict', currentVersion: item.version });
    const { remaining: _remaining, ...rest } = item;
    const remaining = input.data.remaining === undefined ? item.remaining : (input.data.remaining ?? undefined);
    return json(
      saveStockItem({
        ...rest,
        name: input.data.name ?? item.name,
        ...(remaining === undefined ? {} : { remaining }),
        ...(item.initial === undefined && remaining !== undefined ? { initial: remaining } : {}),
        version: item.version + 1,
        updatedAt: now(),
      }),
    );
  }
  if (method === 'POST' && one[2] === '/adjust') {
    const input = StockAdjustInput.safeParse(await body(request));
    if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
    if (item.remaining === undefined) return problem({ code: 'conflict' });
    const remaining = adjustedCount(item.remaining, input.data.delta);
    return json(saveStockItem({ ...item, remaining, version: item.version + 1, updatedAt: now() }));
  }
  return undefined;
}

/** The bar marks the oldest placed order ready; now and then a customer orders. */
function playTheBar(): void {
  const data = db();
  if (data.arrivals < LIVE_CUSTOMERS.length && Math.random() < 0.6) {
    const spec = LIVE_CUSTOMERS[data.arrivals];
    data.arrivals += 1;
    if (spec !== undefined) {
      const order = atQuina(makeOrder({ ...spec, minutes: 12 + data.arrivals }));
      save({ ...order, placedAt: now(), createdAt: now() }, 'order.placed');
      return;
    }
  }
  const placed = [...data.orders.values()]
    .filter((order) => order.status === 'placed' && !isOnHold(order))
    .sort((a, b) => (a.placedAt ?? a.createdAt).localeCompare(b.placedAt ?? b.createdAt))[0];
  if (placed === undefined) return;
  // One station at a time, as a bar does: a part may be ready while the rest is still prepared (ADR 0010).
  const ticket = placed.tickets.find((candidate) => candidate.status === 'preparing');
  if (ticket === undefined) return;
  const ready = optimisticTicketReady(placed, ticket.stationId, now());
  save(ready, ready.status === 'ready' ? 'order.ready' : 'order.ticket_ready');
}

// Orders ------------------------------------------------------------------------------------------------------------

function ifMatch(request: Request): number | undefined {
  const value = request.headers.get('if-match');
  if (value === null) return undefined;
  const match = /^"?(\d+)"?$/u.exec(value);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** Refund records for an amount, newest payment first, as the API makes them. */
function refunds(order: Order, amountCents: Cents, reason: RefundReason, lineIds: readonly LineId[]): Order['refunds'] {
  const plan = planRefund(order.payments, order.refunds, amountCents);
  if (!plan.ok) return [];
  const data = db();
  return plan.value.map((allocation, index) => {
    if (allocation.route === 'cashBox') data.cashOut += allocation.amountCents;
    return {
      id: fixtureId('refund', data.seq * 10 + index),
      orderId: order.id,
      paymentId: allocation.paymentId,
      method: allocation.method,
      route: allocation.route,
      amountCents: allocation.amountCents,
      status: 'succeeded',
      lineIds: [...lineIds],
      reason,
      memberId: LAIA,
      ...(allocation.route === 'cashBox' ? { cashBoxId: fixtureId('cashBox', 1) } : {}),
      createdAt: now(),
      succeededAt: now(),
    };
  });
}

function guard(request: Request, order: Order, change: ManagedChange): Response | undefined {
  const version = ifMatch(request);
  if (version === undefined) return problem({ code: 'preconditionRequired' });
  if (version !== order.version) return problem({ code: 'versionConflict', currentVersion: order.version });
  const rule = changeRule(order, change);
  if (rule.manager && request.headers.get('comandes-approval') === null) {
    return problem({ code: 'approvalRequired', action: rule.action ?? 'order.cancelPaidOrReady' });
  }
  return undefined;
}

async function body(request: Request): Promise<unknown> {
  const text = await request.text();
  return text === '' ? undefined : JSON.parse(text);
}

async function orderCommand(request: Request, order: Order, command: string, lineId: string | undefined) {
  const live = order.status === 'placed' || order.status === 'ready';
  switch (command) {
    case 'bring': {
      // «Portar-la» (ADR 0014): to where the customer said, or the table or place sent; already brought, unchanged.
      const input = BringInput.safeParse((await body(request)) ?? {});
      if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
      if (order.handover.kind === 'delivery' && order.handover.fromPickup !== undefined) return json(order);
      let destination: DeliveryDestination | undefined;
      if (input.data.tableId !== undefined) {
        const { tableId } = input.data;
        const found = venueMap().tables.find((candidate) => candidate.id === tableId);
        if (found === undefined) return problem({ code: 'unknownTable', tableId });
        destination = { kind: 'table', tableId: found.id, tableLabel: found.label };
      } else if (input.data.place !== undefined) {
        destination = { kind: 'place', place: input.data.place };
      }
      if (order.handover.kind === 'pickup' && order.handover.destination === undefined && destination === undefined) {
        return problem({ code: 'validation', issues: [{ path: ['destination'], message: 'Where to bring it' }] });
      }
      const next = optimisticBring(order, LAIA, now(), destination);
      if (next === order) return invalid(order, 'bring');
      const brought = save(next, 'order.handover_changed', LAIA);
      return json(next.taken === undefined ? brought : save(brought, 'order.taken', LAIA));
    }
    case 'handover': {
      // «Canviar destí»: to a table or place, or to collect at the bar.
      const input = ChangeHandoverInput.safeParse(await body(request));
      if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
      const asked = input.data.handover;
      let destination: DeliveryDestination | undefined;
      if (asked.destination?.kind === 'table') {
        const { tableId } = asked.destination;
        const found = venueMap().tables.find((candidate) => candidate.id === tableId);
        if (found === undefined) return problem({ code: 'unknownTable', tableId });
        destination = { kind: 'table', tableId: found.id, tableLabel: found.label };
      } else if (asked.destination !== undefined) {
        destination = asked.destination;
      }
      if (order.handover.kind === 'onTheSpot') return invalid(order, 'changeHandover');
      const next = optimisticChangeHandover(
        order,
        destination === undefined
          ? { kind: 'pickup' }
          : asked.kind === 'pickup'
            ? { kind: 'pickup', destination }
            : { kind: 'delivery', destination },
        LAIA,
        now(),
      );
      return json(next === order ? order : save(next, 'order.handover_changed', LAIA));
    }
    // Collecting before preparing (ADR 0018). Each is harmless when it's so already.
    case 'hold': {
      if (isOnHold(order)) return json(order);
      const next = optimisticHold(order, LAIA, now());
      return next === order ? invalid(order, 'hold') : json(save(next, 'order.held', LAIA));
    }
    case 'go-collect': {
      if (!isOnHold(order)) return invalid(order, 'goCollect');
      const next = optimisticGoCollect(order, LAIA, now());
      return json(next === order ? order : save(next, 'order.hold_claimed', LAIA));
    }
    case 'release': {
      const next = optimisticRelease(order, LAIA, now());
      return json(next === order ? order : save(next, 'order.released', LAIA));
    }
    case 'hand-over': {
      const input = LinesBody.safeParse((await body(request)) ?? {});
      const lineIds = input.success ? input.data.lineIds : undefined;
      const next = optimisticHandOver(order, now(), lineIds, LAIA);
      if (next === order) return invalid(order, 'handOver');
      return json(save(next, next.status === 'handedOver' ? 'order.handed_over' : 'order.lines_handed_over', LAIA));
    }
    case 'cancel': {
      if (!live) return invalid(order, 'cancel');
      const denied = guard(request, order, { kind: 'cancel' });
      if (denied !== undefined) return denied;
      const input = OrderReason.safeParse((await body(request)) ?? {});
      const reason = input.success ? input.data.reason : undefined;
      const paid = order.money.paidCents;
      const cancelled = optimisticCancel(order, reason, LAIA, now());
      const back = paid > 0 ? refunds(order, cents(paid), 'orderCancelled', []) : [];
      return json(save(withMoney({ ...cancelled, refunds: [...order.refunds, ...back] }), 'order.cancelled', LAIA));
    }
    case 'remove':
    case 'give-away': {
      const line = order.lines.find((candidate) => candidate.id === lineId);
      if (!live || line === undefined || line.removed !== undefined) return invalid(order, 'removeLine');
      const raw = await body(request);
      const removal = RemoveLineInput.safeParse(raw);
      const gift = GiveAwayInput.safeParse(raw);
      let change: ManagedChange;
      let note: string | undefined;
      if (command === 'remove' && removal.success) {
        change = { kind: 'removeLine', lineId: line.id, reason: removal.data.reason };
        note = removal.data.note;
      } else if (command === 'give-away' && gift.success) {
        change = { kind: 'giveAwayLine', lineId: line.id, reason: gift.data.reason };
        note = gift.data.note;
      } else {
        return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
      }
      const idCheck = change.kind === 'removeLine' && change.reason === 'idCheckFailed';
      if (idCheck && !line.alcohol) return invalid(order, 'removeLine', line.id);
      const denied = idCheck
        ? ifMatch(request) === order.version
          ? undefined
          : problem({ code: 'versionConflict', currentVersion: order.version })
        : guard(request, order, change);
      if (denied !== undefined) return denied;
      const refundCents = changeRule(order, change).refundCents;
      const changed =
        change.kind === 'removeLine'
          ? optimisticRemoveLine(
              order,
              { lineId: line.id, reason: change.reason, ...(note === undefined ? {} : { note }) },
              LAIA,
              now(),
            )
          : optimisticGiveAway(
              order,
              { lineId: line.id, reason: change.reason, ...(note === undefined ? {} : { note }) },
              LAIA,
              now(),
            );
      const reason: RefundReason =
        change.kind === 'giveAwayLine'
          ? 'givenAway'
          : change.reason === 'idCheckFailed'
            ? 'idCheckFailed'
            : 'lineRemoved';
      const back = refundCents > 0 ? refunds(order, refundCents, reason, [line.id]) : [];
      const saved = save(
        withMoney({ ...changed, refunds: [...order.refunds, ...back] }),
        change.kind === 'removeLine' ? 'order.line_removed' : 'order.line_given_away',
        LAIA,
      );
      return json({ order: saved, refunds: back });
    }
    case 'payments': {
      const parsed = PaymentInput.safeParse(await body(request));
      if (!parsed.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
      const input = parsed.data;
      if (input.method === 'tapToPay') return problem({ code: 'featureDisabled', feature: 'tapToPay' });
      if (input.amountCents > order.money.balanceCents) {
        return problem({ code: 'amountTooHigh', balanceCents: order.money.balanceCents });
      }
      const data = db();
      const id = fixtureId('payment', data.seq + 1);
      const base = {
        id,
        orderId: order.id,
        amountCents: input.amountCents,
        status: 'succeeded' as const,
        createdAt: now(),
        succeededAt: now(),
      };
      const takenBy = { memberId: LAIA, deviceId: fixtureId('device', 1) };
      const tendered = input.method === 'cash' ? (input.tenderedCents ?? input.amountCents) : input.amountCents;
      const change = input.method === 'cash' ? calculateChange(input.amountCents, tendered) : undefined;
      const payment: Order['payments'][number] =
        input.method === 'cash'
          ? {
              ...base,
              method: 'cash',
              tenderedCents: tendered,
              changeCents: change?.changeCents ?? cents(0),
              cashBoxId: fixtureId('cashBox', 1),
              takenBy,
            }
          : { ...base, method: 'externalTerminal', takenBy };
      if (input.method === 'cash') data.cashIn += input.amountCents;
      const paid = withMoney({ ...order, version: order.version + 1, payments: [...order.payments, payment] });
      const settled = handsOverOnPayment(order, order, paid) ? optimisticHandOver(paid, now()) : paid;
      // An order on hold that's settled goes to its stations (ADR 0018).
      const released = releasedOncePaid(settled, now());
      save(settled, 'order.payment_updated', LAIA);
      if (released !== settled) save(released, 'order.released', LAIA);
      return json(
        {
          payment,
          ...(change === undefined ? {} : { change: { changeCents: change.changeCents, pieces: change.pieces } }),
        },
        201,
      );
    }
    case 'refunds': {
      const version = ifMatch(request);
      if (version === undefined) return problem({ code: 'preconditionRequired' });
      if (version !== order.version) return problem({ code: 'versionConflict', currentVersion: order.version });
      const parsed = RefundInput.safeParse(await body(request));
      if (!parsed.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
      const input = parsed.data;
      let amount: Cents;
      if (input.kind === 'lines') {
        const lines = refundAmountForLines(order, order.refunds, input.lineIds);
        if (!lines.ok) return problem({ code: 'validation', issues: [{ path: ['lineIds'], message: 'Bad lines' }] });
        amount = lines.value;
      } else {
        amount = input.amountCents;
      }
      const max = refundableCents(order);
      if (amount > max) return problem({ code: 'refundTooHigh', refundableCents: max });
      const back = refunds(order, amount, input.reason, input.kind === 'lines' ? input.lineIds : []);
      const saved = save(
        withMoney({ ...order, version: order.version + 1, refunds: [...order.refunds, ...back] }),
        'refund.created',
        LAIA,
      );
      return json({ order: saved, refunds: back }, 201);
    }
    default:
      return notFound(request.url);
  }
}

function listOrders(url: URL): Response {
  const values = (name: string): string[] =>
    [...url.searchParams.entries()]
      .filter(([key]) => key === name || key.startsWith(`${name}[`))
      .map(([, value]) => value);
  const statuses = values('status');
  const paymentStates = values('paymentState');
  const mine = url.searchParams.get('mine') === 'true';
  const updatedSince = url.searchParams.get('updatedSince');
  const items = [...db().orders.values()].filter(
    (order) =>
      (statuses.length === 0 || statuses.includes(order.status)) &&
      (paymentStates.length === 0 || paymentStates.includes(order.paymentState)) &&
      (!mine || isMine(order, LAIA)) &&
      (updatedSince === null || order.updatedAt > updatedSince),
  );
  return json({ items });
}

// Routing -------------------------------------------------------------------------------------------------------------

const random = (length: number): Uint8Array => Uint8Array.from({ length }, () => Math.floor(Math.random() * 256));

function session(transport: string): unknown {
  const profile = me();
  const times = {
    accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    member: profile.member,
    device: profile.device,
  };
  return transport === 'cookie'
    ? { transport: 'cookie', ...times }
    : {
        transport: 'bearer',
        accessToken: newToken('access', random),
        refreshToken: newToken('refresh', random),
        ...times,
      };
}

async function route(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^.*?\/v1(?=\/)/u, '');
  const method = request.method.toUpperCase();
  const data = db();

  if (method === 'POST' && path === '/auth/dev-session') {
    const input = await body(request);
    const transport = isRecord(input) ? input['transport'] : undefined;
    return json(session(typeof transport === 'string' ? transport : 'cookie'));
  }
  if (method === 'POST' && path === '/auth/refresh') return json(session('bearer'));
  if (method === 'POST' && path === '/auth/logout') return json(undefined, 204);
  if (method === 'GET' && path === '/auth/config') {
    return json({ issuer: 'https://example.cloudflareaccess.com', clientId: 'fake', reviewSignIn: false });
  }
  if (method === 'GET' && path === '/me') return json(me());
  if (method === 'PUT' && path === '/me/pin') {
    const input = PinInput.safeParse(await body(request));
    if (!input.success || isWeakPin(input.data.pin)) {
      return problem({ code: 'validation', issues: [{ path: ['pin'], message: 'Too easy' }] });
    }
    return json(undefined, 204);
  }
  if (method === 'PUT' && path === '/me/push-token') return json(undefined, 204);
  if (method === 'POST' && path === '/me/push-test') return json({ outcome: 'sent', provider: 'apns' }, 202);
  if (method === 'GET' && path === '/me/activity') return json({ items: activity() });
  if (method === 'POST' && path === '/stream-tickets') {
    return json(
      { ticket: newToken('streamTicket', random), expiresAt: new Date(Date.now() + 60_000).toISOString() },
      201,
    );
  }
  if (method === 'POST' && path === '/approvals') {
    const input = ApprovalInput.safeParse(await body(request));
    if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
    if (input.data.pin === '0000') return problem({ code: 'pinIncorrect', attemptsLeft: 4 });
    return json(
      {
        approval: newToken('approval', random),
        approverId: input.data.memberId,
        action: input.data.action,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      },
      201,
    );
  }

  const scoped = /^\/events\/([^/]+)(\/.*)?$/u.exec(path);
  if (scoped?.[1] !== EVENT_ID) return notFound(path);
  const rest = scoped[2] ?? '';
  if (rest.startsWith('/stock-items')) return (await stockCommand(request, method, rest)) ?? notFound(path);

  if (method === 'GET') {
    switch (rest) {
      case '':
      case '/settings':
        return json(event());
      case '/menu':
        return json(shownMenu());
      case '/tables':
        return json(tables());
      case '/venue-map':
        return json(venueMap(), 200, { etag: `"${String(venueMap().version)}"` });
      case '/assignments':
        return json(quinaAssignments());
      case '/roster':
        return json({ members: roster });
      case '/stations':
        return json({
          items: [
            {
              id: BAR,
              name: 'Barra',
              sortOrder: 1,
              prepares: true,
              cashBoxId: fixtureId('cashBox', 2),
              createdAt: at(-600),
            },
          ],
        });
      case '/cash-boxes':
        return json({ items: cashBoxes(data.cashIn, data.cashOut) });
      case '/orders':
        return listOrders(url);
      default:
        break;
    }
    const one = /^\/orders\/([^/]+)$/u.exec(rest);
    const order = one?.[1] === undefined ? undefined : data.orders.get(one[1]);
    return order === undefined ? notFound(path) : json(order);
  }

  if (method === 'POST' && rest === '/orders/take') {
    const input = TakeInput.safeParse(await body(request));
    if (!input.success) return problem({ code: 'validation', issues: [{ path: [], message: 'Bad body' }] });
    const picked = input.data.orderIds.flatMap((id) => {
      const order = data.orders.get(id);
      return order === undefined ? [] : [order];
    });
    if (picked.length !== input.data.orderIds.length) return notFound(path);
    const blocked = picked.find((order) => !isReadyDelivery(order));
    if (blocked !== undefined) return invalid(blocked, 'take');
    const taken = picked.map((order) => save(optimisticTake(order, LAIA, now()), 'order.taken', LAIA));
    return json({ orders: taken });
  }

  // «Llest» and «Desfer» on a station's ticket, from any device.
  const ticket = /^\/orders\/([^/]+)\/tickets\/([^/]+)\/(ready|unready)$/u.exec(rest);
  if (method === 'POST' && ticket !== null) {
    const [, orderId, stationId, verb] = ticket;
    const order = orderId !== undefined && isId('order', orderId) ? data.orders.get(orderId) : undefined;
    if (order === undefined || stationId === undefined || !isId('station', stationId)) return notFound(path);
    if (verb === 'unready') {
      const next = optimisticTicketUnready(order, stationId, now());
      return json(
        next === order
          ? order
          : save(next, next.status === order.status ? 'order.ticket_unready' : 'order.unready', LAIA),
      );
    }
    const input = LinesBody.safeParse((await body(request)) ?? {});
    const next = optimisticTicketReady(order, stationId, now(), input.success ? input.data.lineIds : undefined);
    return json(
      next === order ? order : save(next, next.status === order.status ? 'order.ticket_ready' : 'order.ready', LAIA),
    );
  }

  const command =
    /^\/orders\/([^/]+)\/(?:lines\/([^/]+)\/)?(bring|handover|hold|go-collect|release|hand-over|cancel|remove|give-away|payments|refunds)$/u.exec(
      rest,
    );
  if (method === 'POST' && command !== null) {
    const orderId = command[1];
    const order = orderId !== undefined && isId('order', orderId) ? data.orders.get(orderId) : undefined;
    if (order === undefined) return notFound(path);
    return orderCommand(request, order, command[3] ?? '', command[2]);
  }
  return notFound(path);
}

// Installing ----------------------------------------------------------------------------------------------------------

let installed = false;

export function installFakeApi(): void {
  if (installed) return;
  installed = true;
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(apiBase)) return realFetch(input, init);
    await new Promise((resolve) => setTimeout(resolve, 120 + Math.random() * 180));
    return route(new Request(url, init));
  };
  const RealWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = new Proxy(RealWebSocket, {
    construct(target, args: unknown[]) {
      const [url] = args;
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : '';
      if (href.includes('/v1/events/') && href.includes('/live')) return new FakeLiveSocket();
      const protocols = args[1];
      return typeof protocols === 'string' || Array.isArray(protocols)
        ? new target(href, typeof protocols === 'string' ? protocols : protocols.filter((p) => typeof p === 'string'))
        : new target(href);
    },
  });
  setInterval(playTheBar, 25_000);
}
