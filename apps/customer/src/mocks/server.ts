import {
  adjustedCount,
  allocateOrderNumber,
  cents,
  checkCustomerOrder,
  createIdFactory,
  type CustomerId,
  type CustomerToken,
  type DomainProblem,
  latestTaken,
  linesToBring,
  linesToHandOver,
  linkedStockItems,
  type MenuEntryId,
  newToken,
  orderLineName,
  priceOrder,
  restoreStockItems,
  stationTickets,
  type StockItem,
  type StockItemId,
  type StockItemQuantity,
  vatBreakdown,
  withStockAvailability,
} from '@comandes/domain';

import type {
  CustomerStreamEvent,
  Menu,
  MenuEntry,
  Order,
  OrderCreateBody,
  OrderCreated,
  PayLink,
  PublicEvent,
  PublicStreamEvent,
  Tables,
} from '../lib/api/index.ts';
import { EVENT_ID, mockEvent, mockId, mockMenu, mockStockItems, mockTables } from './data.ts';

/**
 * An in-memory comandes for `vite --mode mock` and the e2e tests: it prices and checks orders with the same domain
 * rules as the API, gives out numbers, and plays the bar (ready, on its way, handed over) on timers. A crowd of other
 * customers keeps the ready board moving. `window.__mock` drives it by hand; with `?mock=manual` the timers are off.
 *
 * The menu is kept as stored and shown through `withStockAvailability`, as the API does: orders take from the shared
 * stock items (Nestea, Red Bull) with `priceOrder`'s `stockItemOf`, cancelling gives back what they took, and every
 * entry whose «Esgotat» or «Queden N» changes goes out on the public stream.
 */

export type Problem =
  DomainProblem | { readonly code: 'notFound' } | { readonly code: 'versionConflict'; readonly currentVersion: number };

type Listener<E> = (event: E) => void;

const ids = createIdFactory({ now: () => Date.now(), randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)) });
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** The mock signs nothing: a customer proof only has to look like one (32 random bytes, base64url, no padding). */
const fakeCustomerProof = (): string =>
  btoa(String.fromCharCode(...random(32)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
const now = () => new Date().toISOString();

const STORAGE_KEY = 'comandes-mock';

interface Customer {
  readonly id: CustomerId;
  readonly token: CustomerToken;
}

interface State {
  seq: number;
  lastNumber: number | undefined;
  event: PublicEvent;
  menu: Menu;
  tables: Tables;
  stockItems: StockItem[];
  /** What each order took from the stock items, given back if it's cancelled. */
  taken: Record<string, StockItemQuantity[]>;
  orders: Order[];
  customers: Customer[];
  /** Other customers' pickup numbers, so the board has life. */
  crowdReady: number[];
  crowdPreparing: number[];
  payLinks: { token: string; orderId: string }[];
  idempotency: Record<string, OrderCreated>;
}

function freshState(): State {
  return {
    seq: 100,
    lastNumber: 38,
    event: mockEvent(),
    menu: mockMenu(),
    tables: mockTables(),
    stockItems: mockStockItems(),
    taken: {},
    orders: [],
    customers: [],
    crowdReady: [12, 15, 21, 27, 33],
    crowdPreparing: [34, 35, 36, 38],
    payLinks: [],
    idempotency: {},
  };
}

function load(): State {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    // Our own JSON from this tab's earlier page load; anything off starts afresh.
    if (raw !== null) {
      return { ...freshState(), ...(JSON.parse(raw) as Partial<State>), menu: mockMenu(), event: mockEvent() };
    }
  } catch {
    // Fall through.
  }
  return freshState();
}

export class MockServer {
  state: State = load();
  readonly manual =
    new URLSearchParams(location.search).get('mock') === 'manual' ||
    sessionStorage.getItem('comandes-mock-manual') === '1';
  readonly #public = new Set<Listener<PublicStreamEvent>>();
  readonly #customers = new Map<string, Set<Listener<CustomerStreamEvent>>>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    if (this.manual) sessionStorage.setItem('comandes-mock-manual', '1');
    this.#restoreMenuStock();
    if (!this.manual) {
      setInterval(() => {
        this.crowdReady();
      }, 9_000);
      setInterval(() => {
        this.crowdCollect();
      }, 14_000);
      for (const order of this.state.orders) this.#schedule(order);
    }
  }

  // Reads ------------------------------------------------------------------------------------------------------------

  readonly stockItemOf = (stockItemId: StockItemId): StockItem | undefined =>
    this.state.stockItems.find((item) => item.id === stockItemId);

  /** The menu as customers see it: each linked variant and option sold out, or «Queden N», from its stock item. */
  menu(): Menu {
    return { ...this.state.menu, entries: this.state.menu.entries.map((entry) => this.#shown(entry)) };
  }

  #shown(entry: MenuEntry): MenuEntry {
    return withStockAvailability(entry, this.stockItemOf);
  }

  customerByToken(token: string | undefined): Customer | undefined {
    return this.state.customers.find((customer) => customer.token === token);
  }

  ordersOf(customerId: string): Order[] {
    return this.state.orders.filter((order) => order.customerId === customerId);
  }

  order(orderId: string): Order | undefined {
    return this.state.orders.find((order) => order.id === orderId);
  }

  /** As the API: a pickup is ready while any part of it waits to be collected (ADR 0010). */
  readyBoard(): { ready: number[]; preparing: number[] } {
    const pickups = this.state.orders.filter(
      (order) =>
        order.handover.kind === 'pickup' &&
        order.number !== undefined &&
        (order.status === 'placed' || order.status === 'ready'),
    );
    const byTime = (a: Order, b: Order) => (a.readyAt ?? a.placedAt ?? '').localeCompare(b.readyAt ?? b.placedAt ?? '');
    const ours = (ready: boolean) =>
      pickups
        .filter((order) => linesToBring(order).length > 0 === ready)
        .sort(byTime)
        .flatMap((order) => (order.number === undefined ? [] : [order.number]));
    return {
      ready: [...this.state.crowdReady, ...ours(true)],
      preparing: [...this.state.crowdPreparing, ...ours(false)],
    };
  }

  // Streams ----------------------------------------------------------------------------------------------------------

  onPublic(listener: Listener<PublicStreamEvent>): () => void {
    this.#public.add(listener);
    listener({
      type: 'snapshot',
      seq: this.state.seq,
      at: now(),
      event: { status: this.state.event.status, customerOrdering: this.state.event.customerOrdering },
      readyBoard: this.readyBoard(),
      venueMapVersion: this.state.tables.version,
    });
    return () => this.#public.delete(listener);
  }

  onCustomer(customerId: string, listener: Listener<CustomerStreamEvent>): () => void {
    const set = this.#customers.get(customerId) ?? new Set();
    set.add(listener);
    this.#customers.set(customerId, set);
    listener({ type: 'snapshot', seq: this.state.seq, at: now(), orders: this.ordersOf(customerId) });
    return () => set.delete(listener);
  }

  #nextSeq(): number {
    this.state.seq += 1;
    return this.state.seq;
  }

  #emitPublic(event: PublicStreamEvent): void {
    for (const listener of this.#public) listener(event);
  }

  #emitEntry(entry: MenuEntry): void {
    this.#emitPublic({ type: 'menu.entry_updated', seq: this.#nextSeq(), at: now(), entry: this.#shown(entry) });
  }

  /**
   * Sets stock items' counts, and sends every entry linked to them whose view changed: a variant or option that sold
   * out, came back, or shows another «Queden N».
   */
  #setStockItems(counts: readonly { readonly stockItemId: StockItemId; readonly after: number }[]): void {
    if (counts.length === 0) return;
    const touched = new Set(counts.map((count) => count.stockItemId));
    const linked = this.state.menu.entries.filter((entry) =>
      [...linkedStockItems(entry)].some((stockItemId) => touched.has(stockItemId)),
    );
    const before = new Map(linked.map((entry) => [entry.id, JSON.stringify(this.#shown(entry))]));
    this.state.stockItems = this.state.stockItems.map((item) => {
      const count = counts.find((candidate) => candidate.stockItemId === item.id);
      return count === undefined ? item : { ...item, remaining: count.after };
    });
    for (const entry of linked) {
      if (JSON.stringify(this.#shown(entry)) !== before.get(entry.id)) this.#emitEntry(entry);
    }
    this.#save();
  }

  #stockItemNamed(name: string): StockItem | undefined {
    return this.state.stockItems.find((item) => item.name.toLowerCase() === name.toLowerCase());
  }

  /** A member counts a stock item again (`__mock.setStock('Nestea', 1)`). Returns the new count. */
  setStock(name: string, remaining: number): number | undefined {
    const item = this.#stockItemNamed(name);
    if (item === undefined) return undefined;
    const after = adjustedCount(0, Math.round(remaining));
    this.#setStockItems([{ stockItemId: item.id, after }]);
    return after;
  }

  /**
   * quina's cloud reprices an entry, with its price label (ADR 0013): every variant at `priceCents`, the label set, or
   * taken off for `null`, sent as one `menu.entry_updated` (`__mock.reprice('Cartró normal', 900, 'Des de la Quina 5')`).
   */
  reprice(name: string, priceCents: number, priceLabel: string | null): boolean {
    const found = this.state.menu.entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (found === undefined) return false;
    const { priceLabel: _before, ...rest } = found;
    const next: MenuEntry = {
      ...rest,
      variants: found.variants.map((variant) => ({ ...variant, priceCents: cents(priceCents) })),
      ...(priceLabel === null ? {} : { priceLabel }),
      updatedAt: now(),
    };
    this.state.menu = {
      ...this.state.menu,
      entries: this.state.menu.entries.map((entry) => (entry.id === found.id ? next : entry)),
    };
    this.#emitEntry(next);
    this.#save();
    return true;
  }

  /** Other customers buy units of a stock item: by default, all that's left (`__mock.sellStock('Nestea')`). */
  sellStock(name: string, units?: number): number | undefined {
    const item = this.#stockItemNamed(name);
    if (item?.remaining === undefined) return undefined;
    return this.setStock(name, item.remaining - (units ?? item.remaining));
  }

  #emitBoard(kind: 'preparing' | 'ready' | 'gone', number: number): void {
    const event: PublicStreamEvent = {
      type: 'ready_board.updated',
      seq: this.#nextSeq(),
      at: now(),
      readyBoard: this.readyBoard(),
      change: { kind, number },
    };
    this.#emitPublic(event);
  }

  #emitOrder(type: Exclude<CustomerStreamEvent['type'], 'snapshot'>, order: Order): void {
    if (order.customerId === undefined) return;
    const event: CustomerStreamEvent = { type, seq: order.seq, at: now(), order };
    for (const listener of this.#customers.get(order.customerId) ?? []) listener(event);
  }

  #save(): void {
    const { menu: _menu, event: _event, ...rest } = this.state;
    const stock = Object.fromEntries(this.state.menu.entries.map((entry) => [entry.id, entry.availability]));
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...rest, stock }));
  }

  #restoreMenuStock(): void {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw === null) return;
      const saved: unknown = JSON.parse(raw);
      if (typeof saved !== 'object' || saved === null || !('stock' in saved)) return;
      const { stock } = saved;
      if (typeof stock !== 'object' || stock === null) return;
      this.state.menu = {
        ...this.state.menu,
        entries: this.state.menu.entries.map((entry) => {
          const availability: unknown = Object.entries(stock).find(([id]) => id === entry.id)?.[1];
          return typeof availability === 'object' && availability !== null && 'kind' in availability
            ? { ...entry, availability: availability as MenuEntry['availability'] } // Our own saved value, kind checked.
            : entry;
        }),
      };
    } catch {
      // Keep the menu's stock as it ships.
    }
  }

  #update(order: Order, changes: Partial<Order>, type: Exclude<CustomerStreamEvent['type'], 'snapshot'>): Order {
    const updated: Order = { ...order, ...changes, version: order.version + 1, seq: this.#nextSeq(), updatedAt: now() };
    this.state.orders = this.state.orders.map((candidate) => (candidate.id === order.id ? updated : candidate));
    this.#emitOrder(type, updated);
    this.#save();
    return updated;
  }

  #heldNumbers(): Set<number> {
    const open = this.state.orders.filter((order) => order.status === 'placed' || order.status === 'ready');
    return new Set([
      ...this.state.crowdReady,
      ...this.state.crowdPreparing,
      ...open.flatMap((order) => (order.number === undefined ? [] : [order.number])),
    ]);
  }

  #number(): number {
    const number = allocateOrderNumber(this.state.lastNumber, this.#heldNumbers());
    this.state.lastNumber = number;
    return number;
  }

  // Writes -----------------------------------------------------------------------------------------------------------

  createOrder(body: OrderCreateBody, key: string, token: string | undefined): OrderCreated | Problem {
    const replay = this.state.idempotency[key];
    if (replay !== undefined) return replay;
    const { event } = this.state;
    if (event.status !== 'open') return { code: 'eventNotOpen', eventStatus: event.status };
    if (event.customerOrdering.paused) return { code: 'orderingPaused' };

    const entryOf = (id: MenuEntryId) => this.state.menu.entries.find((entry) => entry.id === id);
    const lines = body.lines.flatMap((line) => (line.kind === 'menuEntry' ? [line] : []));
    if (lines.length !== body.lines.length) return { code: 'invalidSelection', issue: 'customAmountNotAllowed' };
    const priced = priceOrder(entryOf, lines, {
      channel: 'customer',
      defaultVatRate: event.defaultVatRate,
      stockItemOf: this.stockItemOf,
      ...(body.expectedTotalCents === undefined ? {} : { expectedTotalCents: cents(body.expectedTotalCents) }),
    });
    if (!priced.ok) return priced.error;

    let customer = this.customerByToken(token);
    let issued: OrderCreated['customer'];
    if (customer === undefined) {
      customer = { id: ids('customer'), token: newToken('customer', random) };
      this.state.customers.push(customer);
      issued = { customerId: customer.id, token: customer.token, customerProof: fakeCustomerProof() };
    }
    const customerId = customer.id;

    const payNow = body.paymentChoice === 'payNow';
    if (!payNow) {
      const balances = this.ordersOf(customerId)
        .filter(
          (order) => (order.status === 'placed' || order.status === 'ready') && order.paymentChoice === 'atHandover',
        )
        .map((order) => order.money.balanceCents);
      const check = checkCustomerOrder({
        eventStatus: event.status,
        customerOrderingPaused: event.customerOrdering.paused,
        customerBlocked: false,
        limits: event.unpaidOrderLimits,
        openUnpaidBalances: balances,
        paymentChoice: 'atHandover',
        totalCents: priced.value.totalCents,
      });
      if (!check.ok) return check.error;
    }

    // As the API: a table keeps its label as it is now; a pickup may say where the customer will be (ADR 0014).
    let handover: Order['handover'];
    const requested = body.handover.kind === 'onTheSpot' ? undefined : body.handover.destination;
    let destination: Extract<Order['handover'], { kind: 'delivery' }>['destination'] | undefined;
    if (requested?.kind === 'table') {
      const table = this.state.tables.tables.find((candidate) => candidate.id === requested.tableId);
      if (table === undefined) return { code: 'unknownTable', tableId: requested.tableId };
      destination = { kind: 'table', tableId: table.id, tableLabel: table.label };
    } else if (requested?.kind === 'place') {
      destination = { kind: 'place', place: requested.place };
    }
    if (body.handover.kind === 'delivery' && destination !== undefined) {
      handover = { kind: 'delivery', destination };
    } else {
      handover = destination === undefined ? { kind: 'pickup' } : { kind: 'pickup', destination };
    }

    for (const change of priced.value.stock) {
      this.state.menu = {
        ...this.state.menu,
        entries: this.state.menu.entries.map((entry) =>
          entry.id === change.menuEntryId ? { ...entry, availability: change.after } : entry,
        ),
      };
      const fresh = entryOf(change.menuEntryId);
      if (fresh !== undefined && change.before.kind === 'limited') this.#emitEntry(fresh);
    }
    this.#setStockItems(priced.value.stockItems);

    const orderId = ids('order');
    const total = priced.value.totalCents;
    const createdAt = now();
    const paymentId = ids('payment');
    const order: Order = {
      id: orderId,
      eventId: EVENT_ID,
      ...(payNow ? {} : { number: this.#number() }),
      status: payNow ? 'awaitingPayment' : 'placed',
      channel: 'customer',
      customerId,
      ...(body.customerName === undefined ? {} : { customerName: body.customerName }),
      handover,
      paymentChoice: payNow ? 'payNow' : 'atHandover',
      // What a line took from the stock items stays here (`taken`): it isn't part of the contract's order.
      lines: priced.value.lines.flatMap((line) => {
        if (line.kind !== 'menuEntry') return [];
        const { stockItems: _taken, ...rest } = line;
        return [{ ...rest, options: [...line.options], otherPicks: [...line.otherPicks], id: ids('line') }];
      }),
      tickets: [],
      paymentState: 'unpaid',
      refunded: false,
      money: {
        itemsCents: priced.value.itemsCents,
        giveAwayCents: cents(0),
        dueCents: total,
        paidCents: cents(0),
        balanceCents: total,
        refundedCents: cents(0),
        pendingCents: payNow ? total : cents(0),
        vat: [...vatBreakdown(priced.value.lines)],
      },
      payments: payNow
        ? [{ id: paymentId, orderId, method: 'customerPhone', amountCents: total, status: 'pending', createdAt }]
        : [],
      refunds: [],
      createdAt,
      ...(payNow ? { expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() } : { placedAt: createdAt }),
      autoClosed: false,
      updatedAt: createdAt,
      seq: this.#nextSeq(),
      version: 1,
    };
    order.tickets.push(...ticketsOf(order));
    this.state.orders.push(order);
    this.state.taken[orderId] = priced.value.lines.flatMap((line) =>
      line.kind === 'menuEntry' ? [...(line.stockItems ?? [])] : [],
    );
    this.#emitOrder(payNow ? 'order.created' : 'order.placed', order);
    if (!payNow && handover.kind === 'pickup' && order.number !== undefined) this.#emitBoard('preparing', order.number);

    const result: OrderCreated = {
      order,
      ...(issued === undefined ? {} : { customer: issued }),
      ...(payNow
        ? {
            payment: {
              paymentId,
              clientSecret: `pi_mock_${orderId}_secret_mock`,
              amountCents: total,
              currency: 'eur' as const,
            },
          }
        : {}),
    };
    this.state.idempotency[key] = result;
    this.#save();
    this.#schedule(order);
    return result;
  }

  /** What Stripe's webhook would do once the phone confirms the payment. */
  confirmPayment(clientSecret: string): Order | Problem {
    const orderId = /^pi_mock_(ord_[0-9a-z]+)_secret/u.exec(clientSecret)?.[1];
    const order = orderId === undefined ? undefined : this.order(orderId);
    if (order === undefined) return { code: 'notFound' };
    if (order.status !== 'awaitingPayment' && order.money.balanceCents === 0) return order;
    const succeededAt = now();
    const due = order.money.dueCents;
    const payments =
      order.payments.length > 0
        ? order.payments.map((payment) => ({ ...payment, status: 'succeeded' as const, succeededAt }))
        : [
            {
              id: ids('payment'),
              orderId: order.id,
              method: 'customerPhone' as const,
              amountCents: due,
              status: 'succeeded' as const,
              createdAt: succeededAt,
              succeededAt,
            },
          ];
    const placed = order.status === 'awaitingPayment';
    const updated = this.#update(
      order,
      {
        ...(placed ? { status: 'placed', number: this.#number(), placedAt: succeededAt } : {}),
        paymentState: 'paid',
        money: { ...order.money, paidCents: due, balanceCents: cents(0), pendingCents: cents(0) },
        payments,
      },
      placed ? 'order.placed' : 'order.payment_updated',
    );
    if (placed && updated.handover.kind === 'pickup' && updated.number !== undefined) {
      this.#emitBoard('preparing', updated.number);
    }
    this.#schedule(updated);
    return updated;
  }

  cancel(orderId: string, customerId: string, version: number): Order | Problem {
    const order = this.order(orderId);
    if (order?.customerId !== customerId) return { code: 'notFound' };
    if (order.version !== version) return { code: 'versionConflict', currentVersion: order.version };
    if (order.status !== 'placed' && order.status !== 'awaitingPayment') {
      return { code: 'invalidTransition', orderStatus: order.status, command: 'cancel' };
    }
    clearTimeout(this.#timers.get(order.id));
    const paid = order.money.paidCents;
    const updated = this.#update(
      order,
      {
        status: 'cancelled',
        cancellation: { kind: 'cancelled', by: 'customer' },
        closedAt: now(),
        refunded: paid > 0,
        paymentState: paid > 0 ? 'paid' : 'nothingDue',
        money: {
          ...order.money,
          dueCents: cents(0),
          balanceCents: cents(0),
          refundedCents: paid,
          pendingCents: cents(0),
        },
        payments: order.payments.map((payment) =>
          payment.status === 'pending' ? { ...payment, status: 'cancelled' as const } : payment,
        ),
      },
      'order.cancelled',
    );
    const { [order.id]: took = [], ...taken } = this.state.taken;
    this.state.taken = taken;
    this.#setStockItems(restoreStockItems(this.stockItemOf, took));
    if (order.handover.kind === 'pickup' && order.number !== undefined) this.#emitBoard('gone', order.number);
    return updated;
  }

  payLink(token: string): PayLink | undefined {
    const link = this.state.payLinks.find((candidate) => candidate.token === token);
    const order = link === undefined ? undefined : this.order(link.orderId);
    if (order === undefined) return undefined;
    return {
      eventId: EVENT_ID,
      orderId: order.id,
      ...(order.number === undefined ? {} : { number: order.number }),
      status: order.status,
      balanceCents: order.money.balanceCents,
      currency: 'eur',
      lines: order.lines.map((line) => ({
        id: line.id,
        name: line.kind === 'menuEntry' ? line.productName : line.description,
        ...(line.kind === 'menuEntry' && line.variantName !== undefined ? { variantName: line.variantName } : {}),
        optionNames: line.kind === 'menuEntry' ? line.options.map((option) => option.name) : [],
        lineName: orderLineName(line).lineName,
        otherPicks: [...orderLineName(line).otherPicks],
        ...(line.kind === 'menuEntry' && line.priceLabel !== undefined ? { priceLabel: line.priceLabel } : {}),
        quantity: line.quantity,
        totalCents: line.totalCents,
        giveAway: line.giveAway !== undefined,
        ...(line.kind === 'menuEntry' && line.illustration !== undefined ? { illustration: line.illustration } : {}),
      })),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
  }

  /** A member's order at a table, unpaid, with a pay QR: for trying the pay page. Returns the pay token. */
  seedPayLink(): string {
    const existing = this.state.payLinks[0];
    if (existing !== undefined) return existing.token;
    const beer = this.state.menu.entries.find((entry) => entry.name === 'Cervesa');
    const variant = beer?.variants[0];
    const table = this.state.tables.tables.find((candidate) => candidate.label === '12');
    if (beer === undefined || variant === undefined || table === undefined) throw new Error('The mock menu changed');
    const created = this.createOrder(
      {
        lines: [{ kind: 'menuEntry', menuEntryId: beer.id, variantId: variant.id, optionIds: [], quantity: 2 }],
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: table.id } },
        paymentChoice: 'atHandover',
        expectedTotalCents: cents(variant.priceCents * 2),
      },
      `"seed-${crypto.randomUUID()}"`,
      undefined,
    );
    if (!('order' in created)) throw new Error('Could not seed the pay link');
    const token = newToken('pay', random);
    this.state.payLinks.push({ token, orderId: created.order.id });
    // A member's order: no customer stream follows it.
    this.state.orders = this.state.orders.map((order) => {
      if (order.id !== created.order.id) return order;
      const { customerId: _customer, ...rest } = order;
      return { ...rest, channel: 'member' };
    });
    this.#save();
    return token;
  }

  setPaused(paused: boolean): void {
    this.state.event = {
      ...this.state.event,
      customerOrdering: paused
        ? { paused, message: 'La barra està plena, torna-ho a provar en uns minuts' }
        : { paused },
    };
    this.#emitPublic({
      type: 'event.updated',
      seq: this.#nextSeq(),
      at: now(),
      event: { status: this.state.event.status, customerOrdering: this.state.event.customerOrdering },
    });
  }

  // The bar, played on timers ----------------------------------------------------------------------------------------

  /**
   * Moves an order one step: placed → ready → (on its way) → handed over. An order of several lines goes in parts
   * (ADR 0010): its first line is ready first, then handed over, and the rest follows. A delivery in parts shows
   * ADR 0012's honest «De camí»: the first line is taken, the rest gets ready while it's on its way (and reads ready,
   * not on its way), the taken line is brought, then the rest is taken and brought.
   */
  advance(orderId: string): Order | undefined {
    const order = this.order(orderId);
    if (order === undefined) return undefined;
    const at = now();
    const mark = { memberId: mockId('member', 1), at };
    switch (order.status) {
      case 'awaitingPayment': {
        const paid = this.confirmPayment(`pi_mock_${order.id}_secret_mock`);
        return 'id' in paid ? paid : undefined;
      }
      case 'placed': {
        const left = linesToHandOver(order);
        const first = left[0];
        const inParts = left.length > 1 && first !== undefined;
        const delivery = order.handover.kind === 'delivery';
        if (inParts && !left.some((line) => line.readyAt !== undefined)) {
          // A part is ready while the rest is still prepared.
          return this.#withLines(
            order,
            (line) => (line.id === first.id ? { ...line, readyAt: at } : line),
            {},
            'ready',
          );
        }
        if (inParts && delivery && first.readyAt !== undefined && first.taken === undefined) {
          // A member takes the ready part to the table.
          return this.#withLines(
            order,
            (line) => (line.id === first.id ? { ...line, taken: mark } : line),
            {},
            'ready',
          );
        }
        if (inParts && !delivery && first.readyAt !== undefined && first.handedOver === undefined) {
          // That part is collected: the rest is still to come.
          const by = { memberId: mockId('member', 1), deviceId: mockId('device', 1), at };
          return this.#withLines(
            order,
            (line) => (line.id === first.id ? { ...line, handedOver: by } : line),
            {},
            'preparing',
          );
        }
        const lines = order.lines.map((line) =>
          line.handedOver === undefined && line.readyAt === undefined ? { ...line, readyAt: at } : line,
        );
        const ready = this.#update(
          order,
          { status: 'ready', readyAt: at, lines, tickets: ticketsOf({ status: 'ready', lines }) },
          'order.ready',
        );
        if (ready.handover.kind === 'pickup' && ready.number !== undefined) this.#emitBoard('ready', ready.number);
        return ready;
      }
      case 'ready': {
        if (order.handover.kind !== 'delivery') return this.#handOver(order);
        const toBring = linesToBring(order);
        const ready = new Set(toBring.map((line) => line.id));
        const carried = new Set(toBring.filter((line) => line.taken !== undefined).map((line) => line.id));
        if (carried.size === 0) {
          // A member takes everything that's ready.
          return this.#withLines(order, (line) => (ready.has(line.id) ? { ...line, taken: mark } : line), {}, 'ready');
        }
        if (carried.size < toBring.length) {
          // What was carried is brought; what got ready after the member left waits for the next trip.
          const by = { memberId: mockId('member', 1), deviceId: mockId('device', 1), at };
          return this.#withLines(
            order,
            (line) => (carried.has(line.id) ? { ...line, handedOver: by } : line),
            {},
            'ready',
          );
        }
        return this.#handOver(order);
      }
      case 'handedOver':
      case 'cancelled':
      case 'expired':
        return order;
    }
  }

  /**
   * A change to some lines while the order stays open (a part ready, taken or handed over): `order.updated`. The
   * order's `taken` follows its lines' (`latestTaken`).
   */
  /**
   * A member brings a pickup instead (ADR 0014), as `POST …/bring` with `take`: a delivery to where the customer said
   * they'd be, with what's ready taken. It leaves the ready board. Nothing for an order that isn't an open pickup with
   * a location (`__mock.bring(orderId)`).
   */
  bring(orderId: string): Order | undefined {
    const order = this.order(orderId);
    if (order?.handover.kind !== 'pickup' || order.handover.destination === undefined) return undefined;
    if (order.status !== 'placed' && order.status !== 'ready') return undefined;
    const at = now();
    const mark = { memberId: mockId('member', 1), at };
    const ready = new Set(linesToBring(order).map((line) => line.id));
    const lines = order.lines.map((line) =>
      ready.has(line.id) && line.taken === undefined ? { ...line, taken: mark } : line,
    );
    const taken = latestTaken({ status: order.status, lines });
    const brought = this.#update(
      order,
      {
        handover: { kind: 'delivery', destination: order.handover.destination, fromPickup: mark },
        lines,
        ...(taken === undefined ? {} : { taken }),
      },
      'order.updated',
    );
    if (order.number !== undefined) this.#emitBoard('gone', order.number);
    this.#schedule(brought);
    return brought;
  }

  #withLines(
    order: Order,
    change: (line: Order['lines'][number]) => Order['lines'][number],
    rest: Partial<Order>,
    board: 'preparing' | 'ready',
  ): Order {
    const lines = order.lines.map(change);
    const { taken: _was, ...base } = order;
    const taken = latestTaken({ status: order.status, lines });
    const next: Order = {
      ...base,
      ...rest,
      ...(taken === undefined ? {} : { taken }),
      lines,
      tickets: ticketsOf({ ...order, lines }),
    };
    const updated = this.#update(next, {}, 'order.updated');
    if (order.handover.kind === 'pickup' && order.number !== undefined) this.#emitBoard(board, order.number);
    return updated;
  }

  #handOver(order: Order): Order {
    const at = now();
    const settle = order.money.balanceCents > 0;
    const by = { memberId: mockId('member', 1), deviceId: mockId('device', 1), at };
    const updated = this.#update(
      order,
      {
        status: 'handedOver',
        handedOverAt: at,
        closedAt: at,
        lines: order.lines.map((line) =>
          line.removed === undefined && line.handedOver === undefined ? { ...line, handedOver: by } : line,
        ),
        tickets: [],
        ...(settle
          ? {
              paymentState: 'paid',
              money: { ...order.money, paidCents: order.money.dueCents, balanceCents: cents(0) },
              payments: [
                ...order.payments,
                {
                  id: ids('payment'),
                  orderId: order.id,
                  method: 'cash' as const,
                  amountCents: order.money.balanceCents,
                  status: 'succeeded' as const,
                  createdAt: at,
                  succeededAt: at,
                  tenderedCents: order.money.balanceCents,
                  changeCents: cents(0),
                  cashBoxId: mockId('cashBox', 1),
                  takenBy: { memberId: mockId('member', 1), deviceId: mockId('device', 1) },
                },
              ],
            }
          : {}),
      },
      'order.handed_over',
    );
    if (order.handover.kind === 'pickup' && order.number !== undefined) this.#emitBoard('gone', order.number);
    return updated;
  }

  #schedule(order: Order): void {
    if (this.manual) return;
    clearTimeout(this.#timers.get(order.id));
    const delays: Partial<Record<Order['status'], number>> = {
      placed: 8_000,
      ready: order.handover.kind === 'pickup' ? 20_000 : 6_000,
    };
    const delay = delays[order.status];
    if (delay === undefined) return;
    this.#timers.set(
      order.id,
      setTimeout(() => {
        const moved = this.advance(order.id);
        if (moved !== undefined) this.#schedule(moved);
      }, delay),
    );
  }

  crowdReady(): void {
    // Keep the demo board readable: the crowd collects before the grid overflows.
    if (this.state.crowdReady.length >= 9) this.crowdCollect();
    const number = this.state.crowdPreparing.shift();
    if (number === undefined) return;
    this.state.crowdReady.push(number);
    this.#emitBoard('ready', number);
    this.state.crowdPreparing.push(this.#number());
    this.#save();
  }

  crowdCollect(): void {
    const number = this.state.crowdReady.shift();
    if (number === undefined) return;
    this.#emitBoard('gone', number);
    this.#save();
  }

  reset(): void {
    sessionStorage.removeItem(STORAGE_KEY);
    this.state = freshState();
  }
}

/** The order's station tickets, as the API shows them: worked out from its lines. */
function ticketsOf(order: Pick<Order, 'status' | 'lines'>): Order['tickets'] {
  return stationTickets(order).map((ticket) => ({ ...ticket, lineIds: [...ticket.lineIds] }));
}
