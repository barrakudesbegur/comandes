// A Quina Musical night against a local API (load/README.md): customers on their phones, members on theirs, the bar
// tablets, the ready boards and quina's cloud, compressed into --minutes. It measures each operation's latency and
// errors, the fan-out delay on every channel, the room's rows written and the server's CPU, and writes a summary.
//
//   node load/night.ts [--base http://localhost:8788] [--minutes 30] [--orders 400] [--customers 300] …
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { Api, type Auth, parse } from './lib/api.ts';
import { Metrics, percentiles } from './lib/metrics.ts';
import { Profiler } from './lib/profiler.ts';
import { canCustomerCancel, customerReadyIds, scenarioEntries } from './lib/scenario.ts';
import {
  BearerSession,
  IssuedCustomer,
  Me,
  Menu,
  MenuEntry,
  Order,
  OrderAndRefunds,
  OrderCreated,
  Orders,
  PaymentResult,
  SeedResult,
  SharedDeviceEnrolled,
  Station,
  type Stats,
  type StreamMessage,
  StreamTicket,
  WebhookEndpoints,
} from './lib/schemas.ts';
import { cpuMs, inspectorUrl, roomStats, workerdPids } from './lib/server.ts';
import { type Live, type OnMessage, openSocket, openSse } from './lib/streams.ts';

// Options --------------------------------------------------------------------------------------------------------------

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:8788' },
    origin: { type: 'string', default: 'http://localhost:8787' },
    minutes: { type: 'string', default: '30' },
    orders: { type: 'string', default: '400' },
    customers: { type: 'string', default: '300' },
    members: { type: 'string', default: '20' },
    tablets: { type: 'string', default: '3' },
    boards: { type: 'string', default: '2' },
    'public-share': { type: 'string', default: '1' },
    calibrate: { type: 'string', default: '20' },
    out: { type: 'string' },
  },
});

const ROOT = join(import.meta.dirname, '..');
const BASE = args.base;
/** The customer web app's requests carry the API's PUBLIC_ORIGIN (load/serve.sh keeps apps/api's). */
const PUBLIC_ORIGIN = args.origin;
const MINUTES = Number(args.minutes);
const NIGHT_MS = MINUTES * 60_000;
const ORDERS = Number(args.orders);
const CUSTOMERS = Number(args.customers);
const MEMBERS = Math.max(1, Number(args.members));
const TABLETS = Math.max(3, Number(args.tablets));
const BOARDS = Math.max(1, Number(args.boards));
const PUBLIC_SHARE = Number(args['public-share']);
const CALIBRATE = Number(args.calibrate);
/** The real night lasts about 4 hours: real-world delays (preparing, walking) are divided by this. */
const COMPRESSION = 240 / MINUTES;
const UNPAID_LIMIT_CENTS = 3000;

// Helpers --------------------------------------------------------------------------------------------------------------

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const random = (min: number, max: number) => min + Math.random() * (max - min);
const chance = (p: number) => Math.random() < p;
const round = (value: number, places = 0) => Math.round(value * 10 ** places) / 10 ** places;
function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}
/** A delay of `min`–`max` real seconds, compressed. */
const real = (min: number, max: number) => (random(min, max) * 1000) / COMPRESSION;
function shuffle<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, key: Math.random() }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);
}
/** Cash as people hand it over: often the next 5, 10, 20 or 50 € note. */
function tendered(amount: number): number {
  for (const note of [500, 1000, 2000, 5000]) if (amount <= note && chance(0.6)) return note;
  return amount;
}

const metrics = new Metrics();
const api = new Api(BASE, metrics);
// One stray rejection shouldn't end a 35-minute run: it's counted and shown in the report.
process.on('unhandledRejection', (reason) => {
  metrics.count('unhandled rejections');
  metrics.sampleError(`unhandled: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
});
const pending = new Set<Promise<unknown>>();
let nightStart = Date.now();
let dispatching = true;

/** Runs `task` at `offset` ms into the night, and keeps track of it for the drain. */
function at(offset: number, task: () => Promise<void>): void {
  const run = async () => {
    await sleep(Math.max(0, nightStart + offset - Date.now()));
    try {
      await task();
    } catch (error) {
      metrics.count('script errors');
      metrics.sampleError(`script: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    }
  };
  const promise = run();
  pending.add(promise);
  void promise.finally(() => pending.delete(promise));
}
const later = (delay: number, task: () => Promise<void>) => {
  at(Date.now() - nightStart + delay, task);
};

// The cast -------------------------------------------------------------------------------------------------------------

interface Member {
  readonly id: string;
  readonly token: string;
  busy: boolean;
}
interface Tablet {
  readonly token: string;
  readonly stationId: string;
}
interface Customer {
  readonly index: number;
  readonly auth: Auth;
  token?: string;
  openOrder?: Tracked;
  orders: number;
  /** Orders this customer's stream showed ready, and who waits for that. */
  readonly seenReady: Set<string>;
  readonly waiters: Map<string, () => void>;
}
type OrderKind = 'customer' | 'spot' | 'memberDelivery' | 'memberPickup';
interface Tracked {
  readonly id: string;
  readonly kind: OrderKind;
  readonly customer?: Customer;
  order: Order;
  readyHandled: boolean;
  closed: boolean;
  readonly alcoholLines: readonly string[];
}

const members: Member[] = [];
const tablets: Tablet[] = [];
const customers: Customer[] = [];
const tracked = new Map<string, Tracked>();
const lives: Live[] = [];
let deliveries: Tracked[] = [];
let admin: Member = { id: '', token: '', busy: false };
let eventId = '';
let barra = '';
let cuina = '';
let secretKey = '';
let publishableKey = '';
let seeded: SeedResult['events'][number] | undefined;
let menu: MenuEntry[] = [];
let seededAt = 0;

const eventPath = (path: string) => `/v1/events/${eventId}${path}`;
const actingFor = (tablet: Tablet): Auth => ({ bearer: tablet.token, acting: pick(members).id });
const memberAuth = (member: Member): Auth => ({ bearer: member.token });
const tabletsAt = (stationId: string) => tablets.filter((tablet) => tablet.stationId === stationId);
const tables = () => seeded?.tables ?? [];

// Fan-out from the command sent: a command's response names its order's `seq`, which the channels carry. The room
// fans out before it answers, so most messages arrive before the response: they wait in `early` until it does.
const sentBySeq = new Map<number, number>();
const early = new Map<number, { first: number; times: number[] }>();
const FROM_SENT = 'any channel, from the command sent';

const correlate: OnMessage = (message: StreamMessage, receivedAt: number) => {
  // A stream's first message carries the room's latest `seq` too, without being that command's fan-out.
  if (message.type === 'snapshot' || message.type === 'resumed') return;
  const sentAt = sentBySeq.get(message.seq);
  if (sentAt !== undefined) {
    metrics.fanout(FROM_SENT, receivedAt - sentAt);
    return;
  }
  const waiting = early.get(message.seq);
  if (waiting === undefined) early.set(message.seq, { first: receivedAt, times: [receivedAt] });
  else waiting.times.push(receivedAt);
};

function noteSent(seq: number, sentAt: number): void {
  sentBySeq.set(seq, sentAt);
  for (const receivedAt of early.get(seq)?.times ?? []) metrics.fanout(FROM_SENT, receivedAt - sentAt);
  early.delete(seq);
}

const pruning = setInterval(() => {
  const cutoff = Date.now() - 15_000;
  for (const [seq, waiting] of early) if (waiting.first < cutoff) early.delete(seq);
}, 5000);

// Orders ---------------------------------------------------------------------------------------------------------------

function close(entry: Tracked, status: string): void {
  if (entry.closed) return;
  entry.closed = true;
  if (entry.customer?.openOrder === entry) delete entry.customer.openOrder;
  metrics.count(`orders ${status}`);
}

/** Takes in an order from a response (with when it was sent) or from the member socket. */
function absorb(order: Order, sentAt?: number): void {
  if (sentAt !== undefined) noteSent(order.seq, sentAt);
  const entry = tracked.get(order.id);
  if (entry === undefined || order.version < entry.order.version) return;
  entry.order = order;
  if (order.status === 'handedOver' || order.status === 'cancelled' || order.status === 'expired') {
    close(entry, order.status);
  } else if (order.status === 'placed') {
    entry.readyHandled = false; // «Desfer» brought it back
  } else if (order.status === 'ready' && !entry.readyHandled) {
    entry.readyHandled = true;
    onReady(entry);
  }
}

function track(kind: OrderKind, order: Order, sentAt: number, customer?: Customer): Tracked {
  const alcoholic = new Set(menu.filter((entry) => entry.alcohol).map((entry) => entry.id));
  const entry: Tracked = {
    id: order.id,
    kind,
    ...(customer === undefined ? {} : { customer }),
    order,
    readyHandled: false,
    closed: false,
    alcoholLines: order.lines.filter((line) => alcoholic.has(line.menuEntryId ?? '')).map((line) => line.id),
  };
  tracked.set(order.id, entry);
  if (order.tickets.some((ticket) => ticket.stationId === cuina)) {
    metrics.count('orders with a Cuina ticket');
    if (order.tickets.some((ticket) => ticket.stationId === barra)) {
      metrics.count('orders with Barra and Cuina tickets');
    }
  }
  if (customer !== undefined) customer.openOrder = entry;
  absorb(order, sentAt);
  for (const ticket of order.tickets) {
    if (ticket.status === 'ready') continue;
    const prep = ticket.stationId === cuina ? real(60, 240) : real(20, 90);
    later(prep, () => markReady(entry, ticket.stationId));
  }
  return entry;
}

function onSale(entry: MenuEntry): boolean {
  const { kind, remaining } = entry.availability;
  return kind === 'available' || (kind === 'limited' && (remaining ?? 0) > 0);
}

interface LineInput {
  readonly kind: 'menuEntry';
  readonly menuEntryId: string;
  readonly variantId: string;
  readonly optionIds: string[];
  readonly quantity: number;
}

function line(entry: MenuEntry, quantity: number): { input: LineInput; cents: number } {
  const variant = pick(entry.variants);
  const optionIds: string[] = [];
  let cents = variant.priceCents;
  for (const group of entry.optionGroups) {
    for (const option of group.options.filter((candidate) => !candidate.soldOut).slice(0, group.min)) {
      optionIds.push(option.id);
      cents += option.priceDeltaCents;
    }
  }
  return {
    input: { kind: 'menuEntry', menuEntryId: entry.id, variantId: variant.id, optionIds, quantity },
    cents: cents * quantity,
  };
}

/** A cart: quina's cards in 40 % of customer orders, otherwise 1–3 drinks or food, under the 30 € unpaid limit. */
function cart(forCustomer: boolean, from: readonly MenuEntry[]): { lines: LineInput[]; total: number } {
  const cardIds = new Set([seeded?.cards.normal.entryId, seeded?.cards.especial.entryId]);
  const available = from.filter((entry) => onSale(entry) && (!forCustomer || entry.customerVisible));
  const cards = available.filter((entry) => cardIds.has(entry.id));
  const rest = available.filter((entry) => !cardIds.has(entry.id));
  const chosen: { input: LineInput; cents: number }[] = [];
  if (forCustomer && cards.length > 0 && chance(0.4)) {
    chosen.push(line(pick(cards), chance(0.7) ? 1 : 2));
  } else {
    const count = 1 + Math.floor(Math.random() * 3);
    for (const entry of shuffle(rest).slice(0, count)) chosen.push(line(entry, chance(0.75) ? 1 : 2));
  }
  let total = chosen.reduce((sum, item) => sum + item.cents, 0);
  while (total > UNPAID_LIMIT_CENTS && chosen.length > 1) total -= chosen.pop()?.cents ?? 0;
  return { lines: chosen.map((item) => item.input), total };
}

const CUSTOMER_EXPECTED = ['soldOut', 'priceChanged', 'unavailable', 'optionSoldOut', 'unpaidLimitReached'];

async function customerOrder(customer: Customer): Promise<void> {
  let view = menu;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { lines, total } = cart(true, view);
    if (lines.length === 0) return;
    const handover = chance(0.6)
      ? { kind: 'delivery', destination: { kind: 'table', tableId: pick(tables()).id } }
      : { kind: 'pickup' };
    const auth: Auth = customer.token === undefined ? customer.auth : { ...customer.auth, bearer: customer.token };
    const op = attempt === 0 ? 'orders.create (customer)' : 'orders.create (customer, retry)';
    const result = await api.call(op, eventPath('/orders'), {
      auth,
      idempotent: true,
      expected: CUSTOMER_EXPECTED,
      body: {
        lines,
        handover,
        paymentChoice: 'atHandover',
        customerName: `C${String(customer.index)}`,
        expectedTotalCents: total,
      },
    });
    if (result.ok) {
      const created = parse(op, OrderCreated, result.body);
      customer.orders += 1;
      if (created.customer !== undefined) {
        customer.token = created.customer.token;
        openCustomerStream(customer);
      }
      const entry = track('customer', created.order, result.sentAt, customer);
      if (chance(0.03)) later(real(10, 60), () => customerCancel(entry));
      return;
    }
    if (result.code !== 'priceChanged' && result.code !== 'soldOut' && result.code !== 'unavailable') return;
    // The phone shows the new menu, and the customer tries again.
    const fresh = await api.call('menu.get (customer)', eventPath('/menu'), { auth: customer.auth });
    if (!fresh.ok) return;
    view = parse('menu.get', Menu, fresh.body).entries;
  }
}

async function memberOrder(kind: Exclude<OrderKind, 'customer'>): Promise<void> {
  const member = pick(members);
  const onTablet = kind === 'spot' && chance(0.5);
  const auth: Auth = onTablet ? actingFor(pick(tabletsAt(barra))) : memberAuth(member);
  // A sale at the bar is mostly drinks, with a kitchen order now and then.
  const view = menu.filter((entry) => entry.stationId === barra || chance(0.1));
  const { lines } = cart(false, view);
  if (lines.length === 0) return;
  const handover =
    kind === 'spot'
      ? { kind: 'onTheSpot' }
      : kind === 'memberPickup'
        ? { kind: 'pickup' }
        : { kind: 'delivery', destination: { kind: 'table', tableId: pick(tables()).id } };
  const op = `orders.create (member, ${kind}${onTablet ? ', tablet' : ''})`;
  const result = await api.call(op, eventPath('/orders'), {
    auth,
    idempotent: true,
    expected: ['soldOut', 'unavailable', 'optionSoldOut'],
    body: {
      lines,
      handover,
      ...(kind === 'memberPickup' ? { customerName: `M${String(members.indexOf(member))}` } : {}),
    },
  });
  if (!result.ok) return;
  const entry = track(kind, parse(op, OrderCreated, result.body).order, result.sentAt);
  // At the till (and for a pickup a member takes down) the customer pays now; a member's delivery at the table.
  if (kind === 'spot' || kind === 'memberPickup') await pay(entry, auth, kind === 'spot' ? 'till' : 'upfront');
}

/** Pays what the order owes: cash (with change) or the Datàfon. True when nothing is left to pay. */
async function pay(entry: Tracked, auth: Auth, where: string): Promise<boolean> {
  const amount = entry.order.money.balanceCents;
  if (amount <= 0) return true;
  const cash = chance(0.75);
  const op = `payments.create (${cash ? 'cash' : 'Datàfon'}, ${where})`;
  const result = await api.call(op, eventPath(`/orders/${entry.id}/payments`), {
    auth,
    idempotent: true,
    expected: ['invalidTransition', 'amountTooHigh'],
    body: cash
      ? { method: 'cash', amountCents: amount, tenderedCents: tendered(amount) }
      : { method: 'externalTerminal', amountCents: amount },
  });
  if (!result.ok) return false;
  parse(op, PaymentResult, result.body);
  entry.order = {
    ...entry.order,
    money: { ...entry.order.money, balanceCents: 0, paidCents: entry.order.money.dueCents },
  };
  return true;
}

async function markReady(entry: Tracked, stationId: string): Promise<void> {
  if (entry.closed) return;
  const options = { auth: actingFor(pick(tabletsAt(stationId))), idempotent: true, expected: ['invalidTransition'] };
  const result = await api.call('tickets.ready', eventPath(`/orders/${entry.id}/tickets/${stationId}/ready`), options);
  if (!result.ok) return;
  const order = parse('tickets.ready', Order, result.body);
  if (order.status === 'ready' && chance(0.02)) {
    // «Desfer»: a mistaken «Llest», undone, and marked again a little later.
    const path = eventPath(`/orders/${entry.id}/tickets/${stationId}/unready`);
    const undone = await api.call('tickets.unready', path, options);
    if (undone.ok) {
      noteSent(order.seq, result.sentAt);
      absorb(parse('tickets.unready', Order, undone.body), undone.sentAt);
      later(real(5, 20), () => markReady(entry, stationId));
      return;
    }
  }
  absorb(order, result.sentAt);
}

function onReady(entry: Tracked): void {
  const kind = entry.order.handover.kind;
  if (kind === 'onTheSpot') return; // handed over by itself
  if (kind === 'delivery') {
    if (!deliveries.includes(entry)) deliveries.push(entry);
    return;
  }
  // A pickup: the customer sees «Llest» on their stream and walks to the bar.
  const customer = entry.customer;
  later(0, async () => {
    if (customer?.token !== undefined) {
      const seen = await new Promise<boolean>((resolve) => {
        if (customer.seenReady.has(entry.id)) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => {
          customer.waiters.delete(entry.id);
          resolve(false);
        }, 30_000);
        customer.waiters.set(entry.id, () => {
          clearTimeout(timer);
          customer.waiters.delete(entry.id);
          resolve(true);
        });
      });
      metrics.count(seen ? 'pickups: ready seen on the customer stream' : 'pickups: ready NOT seen within 30 s');
    }
    await sleep(real(30, 120));
    await handOverAtBar(entry);
  });
}

async function handOverAtBar(entry: Tracked): Promise<void> {
  if (entry.closed || entry.order.status !== 'ready') return;
  const auth = actingFor(pick(tabletsAt(barra)));
  if (entry.alcoholLines.length > 0 && entry.order.lines.length > 1 && chance(0.05)) {
    // The ID check fails: the alcohol line comes off before paying.
    const path = eventPath(`/orders/${entry.id}/lines/${pick(entry.alcoholLines)}/remove`);
    const removed = await api.call('orders.removeLine (idCheckFailed)', path, {
      auth,
      idempotent: true,
      ifMatch: entry.order.version,
      expected: ['versionConflict', 'invalidTransition'],
      body: { reason: 'idCheckFailed' },
    });
    if (removed.ok) absorb(parse('orders.removeLine', OrderAndRefunds, removed.body).order, removed.sentAt);
  }
  if (!(await pay(entry, auth, 'pickup'))) return;
  const result = await api.call('orders.handOver', eventPath(`/orders/${entry.id}/hand-over`), {
    auth,
    idempotent: true,
    expected: ['invalidTransition'],
  });
  if (result.ok) absorb(parse('orders.handOver', Order, result.body), result.sentAt);
}

/** «Per portar»: a free member takes up to three ready deliveries, walks, and gets paid at the table. */
async function dispatchDeliveries(): Promise<void> {
  while (dispatching) {
    await sleep(real(5, 20));
    deliveries = deliveries.filter((entry) => !entry.closed);
    const ready = deliveries.filter((entry) => entry.order.status === 'ready');
    const member = members.find((candidate) => !candidate.busy);
    if (ready.length === 0 || member === undefined) continue;
    const batch = ready.slice(0, 1 + Math.floor(Math.random() * 3));
    deliveries = deliveries.filter((entry) => !batch.includes(entry));
    member.busy = true;
    later(0, async () => {
      try {
        await deliver(member, batch);
      } finally {
        member.busy = false;
      }
    });
  }
}

async function deliver(member: Member, batch: readonly Tracked[]): Promise<void> {
  const taken = await api.call('orders.take', eventPath('/orders/take'), {
    auth: memberAuth(member),
    idempotent: true,
    expected: ['invalidTransition'],
    body: { orderIds: batch.map((entry) => entry.id) },
  });
  if (!taken.ok) {
    // One was cancelled or undone meanwhile (all or nothing): the rest go back to the list.
    for (const entry of batch) if (!entry.closed) deliveries.push(entry);
    return;
  }
  for (const order of parse('orders.take', Orders, taken.body).orders) absorb(order, taken.sentAt);
  await sleep(real(30, 90));
  for (const entry of batch) {
    if (entry.closed) continue;
    if (entry.order.money.balanceCents > 0) {
      // A payment that settles a taken delivery hands it over.
      if (await pay(entry, memberAuth(member), 'table')) close(entry, 'handedOver');
      continue;
    }
    const result = await api.call('orders.handOver', eventPath(`/orders/${entry.id}/hand-over`), {
      auth: memberAuth(member),
      idempotent: true,
      expected: ['invalidTransition'],
    });
    if (result.ok) absorb(parse('orders.handOver', Order, result.body), result.sentAt);
  }
}

async function customerCancel(entry: Tracked): Promise<void> {
  const customer = entry.customer;
  if (entry.closed || customer?.token === undefined) return;
  if (!canCustomerCancel(entry.order)) {
    metrics.count('customer cancellations skipped: already ready or partially handed over');
    return;
  }
  const result = await api.call('orders.cancel (customer)', eventPath(`/orders/${entry.id}/cancel`), {
    auth: { ...customer.auth, bearer: customer.token },
    ifMatch: entry.order.version,
    expected: ['invalidTransition', 'versionConflict', 'cancelNeedsBar'],
    body: { reason: "M'he equivocat" },
  });
  if (result.ok) absorb(parse('orders.cancel', Order, result.body), result.sentAt);
}

async function memberReject(): Promise<void> {
  const placed = [...tracked.values()].filter((entry) => !entry.closed && entry.order.status === 'placed');
  if (placed.length === 0) return;
  const entry = pick(placed);
  const result = await api.call('orders.reject', eventPath(`/orders/${entry.id}/reject`), {
    auth: memberAuth(pick(members)),
    idempotent: true,
    ifMatch: entry.order.version,
    expected: ['invalidTransition', 'versionConflict', 'approvalRequired'],
    body: { reason: 'No en queda' },
  });
  if (result.ok) absorb(parse('orders.reject', Order, result.body), result.sentAt);
}

/** The manager opens a handed-over order and refunds part of it. */
async function refund(): Promise<void> {
  const paid = [...tracked.values()].filter(
    (entry) => entry.order.status === 'handedOver' && entry.order.money.paidCents >= 100,
  );
  if (paid.length === 0) return;
  const entry = pick(paid);
  const got = await api.call('orders.get (manager)', eventPath(`/orders/${entry.id}`), { auth: memberAuth(admin) });
  if (!got.ok) return;
  const order = parse('orders.get', Order, got.body);
  if (order.money.paidCents <= 0) return;
  const result = await api.call('refunds.create', eventPath(`/orders/${entry.id}/refunds`), {
    auth: memberAuth(admin),
    idempotent: true,
    ifMatch: order.version,
    expected: ['refundTooHigh', 'versionConflict'],
    body: { kind: 'amount', amountCents: Math.min(order.money.paidCents, 200), reason: 'complaint' },
  });
  if (result.ok) absorb(parse('refunds.create', OrderAndRefunds, result.body).order, result.sentAt);
}

// Menu changes ---------------------------------------------------------------------------------------------------------

async function patchEntry(op: string, auth: Auth, entryId: string, body: object): Promise<void> {
  const result = await api.call(op, eventPath(`/menu/entries/${entryId}`), { method: 'PATCH', auth, body });
  if (!result.ok) return;
  const entry = parse(op, MenuEntry, result.body);
  menu = menu.map((candidate) => (candidate.id === entry.id ? entry : candidate));
}

/** quina's cloud: each round takes the cards off sale, then puts them back at the round's price. */
async function quinaRound(index: number, interval: number): Promise<void> {
  const cards = seeded?.cards;
  if (cards === undefined) return;
  const auth: Auth = { bearer: secretKey };
  for (const card of [cards.normal, cards.especial]) {
    const availability = { kind: 'unavailable', reason: 'Ronda en joc' };
    await patchEntry('menu.patch (quina)', auth, card.entryId, { availability });
  }
  await sleep(interval * 0.3);
  for (const card of [cards.normal, cards.especial]) {
    const priceCents = card === cards.normal ? 1000 + 100 * (index % 5) : 400 + 50 * (index % 4);
    await patchEntry('menu.patch (quina)', auth, card.entryId, {
      prices: { variants: [{ variantId: card.variantId, priceCents }] },
      availability: { kind: 'available' },
    });
  }
}

// Streams --------------------------------------------------------------------------------------------------------------

function openCustomerStream(customer: Customer): void {
  if (customer.token === undefined) return;
  lives.push(
    openSse({
      url: `${BASE}${eventPath('/customers/me/stream')}`,
      headers: api.headers({ ...customer.auth, bearer: customer.token }),
      channel: 'SSE customer',
      metrics,
      onMessage: (message, receivedAt) => {
        correlate(message, receivedAt);
        for (const id of customerReadyIds(message)) {
          customer.seenReady.add(id);
          customer.waiters.get(id)?.();
        }
      },
    }),
  );
}

function openPublicStream(channel: string, auth: Auth, onMessage: OnMessage): Live {
  const live = openSse({
    url: `${BASE}${eventPath('/stream')}`,
    headers: api.headers(auth),
    channel,
    metrics,
    onMessage,
  });
  lives.push(live);
  return live;
}

async function memberSocketUrl(auth: Auth): Promise<string> {
  const result = await api.call('stream-tickets.create', '/v1/stream-tickets', {
    auth,
    body: { eventId, stream: 'live' },
  });
  if (!result.ok) throw new Error(`No stream ticket: ${JSON.stringify(result.body)}`);
  const { ticket } = parse('stream-tickets.create', StreamTicket, result.body);
  return `${BASE.replace(/^http/u, 'ws')}${eventPath('/live')}?ticket=${encodeURIComponent(ticket)}`;
}

// Setup ----------------------------------------------------------------------------------------------------------------

async function signIn(email: string, name: string, isAdmin: boolean): Promise<Member> {
  const result = await api.call('auth.dev-session', '/v1/auth/dev-session', {
    body: { email, name, admin: isAdmin, device: { platform: 'ios', name } },
  });
  const session = parse('auth.dev-session', BearerSession, result.body);
  const me = await api.call('me.get', '/v1/me', { auth: { bearer: session.accessToken } });
  return { id: parse('me.get', Me, me.body).member.id, token: session.accessToken, busy: false };
}

/**
 * The seed gives quina's client its webhook endpoint at quina's real URL, in every environment: a local run must
 * never deliver there (they'd fail, retry, and write retry rows the real night wouldn't). So it's disabled before any
 * order, and the night starts once the room's 60 s cache of the endpoints has run out. docs/ops/load-test.md adds
 * what successful deliveries cost.
 */
async function disableWebhooks(clientId: string): Promise<void> {
  const path = `/v1/api-clients/${clientId}/webhook-endpoints`;
  const listed = await api.call('webhook-endpoints.list', path, { auth: memberAuth(admin) });
  for (const endpoint of parse('webhook-endpoints.list', WebhookEndpoints, listed.body).items) {
    if (!endpoint.enabled) continue;
    const disabled = await api.call('webhook-endpoints.update', `${path}/${endpoint.id}`, {
      method: 'PUT',
      auth: memberAuth(admin),
      body: { url: endpoint.url, eventTypes: endpoint.eventTypes, enabled: false },
    });
    if (!disabled.ok) throw new Error(`Could not disable the webhook endpoint ${endpoint.url}: stopping`);
  }
}

type ScenarioEntries = ReturnType<typeof scenarioEntries>;

async function setup(): Promise<ScenarioEntries> {
  const vars = readFileSync(join(ROOT, 'apps', 'api', '.dev.vars'), 'utf8');
  const seedToken = /^SEED_TOKEN=(.+)$/mu.exec(vars)?.[1]?.trim();
  if (seedToken === undefined) throw new Error('No SEED_TOKEN in apps/api/.dev.vars');
  const seed = await api.call('internal seed', '/v1/internal/seed', {
    headers: { 'comandes-seed-token': seedToken },
    body: { issueSecretKey: true },
  });
  if (!seed.ok) throw new Error(`The seed failed: ${JSON.stringify(seed.body)}`);
  const result = parse('seed', SeedResult, seed.body);
  seeded = result.events.find((event) => event.key === 'quina');
  if (seeded === undefined) throw new Error('No quina event in the seed');
  eventId = seeded.id;
  barra = seeded.stationId;
  secretKey = result.apiClient.secretKey;
  publishableKey = result.apiClient.publishableKey;

  // Synthetic @barrakudesbegur.org accounts (as the API tests use): association members may work at any event.
  seededAt = Date.now();
  admin = await signIn('load-admin@barrakudesbegur.org', 'Encarregada', true);
  await disableWebhooks(result.apiClient.id);
  for (let i = 0; i < MEMBERS; i += 1) {
    members.push(await signIn(`load-member-${String(i)}@barrakudesbegur.org`, `Membre ${String(i)}`, false));
  }

  // Move one prepared item to a kitchen, so some orders wait on two stations.
  const station = await api.call('stations.create', eventPath('/stations'), {
    auth: memberAuth(admin),
    idempotent: true,
    body: { name: 'Cuina' },
  });
  cuina = parse('stations.create', Station, station.body).id;
  const fetched = await api.call('menu.get (customer)', eventPath('/menu'), { auth: { client: publishableKey } });
  menu = parse('menu.get', Menu, fetched.body).entries;
  const entries = scenarioEntries(menu);
  await patchEntry('menu.patch (manager)', memberAuth(admin), entries.kitchen.id, {
    stationId: cuina,
    availability: { kind: 'limited', remaining: 40 },
  });
  const kitchen = menu.find((entry) => entry.id === entries.kitchen.id);
  if (
    kitchen?.stationId !== cuina ||
    kitchen.availability.kind !== 'limited' ||
    kitchen.availability.remaining !== 40
  ) {
    throw new Error(`Could not set up Cuina and limited stock for ${entries.kitchen.name}`);
  }

  // The bar tablets: two at the bar, the rest in the kitchen. Enrolling ends the manager's session on that device.
  for (let i = 0; i < TABLETS; i += 1) {
    const enroller = await signIn('load-admin@barrakudesbegur.org', `Tauleta ${String(i)}`, true);
    const stationId = i < 2 ? barra : cuina;
    const enrolled = await api.call('shared-devices.enroll', eventPath('/shared-devices'), {
      auth: memberAuth(enroller),
      body: { stationId, name: `Tauleta ${String(i)}` },
    });
    const token = parse('shared-devices.enroll', SharedDeviceEnrolled, enrolled.body).session.accessToken;
    tablets.push({ token, stationId });
  }

  // Everyone's live channels. The first member's socket keeps the script's view of the orders fresh (If-Match).
  const opening: Promise<void>[] = [];
  members.forEach((member, index) => {
    const live = openSocket({
      url: () => memberSocketUrl(memberAuth(member)),
      channel: 'WS member',
      metrics,
      onMessage: (message, receivedAt) => {
        correlate(message, receivedAt);
        if (index !== 0 || message.type !== 'order.upserted') return;
        const order = Order.safeParse(message.order);
        if (order.success) absorb(order.data);
      },
    });
    lives.push(live);
    opening.push(live.ready);
  });
  for (const tablet of tablets) {
    const live = openSocket({
      url: () => memberSocketUrl(actingFor(tablet)),
      channel: 'WS tablet',
      metrics,
      onMessage: correlate,
    });
    lives.push(live);
    opening.push(live.ready);
  }
  for (let i = 0; i < BOARDS; i += 1) {
    const live = openPublicStream('SSE ready board', {}, (message, receivedAt) => {
      correlate(message, receivedAt);
      if (i !== 0 || message.type !== 'menu.entry_updated') return;
      // The customers' menu follows the public stream, as the customer app's does.
      const entry = MenuEntry.safeParse(message.entry);
      if (entry.success) menu = menu.map((candidate) => (candidate.id === entry.data.id ? entry.data : candidate));
    });
    opening.push(live.ready);
  }
  await Promise.all(opening);
  return entries;
}

// The night ------------------------------------------------------------------------------------------------------------

function schedule({ soldOut, kitchen }: ScenarioEntries): void {
  // Customers arrive over the first half. Half use quina's app (its client key), half the customer web app (same
  // origin). A third get a token before ordering (quina's app signs them in); the rest get one with their first order.
  for (let i = 0; i < CUSTOMERS; i += 1) {
    const customer: Customer = {
      index: i,
      auth: i % 2 === 0 ? { client: publishableKey } : { origin: PUBLIC_ORIGIN },
      orders: 0,
      seenReady: new Set(),
      waiters: new Map(),
    };
    at(random(0, 0.5) * NIGHT_MS, async () => {
      await api.call('menu.get (customer)', eventPath('/menu'), { auth: customer.auth });
      if (chance(PUBLIC_SHARE)) openPublicStream('SSE public (customer)', customer.auth, correlate);
      if (i % 3 === 0) {
        const issued = await api.call('customers.create', eventPath('/customers'), {
          auth: customer.auth,
          idempotent: true,
        });
        if (issued.ok) {
          customer.token = parse('customers.create', IssuedCustomer, issued.body).token;
          openCustomerStream(customer);
        }
      }
      customers.push(customer);
    });
  }

  // The orders: 65 % customers, then the till, members' deliveries and pickups; busiest mid-night.
  const kinds: OrderKind[] = [];
  for (let i = 0; i < ORDERS; i += 1) {
    const share = i / ORDERS;
    kinds.push(share < 0.65 ? 'customer' : share < 0.875 ? 'spot' : share < 0.95 ? 'memberDelivery' : 'memberPickup');
  }
  for (const kind of shuffle(kinds)) {
    const offset = (0.03 + 0.87 * ((Math.random() + Math.random()) / 2)) * NIGHT_MS;
    at(offset, async () => {
      if (kind !== 'customer') {
        await memberOrder(kind);
        return;
      }
      const free = customers.filter((customer) => customer.openOrder === undefined);
      const fresh = free.filter((customer) => customer.orders === 0);
      const customer = fresh.length > 0 && chance(0.85) ? pick(fresh) : free.length > 0 ? pick(free) : undefined;
      await (customer === undefined ? memberOrder('spot') : customerOrder(customer));
    });
  }

  // quina's rounds, the manager's sold-outs and restock, refunds, rejections and a look at the metrics.
  const rounds = 30;
  const interval = NIGHT_MS / rounds;
  for (let index = 0; index < rounds; index += 1) at(index * interval + 1000, () => quinaRound(index, interval));
  const manager = memberAuth(admin);
  at(0.25 * NIGHT_MS, () =>
    patchEntry('menu.patch (manager)', manager, soldOut.id, { availability: { kind: 'soldOut' } }),
  );
  at(0.55 * NIGHT_MS, () =>
    patchEntry('menu.patch (manager)', manager, soldOut.id, { availability: { kind: 'available' } }),
  );
  at(0.65 * NIGHT_MS, () =>
    patchEntry('menu.patch (manager)', manager, kitchen.id, {
      availability: { kind: 'limited', remaining: 20 },
    }),
  );
  for (let i = 0; i < Math.round(ORDERS * 0.02); i += 1) at(random(0.3, 0.95) * NIGHT_MS, refund);
  for (let i = 0; i < Math.round(ORDERS * 0.01); i += 1) at(random(0.1, 0.9) * NIGHT_MS, memberReject);
  for (let i = 1; i <= 15; i += 1) {
    at((i / 15) * NIGHT_MS - 2000, async () => {
      await api.call('metrics.get (manager)', eventPath('/metrics'), { auth: manager });
    });
  }
}

// Calibration ----------------------------------------------------------------------------------------------------------

interface Phase {
  readonly op: string;
  readonly runs: number;
  /** The isolate's JavaScript (Worker + room), from the profiler: what Workers bill as CPU. */
  readonly isolateCpuMsPerOp: number | undefined;
  /** The whole workerd process (also the dev proxy, local D1, rate-limit simulation): an upper bound. */
  readonly processCpuMsPerOp: number;
  readonly rowsPerOp: number;
  readonly p50Ms: number;
}

/**
 * After the night, with every stream still open: each operation alone, N times in a row, for its CPU time and rows.
 * The fan-out to every open stream is part of each command's CPU.
 */
async function calibrate(
  pids: readonly number[],
  profiler: Profiler | undefined,
  { water, beer }: ScenarioEntries,
): Promise<Phase[]> {
  const phases: Phase[] = [];
  const phase = async (op: string, run: (i: number) => Promise<boolean>): Promise<void> => {
    const before = await readRows();
    const cpu = cpuMs(pids);
    const profiling = await profiler?.start(250).then(
      () => true,
      () => false,
    );
    const latencies: number[] = [];
    let runs = 0;
    for (let i = 0; i < CALIBRATE; i += 1) {
      const started = performance.now();
      if (await run(i)) runs += 1;
      latencies.push(performance.now() - started);
    }
    const sample = profiling === true ? await profiler?.stop().catch(() => undefined) : undefined;
    const spent = cpuMs(pids) - cpu;
    const after = await readRows();
    phases.push({
      op,
      runs,
      isolateCpuMsPerOp: sample === undefined || runs === 0 ? undefined : round(sample.busyMs / runs, 2),
      processCpuMsPerOp: runs === 0 ? 0 : round(spent / runs, 1),
      rowsPerOp: runs === 0 ? 0 : round((after.rowsWritten - before.rowsWritten) / runs, 1),
      p50Ms: round(percentiles(latencies).p50, 1),
    });
  };
  const card = seeded?.cards.normal;
  if (card === undefined) throw new Error('No Quina card for calibration');
  const tablet = pick(tabletsAt(barra));
  const quina: Auth = { client: publishableKey };
  const tokens: string[] = [];
  const deliveryOrders: Order[] = [];
  const spotOrders: Order[] = [];
  const call = (path: string, options: Parameters<typeof api.call>[2]) => api.call('calibration', path, options);

  await phase('GET /menu (customer)', async () => (await call(eventPath('/menu'), { auth: quina })).ok);
  await phase('customers.create', async () => {
    const issued = await call(eventPath('/customers'), { auth: quina, idempotent: true });
    if (issued.ok) tokens.push(parse('customers.create', IssuedCustomer, issued.body).token);
    return issued.ok;
  });
  await phase('orders.create (customer, delivery, at handover)', async (i) => {
    const token = tokens[i];
    if (token === undefined) return false;
    const item = line(water, 1);
    const result = await call(eventPath('/orders'), {
      auth: { ...quina, bearer: token },
      idempotent: true,
      body: {
        lines: [item.input],
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: pick(tables()).id } },
        paymentChoice: 'atHandover',
        expectedTotalCents: item.cents,
      },
    });
    if (result.ok) deliveryOrders.push(parse('orders.create', OrderCreated, result.body).order);
    return result.ok;
  });
  await phase('tickets.ready (tablet)', async (i) => {
    const order = deliveryOrders[i];
    if (order === undefined) return false;
    const path = eventPath(`/orders/${order.id}/tickets/${barra}/ready`);
    return (await call(path, { auth: actingFor(tablet), idempotent: true })).ok;
  });
  await phase('orders.take (one)', async (i) => {
    const order = deliveryOrders[i];
    if (order === undefined) return false;
    const body = { orderIds: [order.id] };
    return (await call(eventPath('/orders/take'), { auth: memberAuth(admin), idempotent: true, body })).ok;
  });
  await phase('payments.create (cash, hands the delivery over)', async (i) => {
    const order = deliveryOrders[i];
    if (order === undefined) return false;
    const body = { method: 'cash', amountCents: order.money.balanceCents, tenderedCents: 500 };
    return (await call(eventPath(`/orders/${order.id}/payments`), { auth: memberAuth(admin), idempotent: true, body }))
      .ok;
  });
  await phase('orders.create (on the spot, bar tablet)', async () => {
    const item = line(beer, 1);
    const body = { lines: [item.input], handover: { kind: 'onTheSpot' } };
    const result = await call(eventPath('/orders'), { auth: actingFor(tablet), idempotent: true, body });
    if (result.ok) spotOrders.push(parse('orders.create', OrderCreated, result.body).order);
    return result.ok;
  });
  await phase('payments.create (cash, till)', async (i) => {
    const order = spotOrders[i];
    if (order === undefined) return false;
    const body = { method: 'cash', amountCents: order.money.balanceCents, tenderedCents: 1000 };
    return (await call(eventPath(`/orders/${order.id}/payments`), { auth: actingFor(tablet), idempotent: true, body }))
      .ok;
  });
  await phase('menu.patch (quina: price + availability)', async (i) => {
    const body = {
      prices: { variants: [{ variantId: card.variantId, priceCents: 1000 + (i % 2) * 100 }] },
      availability: { kind: 'available' },
    };
    const path = eventPath(`/menu/entries/${card.entryId}`);
    return (await call(path, { method: 'PATCH', auth: { bearer: secretKey }, body })).ok;
  });
  await phase('GET /orders (member, open)', async () => {
    return (await call(eventPath('/orders?status=placed&status=ready'), { auth: memberAuth(admin) })).ok;
  });
  await phase(
    'GET /metrics (manager)',
    async () => (await call(eventPath('/metrics'), { auth: memberAuth(admin) })).ok,
  );
  const idle = cpuMs(pids);
  const idleProfiling = await profiler?.start(250).then(
    () => true,
    () => false,
  );
  await sleep(5000);
  const idleSample = idleProfiling === true ? await profiler?.stop().catch(() => undefined) : undefined;
  phases.push({
    op: 'idle, per second (streams open)',
    runs: 5,
    isolateCpuMsPerOp: idleSample === undefined ? undefined : round(idleSample.busyMs / 5, 2),
    processCpuMsPerOp: round((cpuMs(pids) - idle) / 5, 1),
    rowsPerOp: 0,
    p50Ms: 0,
  });
  return phases;
}

// Main -----------------------------------------------------------------------------------------------------------------

/**
 * The room's counters, added up across restarts: a room that restarts (a reload, an eviction) starts them from zero,
 * so they're read every 15 s and each run's last reading is kept. A restart is reported: rows written since the last
 * reading before it are missed.
 */
interface Tally {
  restarts: number;
  readonly base: {
    rowsWritten: number;
    rowsRead: number;
    commands: Record<string, { calls: number; rowsWritten: number }>;
  };
  last: Stats | undefined;
}
const tally: Tally = { restarts: 0, base: { rowsWritten: 0, rowsRead: 0, commands: {} }, last: undefined };

async function readRows(): Promise<Stats> {
  const stats = await roomStats(api, eventId);
  const last = tally.last;
  if (last !== undefined && stats.since !== last.since) {
    tally.restarts += 1;
    metrics.count('room restarts');
    tally.base.rowsWritten += last.rowsWritten;
    tally.base.rowsRead += last.rowsRead;
    for (const [name, command] of Object.entries(last.commands)) {
      const sum = tally.base.commands[name] ?? { calls: 0, rowsWritten: 0 };
      tally.base.commands[name] = {
        calls: sum.calls + command.calls,
        rowsWritten: sum.rowsWritten + command.rowsWritten,
      };
    }
  }
  tally.last = stats;
  const commands: Record<string, { calls: number; rowsWritten: number }> = { ...tally.base.commands };
  for (const [name, command] of Object.entries(stats.commands)) {
    const sum = commands[name] ?? { calls: 0, rowsWritten: 0 };
    commands[name] = { calls: sum.calls + command.calls, rowsWritten: sum.rowsWritten + command.rowsWritten };
  }
  return {
    since: stats.since,
    rowsWritten: tally.base.rowsWritten + stats.rowsWritten,
    rowsRead: tally.base.rowsRead + stats.rowsRead,
    commands,
  };
}

function diff(before: Stats, after: Stats) {
  const commands: Record<string, { calls: number; rowsWritten: number; rowsPerCall: number }> = {};
  for (const [name, now] of Object.entries(after.commands)) {
    const then = before.commands[name] ?? { calls: 0, rowsWritten: 0 };
    const calls = now.calls - then.calls;
    const rowsWritten = now.rowsWritten - then.rowsWritten;
    if (calls > 0) commands[name] = { calls, rowsWritten, rowsPerCall: round(rowsWritten / calls, 2) };
  }
  const commandRows = Object.values(commands).reduce((sum, command) => sum + command.rowsWritten, 0);
  const rowsWritten = after.rowsWritten - before.rowsWritten;
  return {
    rowsWritten,
    rowsRead: after.rowsRead - before.rowsRead,
    outsideCommands: rowsWritten - commandRows,
    commands,
  };
}

const pad = (value: string | number, width: number) => String(value).padStart(width);
const portText = new URL(BASE).port;
const port = Number(portText === '' ? '80' : portText);
say(
  `Load test against ${BASE}: ${String(ORDERS)} orders, ${String(CUSTOMERS)} customers, ${String(MEMBERS)} members, ` +
    `${String(TABLETS)} tablets, ${String(BOARDS)} boards, ${String(MINUTES)} min (x${String(round(COMPRESSION, 1))})`,
);
const setupStarted = Date.now();
const entries = await setup();
const setupSummary = metrics.summary();
const pids = workerdPids(port);
const s0 = await readRows();
const rowsWatch = setInterval(() => {
  readRows().catch(() => {
    metrics.count('stats reads failed');
  });
}, 15_000);
say(
  `Set up in ${String(Math.round((Date.now() - setupStarted) / 1000))} s; room rows so far ${String(s0.rowsWritten)}; ` +
    `workerd pids ${pids.length > 0 ? pids.join(', ') : 'not found (no CPU figures)'}`,
);

const cacheLeft = seededAt + 65_000 - Date.now();
if (cacheLeft > 0) {
  say(`Waiting ${String(Math.ceil(cacheLeft / 1000))} s for the room to forget the webhook endpoint…`);
  await sleep(cacheLeft);
}
const cpu0 = cpuMs(pids);
nightStart = Date.now();
metrics.start();
schedule(entries);
const dispatcher = dispatchDeliveries();
// The whole workerd's CPU, a minute at a time, from `ps`: nothing attaches to the server during the night (a profiler
// session at the peak stalled the isolate's inspector and slowed the room).
const cpuPerMinute: number[] = [];
let lastCpu = cpu0;
const progress = setInterval(() => {
  const now = cpuMs(pids);
  cpuPerMinute.push(now - lastCpu);
  const busy = round(((now - lastCpu) / 60_000) * 100);
  lastCpu = now;
  const open = [...tracked.values()].filter((entry) => !entry.closed).length;
  say(
    `  ${String(Math.round((Date.now() - nightStart) / 60_000))} min: ${String(tracked.size)} orders, ${String(open)} open, ` +
      `${String(lives.length)} streams, workerd ${String(busy)} % of a core, ` +
      `${String(metrics.counter('script errors'))} script errors`,
  );
}, 60_000);
await sleep(NIGHT_MS);
say('Last orders: waiting for them to be handed over…');
const drainUntil = Date.now() + Math.max(120_000, NIGHT_MS * 0.2);
while (Date.now() < drainUntil && ([...tracked.values()].some((entry) => !entry.closed) || pending.size > 0)) {
  await sleep(1000);
}
dispatching = false;
await dispatcher;
clearInterval(progress);
clearInterval(pruning);
clearInterval(rowsWatch);
const nightMs = Date.now() - nightStart;
const cpuNight = cpuMs(pids) - cpu0;
const busiestMinute = Math.max(0, ...cpuPerMinute) / 60_000;
const s1 = await readRows();
const night = metrics.summary();
const requests = night.ops.reduce((sum, op) => sum + op.count, 0);

say(`Calibrating (${String(CALIBRATE)} runs per operation, streams open)…`);
const inspector = CALIBRATE > 0 ? await inspectorUrl(pids) : undefined;
const profiler = inspector === undefined ? undefined : await Profiler.connect(inspector);
const phases = CALIBRATE > 0 ? await calibrate(pids, profiler, entries) : [];
profiler?.close();
const s2 = await readRows();
for (const live of lives) live.close();

const left = [...tracked.values()].filter((entry) => !entry.closed);
const rows = diff(s0, s1);
const summary = {
  at: new Date().toISOString(),
  options: {
    base: BASE,
    minutes: MINUTES,
    orders: ORDERS,
    customers: CUSTOMERS,
    members: MEMBERS,
    tablets: TABLETS,
    boards: BOARDS,
    publicShare: PUBLIC_SHARE,
    compression: round(COMPRESSION, 2),
  },
  setup: { rows: s0.rowsWritten, ops: setupSummary.ops },
  night: {
    wallMs: nightMs,
    ordersPlaced: tracked.size,
    ordersLeftOpen: left.map((entry) => `${entry.kind}/${entry.order.handover.kind}/${entry.order.status}`),
    streamsOpened: lives.length,
    requests,
    cpu: {
      processMs: Math.round(cpuNight),
      processPerRequestMs: requests === 0 ? 0 : round(cpuNight / requests, 1),
      processPerMinuteMs: cpuPerMinute.map((value) => Math.round(value)),
      processBusiestMinute: round(busiestMinute, 3),
    },
    rows,
    ...night,
  },
  calibration: { phases, rows: s2.rowsWritten - s1.rowsWritten },
  roomRestarts: tally.restarts,
};
const outDir = join(ROOT, 'load', '.wrangler', 'results');
mkdirSync(outDir, { recursive: true });
const out = args.out ?? join(outDir, `night-${summary.at.replaceAll(':', '-')}.json`);
writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);

say('');
say(
  `Orders placed ${String(tracked.size)}, left open ${String(left.length)}; ${String(requests)} requests, peak ` +
    `${String(night.requestsPerMinute.peak)}/min; ${String(lives.length)} streams`,
);
if (tally.restarts > 0) {
  say(`WARNING: the room restarted ${String(tally.restarts)} times; rows just before each are missed`);
}
say(
  `Room rows written: setup ${String(s0.rowsWritten)}, night ${String(rows.rowsWritten)} (outside commands ` +
    `${String(rows.outsideCommands)}), calibration ${String(summary.calibration.rows)}`,
);
say(
  `Whole workerd CPU over the night: ${String(Math.round(cpuNight))} ms, ` +
    `${String(summary.night.cpu.processPerRequestMs)} ms/request (upper bound), busiest minute ` +
    `${String(round(busiestMinute * 100, 1))} % of a core`,
);
say('');
say(
  `${'operation'.padEnd(48)} ${pad('n', 5)} ${pad('exp', 4)} ${pad('err', 4)} ${pad('p50', 6)} ${pad('p95', 6)} ${pad('p99', 6)} ${pad('max', 6)}`,
);
for (const op of night.ops) {
  const expected = Object.values(op.expected).reduce((sum, n) => sum + n, 0);
  const errors = Object.values(op.errors).reduce((sum, n) => sum + n, 0);
  say(
    `${op.op.padEnd(48)} ${pad(op.count, 5)} ${pad(expected, 4)} ${pad(errors, 4)} ${pad(Math.round(op.p50), 6)} ` +
      `${pad(Math.round(op.p95), 6)} ${pad(Math.round(op.p99), 6)} ${pad(Math.round(op.max), 6)}`,
  );
}
for (const op of setupSummary.ops.filter((candidate) => candidate.op.startsWith('connect'))) {
  say(
    `${`${op.op} (setup)`.padEnd(48)} ${pad(op.count, 5)}           ${pad(Math.round(op.p50), 6)} ${pad(Math.round(op.p95), 6)} ${pad(Math.round(op.p99), 6)} ${pad(Math.round(op.max), 6)}`,
  );
}
say('');
say("Fan-out delay, ms (from the room's `at`, or from the command sent):");
for (const [channel, p] of Object.entries(night.fanout)) {
  say(
    `  ${channel.padEnd(36)} n=${pad(p.count, 7)} p50=${pad(Math.round(p.p50), 4)} p95=${pad(Math.round(p.p95), 4)} ` +
      `p99=${pad(Math.round(p.p99), 4)} max=${pad(Math.round(p.max), 5)}`,
  );
}
say('');
say('Rows per command over the night:');
for (const [name, command] of Object.entries(rows.commands).sort(([, a], [, b]) => b.rowsWritten - a.rowsWritten)) {
  say(
    `  ${name.padEnd(30)} calls ${pad(command.calls, 5)}  rows ${pad(command.rowsWritten, 6)}  per call ${String(command.rowsPerCall)}`,
  );
}
if (phases.length > 0) {
  say('');
  say('Calibration, one at a time: isolate CPU ms/op, whole workerd ms/op, rows/op, p50 ms');
  for (const p of phases) {
    say(
      `  ${p.op.padEnd(50)} isolate ${pad(p.isolateCpuMsPerOp ?? '?', 6)}  workerd ${pad(p.processCpuMsPerOp, 6)}  ` +
        `rows ${pad(p.rowsPerOp, 4)}  p50 ${pad(p.p50Ms, 6)}`,
    );
  }
}
say('');
say(`Counters: ${JSON.stringify(night.counters)}`);
if (night.errorSamples.length > 0) say(`Error samples:\n  ${night.errorSamples.join('\n  ')}`);
say(`Summary: ${out}`);
process.exit(0);
