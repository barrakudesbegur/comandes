import { z } from 'zod';

import {
  Availability,
  CustomerId as CustomerIdSchema,
  CustomerToken as CustomerTokenSchema,
  Order as OrderSchema,
  OrderCreated as OrderCreatedSchema,
  OrderId as OrderIdSchema,
  PaymentId as PaymentIdSchema,
  SavedCard as SavedCardSchema,
  StockItemId as StockItemIdSchema,
  Tables as TablesSchema,
} from '@comandes/contract';
import {
  adjustedCount,
  allocateOrderNumber,
  BIZUM_REQUEST_TTL_MS,
  cents,
  checkCustomerOrder,
  createIdFactory,
  type CustomerId,
  type CustomerToken,
  type DomainProblem,
  type HandoverPayment,
  isOnHold,
  latestTaken,
  linesToBring,
  linesToHandOver,
  linkedStockItems,
  type MenuEntryId,
  newToken,
  type OrderId,
  orderLineName,
  type PaymentId,
  priceOrder,
  type AskCashAmount,
  type PayFirstPolicy,
  restoreStockItems,
  startsOnHold,
  stationTickets,
  type StockItem,
  type StockItemId,
  type StockItemQuantity,
  UNPAID_ORDER_CEILING,
  vatBreakdown,
  withStockAvailability,
} from '@comandes/domain';

import type {
  CardForm,
  CardFormPayment,
  BizumRequest,
  CustomerStreamEvent,
  Menu,
  MenuEntry,
  Order,
  OrderCreateBody,
  OrderCreated,
  PayLink,
  PaymentRedirect,
  PublicEvent,
  SavedCard,
  SavedCardPayment,
  PublicStreamEvent,
  Tables,
} from '../lib/api/index.ts';
import { MOCK_PAYCOMET_ORIGIN } from '../lib/bank-page.ts';
import { beingCharged } from '../lib/charging.ts';
import { EVENT_ID, EVENT_SLUG, icon, mockEvent, mockId, mockMenu, mockStockItems, mockTables } from './data.ts';

/**
 * An in-memory comandes for `vite --mode mock` and the e2e tests: it prices and checks orders with the same domain
 * rules as the API, gives out numbers, and plays the bar (ready, on its way, handed over) on timers. A crowd of other
 * customers keeps the ready board moving. `window.__mock` drives it by hand; with `?mock=manual` the timers are off.
 *
 * The menu is kept as stored and shown through `withStockAvailability`, as the API does: orders take from the shared
 * stock items (Nestea, Red Bull) with `priceOrder`'s `stockItemOf`, cancelling gives back what they took, and every
 * entry whose «Esgotat» or «Queden N» changes goes out on the public stream.
 *
 * PAYCOMET (ADR 0015) is off until `?mock=paycomet` or `__mock.setPaycomet(true)`, and Redsys (ADR 0017) until
 * `?mock=redsys` or `__mock.setRedsys(true)` (Redsys wins while both are on, as the API never shows both). Then «Pagar
 * ara» gets a redirect to a pretend bank page that the app serves in this mode (`MockPaycometPage.svelte`), whose
 * «Pagar» and «Fallar»
 * come back as the API's return route does, with `?payment=ok|ko&orderId=…`. «Pagar»'s notification lands a moment
 * after the return (with `?mock=manual`, only on `__mock.paycometNotify()`), so «Confirmant el pagament…» shows.
 *
 * `?mock=bizum` is Redsys with Bizum from our own page: a request is accepted a few seconds later (or on
 * `paycometNotify()`), and a mobile ending in 99 has no Bizum.
 *
 * Redsys keeps cards (`redsys.savedCards`): a try on its page with `saveCard` that's paid keeps a pretend Visa ···4242
 * for the customer, and the kept card then pays as `__mock.setSavedCardOutcome()` says (`paid` to start with;
 * `confirm` goes to the pretend page, `pending` lands a few seconds later, `refused` and `forgotten` fail).
 *
 * With `?mock=bizum,form` or `__mock.setCardForm(true)`, cards are typed on the page (`redsys.cardForm`), in the real frame
 * of Redsys's public test terminal, and pay as `__mock.setCardFormOutcome()` says. The end-to-end tests put their own
 * frame there (e2e/card-frame.ts).
 *
 * Orders paid at handover follow the event's `payFirst` (ADR 0018; `__mock.setPayFirst('always')`): one on hold waits
 * until the mock's member collects it, on a timer or with `__mock.collect(orderId)`, or it's paid here.
 */

export type Problem =
  | DomainProblem
  | { readonly code: 'notFound' }
  | { readonly code: 'conflict' }
  | { readonly code: 'featureDisabled'; readonly feature: string }
  | { readonly code: 'versionConflict'; readonly currentVersion: number }
  | {
      readonly code: 'paymentProviderChanged';
      readonly provider: 'stripe';
      readonly reason: 'switched' | 'unavailable';
    };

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

type Bank = 'paycomet' | 'redsys';

/**
 * A try on the pretend bank page: `ref` is the bank's number for it (PAYCOMET's `order`, 20 at most; Redsys's order
 * number, 12).
 */
export interface PaycometAttempt {
  readonly ref: string;
  /** Whose page: absent in a tab saved before Redsys, meaning PAYCOMET. */
  readonly provider?: Bank;
  readonly paymentId: PaymentId;
  readonly orderId: OrderId;
  /** A pay QR's: it comes back to the pay page. */
  readonly payToken?: string;
  readonly amountCents: number;
  /** Redsys keeps the card it's paid with (`saveCard`). */
  readonly saveCard?: boolean;
  /** What the customer tapped, or `superseded` by a newer try. */
  outcome?: 'ok' | 'ko' | 'superseded';
  /** When «Pagar»'s notification lands (ms). */
  notifyAt?: number;
  notified?: boolean;
}

/** How long after «Pagar» the pretend notification lands: long enough to see «Confirmant el pagament…». */
const NOTIFY_DELAY_MS = 2500;
/** How long the pretend customer takes to accept a Bizum request. */
const BIZUM_ACCEPT_MS = 7000;
/** How long a kept card's payment Redsys didn't answer in time takes to land. */
const SAVED_CARD_PENDING_MS = 6000;

/** What the kept card's next payment does (`__mock.setSavedCardOutcome()`): `forgotten` is refused, and the card goes. */
export const SAVED_CARD_OUTCOMES = ['paid', 'confirm', 'pending', 'refused', 'forgotten'] as const;
export type SavedCardOutcome = (typeof SAVED_CARD_OUTCOMES)[number];

const CARD_FORM_OUTCOMES = ['paid', 'confirm', 'pending', 'refused'] as const;
export type CardFormOutcome = (typeof CARD_FORM_OUTCOMES)[number];

/** The card Redsys's pretend page keeps. */
const MOCK_SAVED_CARD: SavedCard = { brand: 'visa', last4: '4242', expiry: '2029-12' };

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
  /** The event's customers pay on PAYCOMET's page (`PublicEvent.paycomet`). */
  paycomet: boolean;
  /** The event's customers pay on Redsys's page (`PublicEvent.redsys`), the default where it's set up. */
  redsys: boolean;
  /** With Redsys: Bizum from our own page (`redsys.bizumRequest`). */
  bizum: boolean;
  /** PAYCOMET can't start payments: asking for it gets `paymentProviderChanged` with `unavailable`. */
  paycometDown: boolean;
  attempts: PaycometAttempt[];
  /** The cards customers kept, by customer. */
  savedCards: Record<string, SavedCard>;
  savedCardOutcome: SavedCardOutcome;
  /** Cards are typed on the page, in Redsys's frame. */
  cardForm: boolean;
  cardFormOutcome: CardFormOutcome;
}

/** A payment whose charge the bank has answered for: no longer `confirming`. */
function answered<P extends Order['payments'][number]>(payment: P): P {
  if (payment.method !== 'customerPhone') return payment;
  const { confirming: _confirming, ...rest } = payment;
  return rest as P; // The same payment, checked to be by phone, without its one optional mark.
}

/** The mock event, with `redsys` or `paycomet` while it's on (never both, as the API). */
function withBank(
  event: PublicEvent,
  paycomet: boolean,
  redsys: boolean,
  bizum: boolean,
  cardForm: boolean,
): PublicEvent {
  const { paycomet: _was, redsys: _wasRedsys, ...rest } = event;
  if (redsys) return { ...rest, redsys: { livemode: false, bizumRequest: bizum, savedCards: true, cardForm } };
  return paycomet ? { ...rest, paycomet: { livemode: false } } : rest;
}

/** `?mock=manual,paycomet`: the mock's switches for this tab. */
const flags = new Set((new URLSearchParams(location.search).get('mock') ?? '').split(','));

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
    paycomet: false,
    redsys: false,
    bizum: false,
    paycometDown: false,
    attempts: [],
    savedCards: {},
    savedCardOutcome: 'paid',
    cardForm: false,
    cardFormOutcome: 'paid',
  };
}

/**
 * What `#save()` keeps in sessionStorage between this tab's page loads (the pretend PAYCOMET page is a full page load
 * too). Storage is a boundary: it's read through this, and anything else (another version's, or a hand edit) starts
 * afresh.
 */
const SavedState = z.object({
  seq: z.int(),
  lastNumber: z.int().exactOptional(),
  tables: TablesSchema,
  stockItems: z.array(
    z.object({
      id: StockItemIdSchema,
      name: z.string(),
      remaining: z.int().min(0).exactOptional(),
      initial: z.int().min(0).exactOptional(),
    }),
  ),
  taken: z.record(z.string(), z.array(z.object({ stockItemId: StockItemIdSchema, quantity: z.int().min(1) }))),
  orders: z.array(OrderSchema),
  customers: z.array(z.object({ id: CustomerIdSchema, token: CustomerTokenSchema })),
  crowdReady: z.array(z.int()),
  crowdPreparing: z.array(z.int()),
  payLinks: z.array(z.object({ token: z.string(), orderId: z.string() })),
  idempotency: z.record(z.string(), OrderCreatedSchema),
  paycomet: z.boolean(),
  redsys: z.boolean().default(false),
  bizum: z.boolean().default(false),
  paycometDown: z.boolean(),
  attempts: z.array(
    z.object({
      ref: z.string().regex(/^[A-Za-z0-9]{1,20}$/u),
      provider: z.enum(['paycomet', 'redsys']).exactOptional(),
      paymentId: PaymentIdSchema,
      orderId: OrderIdSchema,
      payToken: z.string().exactOptional(),
      saveCard: z.boolean().exactOptional(),
      amountCents: z.int().min(1),
      outcome: z.enum(['ok', 'ko', 'superseded']).exactOptional(),
      notifyAt: z.number().exactOptional(),
      notified: z.boolean().exactOptional(),
    }),
  ),
  savedCards: z.record(z.string(), SavedCardSchema).default({}),
  savedCardOutcome: z.enum(SAVED_CARD_OUTCOMES).default('paid'),
  cardForm: z.boolean().default(false),
  cardFormOutcome: z.enum(CARD_FORM_OUTCOMES).default('paid'),
});

function load(): State {
  let raw: unknown;
  try {
    raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    return freshState();
  }
  const saved = SavedState.safeParse(raw);
  if (!saved.success) return freshState();
  return {
    ...freshState(),
    ...saved.data,
    menu: mockMenu(),
    event: withBank(mockEvent(), saved.data.paycomet, saved.data.redsys, saved.data.bizum, saved.data.cardForm),
  };
}

export class MockServer {
  state: State = load();
  readonly manual = flags.has('manual') || sessionStorage.getItem('comandes-mock-manual') === '1';
  readonly #public = new Set<Listener<PublicStreamEvent>>();
  readonly #customers = new Map<string, Set<Listener<CustomerStreamEvent>>>();
  /** Pay QRs' streams, by their order. */
  readonly #payLinks = new Map<string, Set<Listener<CustomerStreamEvent>>>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    if (this.manual) sessionStorage.setItem('comandes-mock-manual', '1');
    if (flags.has('paycomet') && !this.state.paycomet) this.setPaycomet(true);
    if (flags.has('redsys') && !this.state.redsys) this.setRedsys(true);
    if (flags.has('form') && !this.state.cardForm) this.setCardForm(true);
    if (flags.has('bizum') && !this.state.bizum) this.setBizum(true);
    this.#restoreMenuStock();
    // «Pagar» on the pretend page came just before this page load: its notification lands now, in a moment.
    if (!this.manual) {
      for (const attempt of this.state.attempts) this.#scheduleNotify(attempt);
    }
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

  /** A pay token's stream: just its order, as the API streams it to the pay page. */
  onPayLink(token: string, listener: Listener<CustomerStreamEvent>): () => void {
    const link = this.state.payLinks.find((candidate) => candidate.token === token);
    const order = link === undefined ? undefined : this.order(link.orderId);
    if (order === undefined) return () => undefined;
    const set = this.#payLinks.get(order.id) ?? new Set();
    set.add(listener);
    this.#payLinks.set(order.id, set);
    listener({ type: 'snapshot', seq: this.state.seq, at: now(), orders: [order] });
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

  /**
   * A manager saves a category in the catalog: a new name or icon (from design/icons), sent as `menu.category_updated`
   * (`__mock.editCategory('Begudes', { icon: 'icon-aigua' })`). Only a category the menu holds, as the API does.
   */
  editCategory(name: string, changes: { readonly name?: string; readonly icon?: string }): boolean {
    const found = this.state.menu.categories.find((category) => category.name.toLowerCase() === name.toLowerCase());
    if (found === undefined) return false;
    const category = {
      ...found,
      ...(changes.name === undefined ? {} : { name: changes.name }),
      ...(changes.icon === undefined ? {} : { icon: icon(changes.icon) }),
    };
    this.state.menu = {
      ...this.state.menu,
      categories: this.state.menu.categories.map((held) => (held.id === found.id ? category : held)),
    };
    this.#emitPublic({ type: 'menu.category_updated', seq: this.#nextSeq(), at: now(), category });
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
    const event: CustomerStreamEvent = { type, seq: order.seq, at: now(), order };
    for (const listener of this.#payLinks.get(order.id) ?? []) listener(event);
    if (order.customerId === undefined) return;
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
          const availability = Availability.safeParse(Object.entries(stock).find(([id]) => id === entry.id)?.[1]);
          return availability.success ? { ...entry, availability: availability.data } : entry;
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
    // A bank's page asked for, but not the event's or down: refused before anything is created, as the API does.
    const asked = body.paymentChoice === 'payNow' ? body.paymentProvider : undefined;
    const bank = asked === 'paycomet' || asked === 'redsys' ? asked : undefined;
    const refused = bank === undefined ? undefined : this.#bankRefusal(bank);
    if (refused !== undefined) return refused;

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
    const balances = this.#unpaidBalances(customerId);
    if (!payNow) {
      const check = checkCustomerOrder({
        eventStatus: event.status,
        customerOrderingPaused: event.customerOrdering.paused,
        customerBlocked: false,
        limits: UNPAID_ORDER_CEILING,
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
    const ref = bank === undefined ? undefined : bankRef(bank);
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
      ...(payNow || body.handoverPayment === undefined ? {} : { handoverPayment: body.handoverPayment }),
      ...(!payNow && this.#holds(total, balances) ? { hold: { at: createdAt } } : {}),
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
        ? [
            {
              id: paymentId,
              orderId,
              method: 'customerPhone',
              amountCents: total,
              status: 'pending',
              createdAt,
              ...(ref === undefined || bank === undefined ? {} : bankFields(bank, ref)),
            },
          ]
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

    let paying: Pick<OrderCreated, 'payment' | 'redirect'> = {};
    if (ref !== undefined && bank !== undefined) {
      const saveCard = bank === 'redsys' && body.saveCard === true;
      paying = {
        redirect: this.#attempt({
          ref,
          provider: bank,
          paymentId,
          orderId,
          amountCents: total,
          ...(saveCard ? { saveCard } : {}),
        }),
      };
    } else if (payNow) {
      paying = {
        payment: { paymentId, clientSecret: `pi_mock_${orderId}_secret_mock`, amountCents: total, currency: 'eur' },
      };
    }
    const result: OrderCreated = { order, ...(issued === undefined ? {} : { customer: issued }), ...paying };
    this.state.idempotency[key] = result;
    this.#save();
    this.#schedule(order);
    return result;
  }

  /** What the customer's open orders paid at handover still owe. */
  #unpaidBalances(customerId: string) {
    return this.ordersOf(customerId)
      .filter(
        (order) => (order.status === 'placed' || order.status === 'ready') && order.paymentChoice === 'atHandover',
      )
      .map((order) => order.money.balanceCents);
  }

  #holds(totalCents: Order['money']['balanceCents'], openUnpaidBalances: Order['money']['balanceCents'][]): boolean {
    return startsOnHold(this.state.event.payFirst, { totalCents, openUnpaidBalances });
  }

  /** Where cash payers are asked what they'll hand over (`__mock.setAskCashAmount('never')`). */
  setAskCashAmount(askCashAmount: AskCashAmount): void {
    this.state.event = { ...this.state.event, askCashAmount };
    this.#emitEventUpdated();
  }

  /** Which unpaid orders are collected first from now on (`__mock.setPayFirst('always')`). */
  setPayFirst(mode: PayFirstPolicy['mode']): void {
    this.state.event = { ...this.state.event, payFirst: { ...this.state.event.payFirst, mode } };
    this.#emitEventUpdated();
  }

  /** `POST …/pay-at-handover`: an order waiting for its payment is placed, unpaid; any other is answered as it is. */
  payAtHandover(orderId: string, customerId: string, handoverPayment?: HandoverPayment): Order | Problem {
    const order = this.order(orderId);
    if (order?.customerId !== customerId) return { code: 'notFound' };
    if (order.status === 'cancelled' || order.status === 'expired') {
      return { code: 'invalidTransition', orderId: order.id, orderStatus: order.status, command: 'payAtHandover' };
    }
    if (order.status !== 'awaitingPayment') return order;
    const placedAt = now();
    const { expiresAt: _expiresAt, ...rest } = order;
    const holds = this.#holds(order.money.balanceCents, this.#unpaidBalances(customerId));
    for (const attempt of this.state.attempts) {
      if (attempt.orderId === order.id && attempt.outcome === undefined) attempt.outcome = 'superseded';
    }
    const placed = this.#update(
      rest,
      {
        status: 'placed',
        paymentChoice: 'atHandover',
        number: this.#number(),
        placedAt,
        ...(handoverPayment === undefined ? {} : { handoverPayment }),
        ...(holds ? { hold: { at: placedAt } } : {}),
        money: { ...order.money, pendingCents: cents(0) },
        payments: order.payments.map((payment) =>
          payment.status === 'pending' ? { ...payment, status: 'cancelled' as const } : payment,
        ),
      },
      'order.placed',
    );
    if (placed.handover.kind === 'pickup' && placed.number !== undefined) this.#emitBoard('preparing', placed.number);
    this.#schedule(placed);
    return placed;
  }

  /** `PUT …/handover-payment`. */
  setHandoverPayment(orderId: string, customerId: string, handoverPayment: HandoverPayment | null): Order | Problem {
    const order = this.order(orderId);
    if (order?.customerId !== customerId) return { code: 'notFound' };
    if ((order.status !== 'placed' && order.status !== 'ready') || order.paymentChoice !== 'atHandover') {
      return { code: 'invalidTransition', orderId: order.id, orderStatus: order.status, command: 'setHandoverPayment' };
    }
    const { handoverPayment: _before, ...rest } = order;
    return this.#update(rest, handoverPayment === null ? {} : { handoverPayment }, 'order.updated');
  }

  /** A member puts an unpaid order on hold («Cobrar abans», `__mock.hold(orderId)`). */
  hold(orderId: string): Order | undefined {
    const order = this.order(orderId);
    if (order?.status !== 'placed' || order.money.balanceCents === 0) return undefined;
    const held = this.#update(order, { hold: { at: now(), memberId: mockId('member', 1) } }, 'order.updated');
    this.#schedule(held);
    return held;
  }

  /** A member takes what an order owes, in cash (`__mock.collect(orderId)`): one on hold is prepared now. */
  collect(orderId: string): Order | undefined {
    const order = this.order(orderId);
    if (order === undefined || order.money.balanceCents === 0) return order;
    const { hold: _hold, ...rest } = order;
    const collected = this.#update(
      rest,
      { ...this.#settled(order), ...(isOnHold(order) ? { releasedAt: now() } : {}) },
      'order.payment_updated',
    );
    this.#schedule(collected);
    return collected;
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
    const { hold: _hold, ...rest } = order;
    const updated = this.#update(
      rest,
      {
        ...(isOnHold(order) ? { releasedAt: succeededAt } : {}),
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
      ...(beingCharged(order) ? { confirming: true } : {}),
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

  // PAYCOMET (ADR 0015) ---------------------------------------------------------------------------------------------

  /**
   * A manager switches the event's online provider (`__mock.setPaycomet(true)`): `event.updated` goes out, and the
   * app reads the event again. `silent` leaves it out, so the app still thinks it's on: its next «Pagar» gets
   * `paymentProviderChanged` (`switched`).
   */
  setPaycomet(on: boolean, options: { readonly silent?: boolean } = {}): void {
    this.state.paycomet = on;
    this.state.event = withBank(this.state.event, on, this.state.redsys, this.state.bizum, this.state.cardForm);
    this.#save();
    if (options.silent !== true) this.#emitEventUpdated();
  }

  /** The same for Redsys (`__mock.setRedsys(true)`), the API's default where it's set up (ADR 0017). */
  setRedsys(on: boolean, options: { readonly silent?: boolean } = {}): void {
    this.state.redsys = on;
    this.state.event = withBank(this.state.event, this.state.paycomet, on, this.state.bizum, this.state.cardForm);
    this.#save();
    if (options.silent !== true) this.#emitEventUpdated();
  }

  /** Redsys with Bizum from our own page, or Redsys's page alone (`__mock.setBizum(true)`). */
  setBizum(on: boolean): void {
    this.state.bizum = on;
    this.setRedsys(on || this.state.redsys);
  }

  /** The event's bank now: Redsys while it's on, else PAYCOMET while it's on. */
  #bank(): Bank | undefined {
    if (this.state.redsys) return 'redsys';
    return this.state.paycomet ? 'paycomet' : undefined;
  }

  /** The bank can't start payments (`__mock.setPaycometDown(true)`): asking for it gets `unavailable`. */
  setPaycometDown(down: boolean): void {
    this.state.paycometDown = down;
    this.#save();
  }

  /** Why a request for a bank's page must pay with Stripe: not the event's bank (`switched`), or it's down. */
  #bankRefusal(asked?: Bank): Problem | undefined {
    const bank = this.#bank();
    if (bank === undefined || (asked !== undefined && asked !== bank)) {
      return { code: 'paymentProviderChanged', provider: 'stripe', reason: 'switched' };
    }
    if (this.state.paycometDown) return { code: 'paymentProviderChanged', provider: 'stripe', reason: 'unavailable' };
    return undefined;
  }

  /** A new try on the pretend page, and the redirect to it. */
  #attempt(attempt: PaycometAttempt): PaymentRedirect {
    this.state.attempts.push(attempt);
    this.#save();
    return {
      provider: attempt.provider ?? 'paycomet',
      paymentId: attempt.paymentId,
      url: `${MOCK_PAYCOMET_ORIGIN}/pagar/${attempt.ref}`,
      amountCents: cents(attempt.amountCents),
      currency: 'eur',
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    };
  }

  /** `POST …/orders/{orderId}/payment-redirect`: another try for the customer's order, keeping its card with `saveCard`. */
  paymentRedirect(orderId: string, customerId: string, saveCard = false): PaymentRedirect | Problem {
    const refused = this.#bankRefusal();
    if (refused !== undefined) return refused;
    const order = this.order(orderId);
    if (order?.customerId !== customerId) return { code: 'notFound' };
    return this.#redirectFor(order, undefined, saveCard);
  }

  // Kept cards (Redsys's pay-by-reference) ---------------------------------------------------------------------------

  /** `GET …/customers/me/saved-card`. */
  savedCard(customerId: string): SavedCard | null {
    return this.state.savedCards[customerId] ?? null;
  }

  /** `DELETE …/customers/me/saved-card`. */
  forgetSavedCard(customerId: string): void {
    this.state.savedCards = Object.fromEntries(
      Object.entries(this.state.savedCards).filter(([owner]) => owner !== customerId),
    );
    this.#save();
  }

  /** What the kept card's next payments do (`__mock.setSavedCardOutcome('confirm')`). */
  setSavedCardOutcome(outcome: SavedCardOutcome): void {
    this.state.savedCardOutcome = outcome;
    this.#save();
  }

  /** Cards typed on the page, or only on the bank's. */
  setCardForm(on: boolean): void {
    this.state.cardForm = on;
    this.setRedsys(this.state.redsys);
  }

  setCardFormOutcome(outcome: CardFormOutcome): void {
    this.state.cardFormOutcome = outcome;
    this.#save();
  }

  /** `POST …/card-form`: Redsys's public test terminal, whose frame any site may show. */
  cardForm(): CardForm | Problem {
    if (!this.state.cardForm) return { code: 'featureDisabled', feature: 'cardForm' };
    const order = `${String(Date.now()).slice(-8)}MOCK`;
    return {
      frameUrl: 'https://sis-t.redsys.es:25443/sis/getInputNC',
      merchantCode: '999008881',
      terminal: '1',
      order,
      form: `mock-${order}`,
    };
  }

  /** `POST …/card-form-payment`, for the customer's order or a pay QR: the card typed pays, as `setCardFormOutcome` says. */
  payCardForm(order: Order | undefined, saveCard: boolean, payToken?: string): CardFormPayment | Problem {
    const refused = this.#bankRefusal('redsys');
    if (refused !== undefined) return refused;
    if (order === undefined) return { code: 'notFound' };
    const redirect = this.#redirectFor(order, payToken, saveCard);
    if (!('url' in redirect)) return redirect;
    const attempt = this.state.attempts.find((candidate) => candidate.paymentId === redirect.paymentId);
    if (attempt === undefined) return { code: 'notFound' };
    const payment = { paymentId: redirect.paymentId, amountCents: redirect.amountCents, currency: redirect.currency };
    switch (this.state.cardFormOutcome) {
      case 'paid':
        attempt.outcome = 'ok';
        this.#paycometNotify(attempt);
        return { outcome: 'paid', ...payment };
      case 'confirm':
        // The pretend page is the customer's bank's.
        return { outcome: 'confirm', redirect };
      case 'pending':
        attempt.outcome = 'ok';
        attempt.notifyAt = Date.now() + SAVED_CARD_PENDING_MS;
        this.#charging(attempt);
        if (!this.manual) this.#scheduleNotify(attempt);
        return { outcome: 'pending', ...payment };
      case 'refused':
        attempt.outcome = 'ko';
        this.#paycometNotify(attempt);
        return { outcome: 'refused' };
    }
  }

  /** The order a pay QR reaches. */
  payLinkOrder(token: string): Order | undefined {
    const link = this.state.payLinks.find((candidate) => candidate.token === token);
    return link === undefined ? undefined : this.order(link.orderId);
  }

  /** `POST …/saved-card-payment`: the kept card pays what the order owes, as `setSavedCardOutcome` says. */
  paySavedCard(orderId: string, customerId: string): SavedCardPayment | Problem {
    const refused = this.#bankRefusal('redsys');
    if (refused !== undefined) return refused;
    const order = this.order(orderId);
    if (order?.customerId !== customerId || this.state.savedCards[customerId] === undefined) {
      return { code: 'notFound' };
    }
    const redirect = this.#redirectFor(order);
    if (!('url' in redirect)) return redirect;
    const attempt = this.state.attempts.find((candidate) => candidate.paymentId === redirect.paymentId);
    if (attempt === undefined) return { code: 'notFound' };
    const payment = { paymentId: redirect.paymentId, amountCents: redirect.amountCents, currency: redirect.currency };
    const outcome = this.state.savedCardOutcome;
    switch (outcome) {
      case 'paid':
        attempt.outcome = 'ok';
        this.#paycometNotify(attempt);
        return { outcome: 'paid', ...payment };
      case 'confirm':
        // The pretend page is Redsys's, with no card to type: only «Pagar» or «Fallar».
        return { outcome: 'confirm', redirect };
      case 'pending':
        attempt.outcome = 'ok';
        attempt.notifyAt = Date.now() + SAVED_CARD_PENDING_MS;
        this.#charging(attempt);
        if (!this.manual) this.#scheduleNotify(attempt);
        return { outcome: 'pending', ...payment };
      case 'refused':
      case 'forgotten':
        attempt.outcome = 'ko';
        this.#paycometNotify(attempt);
        if (outcome === 'forgotten') this.forgetSavedCard(customerId);
        return { outcome: 'refused', forgotten: outcome === 'forgotten' };
    }
  }

  /** `POST …/bizum-request`: a request in the customer's bank app, accepted a few seconds on. */
  bizumRequest(orderId: string, customerId: string, phone: string): BizumRequest | Problem {
    const refused = this.#bankRefusal('redsys');
    if (refused !== undefined) return refused;
    if (!this.state.bizum) return { code: 'paymentProviderChanged', provider: 'stripe', reason: 'switched' };
    const order = this.order(orderId);
    if (order?.customerId !== customerId) return { code: 'notFound' };
    if (phone.replaceAll(/\s/gu, '').endsWith('99')) return { outcome: 'notBizum' };
    const redirect = this.#redirectFor(order);
    if (!('url' in redirect)) return redirect;
    const asked = this.order(orderId);
    if (asked !== undefined) {
      this.#update(
        asked,
        {
          payments: asked.payments.map((payment) =>
            payment.id === redirect.paymentId && payment.method === 'customerPhone'
              ? { ...payment, bizumRequest: true }
              : payment,
          ),
        },
        'order.payment_updated',
      );
    }
    const attempt = this.state.attempts.find((candidate) => candidate.paymentId === redirect.paymentId);
    if (attempt !== undefined) {
      attempt.outcome = 'ok';
      attempt.notifyAt = Date.now() + BIZUM_ACCEPT_MS;
      this.#save();
      if (!this.manual) this.#scheduleNotify(attempt);
    }
    return {
      outcome: 'sent',
      paymentId: redirect.paymentId,
      amountCents: redirect.amountCents,
      currency: 'eur',
      expiresAt: new Date(Date.now() + BIZUM_REQUEST_TTL_MS).toISOString(),
    };
  }

  /** `POST …/pay/{payToken}/payment-redirect`: a pay QR on the pretend page. */
  payLinkRedirect(token: string): PaymentRedirect | Problem {
    const refused = this.#bankRefusal();
    if (refused !== undefined) return refused;
    const link = this.state.payLinks.find((candidate) => candidate.token === token);
    const order = link === undefined ? undefined : this.order(link.orderId);
    if (order === undefined) return { code: 'notFound' };
    return this.#redirectFor(order, token);
  }

  /** A try for what the order owes. One still open on the page is superseded: PAYCOMET can't cancel it. */
  #redirectFor(order: Order, payToken?: string, saveCard = false): PaymentRedirect | Problem {
    if (beingCharged(order)) return { code: 'conflict' };
    const owes = order.money.balanceCents > 0;
    if (!(order.status === 'awaitingPayment' || ((order.status === 'placed' || order.status === 'ready') && owes))) {
      return { code: 'invalidTransition', orderId: order.id, orderStatus: order.status, command: 'payment.redirect' };
    }
    for (const attempt of this.state.attempts) {
      if (attempt.orderId === order.id && attempt.outcome === undefined) attempt.outcome = 'superseded';
    }
    const paymentId = ids('payment');
    const bank = this.#bank() ?? 'paycomet';
    const ref = bankRef(bank);
    const amount = order.money.balanceCents;
    this.#update(
      order,
      {
        money: { ...order.money, pendingCents: amount },
        payments: [
          ...order.payments.map((payment) =>
            payment.status === 'pending' ? { ...payment, status: 'cancelled' as const } : payment,
          ),
          {
            id: paymentId,
            orderId: order.id,
            method: 'customerPhone',
            ...bankFields(bank, ref),
            amountCents: amount,
            status: 'pending',
            createdAt: now(),
          },
        ],
      },
      'order.payment_updated',
    );
    return this.#attempt({
      ref,
      provider: bank,
      paymentId,
      orderId: order.id,
      amountCents: amount,
      ...(payToken === undefined ? {} : { payToken }),
      ...(saveCard && bank === 'redsys' ? { saveCard } : {}),
    });
  }

  /** What the pretend page shows for its `ref`. */
  paycometAttempt(ref: string): Readonly<PaycometAttempt> | undefined {
    return this.state.attempts.find((attempt) => attempt.ref === ref);
  }

  /**
   * «Pagar» or «Fallar» on the pretend page: KO's notification lands at once, OK's a moment after the return. Returns
   * where the API's return route would send the customer.
   */
  paycometFinish(ref: string, outcome: 'ok' | 'ko'): string | undefined {
    const attempt = this.state.attempts.find((candidate) => candidate.ref === ref);
    if (attempt === undefined) return undefined;
    // A superseded try's page still works: PAYCOMET can't cancel it.
    if (attempt.outcome === undefined || attempt.outcome === 'superseded') {
      attempt.outcome = outcome;
      if (outcome === 'ko') this.#paycometNotify(attempt);
      else attempt.notifyAt = Date.now() + NOTIFY_DELAY_MS;
      this.#save();
    }
    const query = `?payment=${outcome}&orderId=${attempt.orderId}`;
    return attempt.payToken === undefined
      ? `/${EVENT_SLUG}/comanda/${attempt.orderId}${query}`
      : `/${EVENT_SLUG}/pagar/${attempt.payToken}${query}`;
  }

  /**
   * How long the customer's stream takes to open on this tab (`__mock.slowCustomerStream(ms)`), as on a crowded
   * network: the page then shows before the customer's orders arrive.
   */
  customerStreamDelayMs(): number {
    const ms = Number(sessionStorage.getItem('comandes-mock-stream-delay'));
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  slowCustomerStream(ms: number): void {
    sessionStorage.setItem('comandes-mock-stream-delay', String(ms));
  }

  /** Lands every «Pagar» notification still on its way now (`__mock.paycometNotify()`), or just `ref`'s. */
  paycometNotify(ref?: string): void {
    for (const attempt of this.state.attempts) {
      if (ref === undefined || attempt.ref === ref) this.#paycometNotify(attempt);
    }
  }

  #scheduleNotify(attempt: PaycometAttempt): void {
    if (attempt.outcome !== 'ok' || attempt.notified === true || attempt.notifyAt === undefined) return;
    setTimeout(
      () => {
        this.#paycometNotify(attempt);
      },
      Math.max(0, attempt.notifyAt - Date.now()),
    );
  }

  /** PAYCOMET's notification: the payment succeeded (the order is placed, or its balance paid) or failed. */
  /** The bank was asked to charge the card, and its answer was lost: the payment is `confirming` until it says. */
  #charging(attempt: PaycometAttempt): void {
    this.#settle(attempt, { confirming: true });
  }

  /** The charge that was lost never reached the bank: it fails, and as with the API no stream says so. */
  loseCharge(): void {
    const attempt = this.state.attempts.at(-1);
    if (attempt === undefined) return;
    attempt.notified = true;
    this.#settle(attempt, { status: 'failed', failureReason: 'Redsys no ha arribat a fer el cobrament' });
  }

  /** Nobody could say what became of it for five minutes: it's let go, still pending, and the order can be paid again. */
  letGoCharge(): void {
    const attempt = this.state.attempts.at(-1);
    if (attempt !== undefined) this.#settle(attempt, {});
  }

  /** Changes the attempt's payment in place: the order is as new, and nobody's stream hears of it. */
  #settle(attempt: PaycometAttempt, change: { confirming?: true; status?: 'failed'; failureReason?: string }): void {
    this.state.orders = this.state.orders.map((order) =>
      order.id === attempt.orderId
        ? {
            ...order,
            payments: order.payments.map((payment) => {
              if (payment.id !== attempt.paymentId || payment.method !== 'customerPhone') return payment;
              return { ...answered(payment), ...change };
            }),
          }
        : order,
    );
    this.#save();
  }

  #paycometNotify(attempt: PaycometAttempt): void {
    if (attempt.notified === true || (attempt.outcome !== 'ok' && attempt.outcome !== 'ko')) return;
    attempt.notified = true;
    this.#save();
    const order = this.order(attempt.orderId);
    const payment = order?.payments.find((candidate) => candidate.id === attempt.paymentId);
    // An order that expired or was cancelled meanwhile: the API refunds it (`overpaid`); the mock lets it be. A
    // superseded try paid anyway counts toward the order, as with the API (only an excess would go back).
    if (order === undefined || payment === undefined || order.status === 'cancelled' || order.status === 'expired') {
      return;
    }
    if (payment.status !== 'pending' && payment.status !== 'cancelled') return;
    if (attempt.outcome === 'ko') {
      this.#update(
        order,
        {
          money: { ...order.money, pendingCents: cents(0) },
          payments: order.payments.map((candidate) =>
            candidate.id === payment.id
              ? { ...answered(candidate), status: 'failed' as const, failureReason: 'KO' }
              : candidate,
          ),
        },
        'order.payment_updated',
      );
      return;
    }
    // «Recorda-la»: Redsys keeps the card it was paid with, and says so with the payment.
    if (attempt.saveCard === true && order.customerId !== undefined) {
      this.state.savedCards = { ...this.state.savedCards, [order.customerId]: MOCK_SAVED_CARD };
      this.#save();
    }
    const succeededAt = now();
    const paidCents = cents(Math.min(order.money.dueCents, order.money.paidCents + payment.amountCents));
    const balanceCents = cents(order.money.dueCents - paidCents);
    const placed = order.status === 'awaitingPayment';
    const { hold, ...rest } = order;
    const released = hold !== undefined && balanceCents === 0;
    const updated = this.#update(
      released ? rest : order,
      {
        ...(released ? { releasedAt: succeededAt } : {}),
        ...(placed ? { status: 'placed' as const, number: this.#number(), placedAt: succeededAt } : {}),
        paymentState: balanceCents === 0 ? 'paid' : 'partlyPaid',
        money: { ...order.money, paidCents, balanceCents, pendingCents: cents(0) },
        payments: order.payments.map((candidate) =>
          candidate.id === payment.id
            ? { ...answered(candidate), status: 'succeeded' as const, succeededAt }
            : candidate,
        ),
      },
      placed ? 'order.placed' : 'order.payment_updated',
    );
    if (placed && updated.handover.kind === 'pickup' && updated.number !== undefined) {
      this.#emitBoard('preparing', updated.number);
    }
    this.#schedule(updated);
  }

  #emitEventUpdated(): void {
    this.#emitPublic({
      type: 'event.updated',
      seq: this.#nextSeq(),
      at: now(),
      event: { status: this.state.event.status, customerOrdering: this.state.event.customerOrdering },
    });
  }

  setPaused(paused: boolean): void {
    this.state.event = {
      ...this.state.event,
      customerOrdering: paused
        ? { paused, message: 'La barra està plena, torna-ho a provar en uns minuts' }
        : { paused },
    };
    this.#emitEventUpdated();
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
        // Nobody prepares it until it's collected.
        if (isOnHold(order)) return this.collect(order.id);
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

  /** What's left to pay, taken in cash by a member. */
  #settled(order: Order): Pick<Order, 'paymentState' | 'money' | 'payments'> {
    const at = now();
    return {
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
    };
  }

  #handOver(order: Order): Order {
    const at = now();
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
        ...(order.money.balanceCents > 0 ? this.#settled(order) : {}),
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

/** A bank's number for a try: PAYCOMET's `order` (letters and digits, 20 at most), or Redsys's order number (12). */
function bankRef(bank: Bank): string {
  if (bank === 'redsys') {
    const digits = Array.from(random(4), (byte) => String(byte % 10)).join('');
    return `${digits}${Array.from(random(8), (byte) => (byte % 36).toString(36).toUpperCase()).join('')}`;
  }
  return `MK${Array.from(random(12), (byte) => (byte % 36).toString(36)).join('')}`;
}

/** A try's payment fields for its bank. */
function bankFields(
  bank: Bank,
  ref: string,
): { provider: 'paycomet'; paycometOrder: string } | { provider: 'redsys'; redsysOrder: string } {
  return bank === 'redsys' ? { provider: 'redsys', redsysOrder: ref } : { provider: 'paycomet', paycometOrder: ref };
}

/** The order's station tickets, as the API shows them: worked out from its lines. */
function ticketsOf(order: Pick<Order, 'status' | 'lines'>): Order['tickets'] {
  return stationTickets(order).map((ticket) => ({ ...ticket, lineIds: [...ticket.lineIds] }));
}
