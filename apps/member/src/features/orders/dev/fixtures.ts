import {
  cents,
  encodeUlid,
  ID_PREFIXES,
  isId,
  isTableId,
  resolveLineName,
  vatRate,
  withTakenLines,
  type Cents,
  type GiveAwayReason,
  type Id,
  type IdKind,
  type LineName,
  type LineRemovalReason,
  type MemberId,
  type OrderStatus,
  type PaymentMethod,
  type PaymentProvider,
  type TableId,
  DEFAULT_TABLE_LINK_TEMPLATE,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_PAY_FIRST,
  UNPAID_ORDER_CEILING,
  type HandoverPayment,
} from '@comandes/domain';

import type { Event, Me, Menu, MenuEntry, Order, StockItem, Tables } from '@/api';

import { withMoney } from '../model.ts';
import type { ActivityEntry, Assignments, CashBox, RosterMember, VenueMap } from '../queries.ts';

/**
 * The Quina Musical's night as the mockups draw it (design/mockups/MemberOrders and MemberDeliver), as contract-valid
 * resources: the menu, the venue, the roster, and the orders open at about 21:12. Made-up names and figures. The unit
 * tests build orders with these builders, and the dev fake (fake-api.ts) serves them.
 */

/** 21:00 in Begur on the night (CET is UTC+1). */
export const T0 = Date.parse('2026-12-27T20:00:00.000Z');

let clock = T0;

/** Moves the fixtures' times: the dev fake sets "21:00" to twelve minutes ago, so «llesta fa 2 min» reads right. */
export function setFixtureClock(startMs: number): void {
  clock = startMs;
}

export function at(minutes: number): string {
  return new Date(clock + minutes * 60_000).toISOString();
}

const kinds = Object.keys(ID_PREFIXES);

/** A stable id: the same on every load. */
export function fixtureId<K extends IdKind>(kind: K, n: number): Id<K> {
  const random = new Uint8Array(10);
  random[0] = kinds.indexOf(kind);
  random[8] = Math.floor(n / 256);
  random[9] = n % 256;
  const id = `${ID_PREFIXES[kind]}_${encodeUlid(T0 + n, random)}`;
  if (!isId(kind, id)) throw new Error(`Bad fixture id ${id}`);
  return id;
}

function tableId(code: string): TableId {
  if (!isTableId(code)) throw new Error(`Bad table id ${code}`);
  return code;
}

function art(key: string) {
  return { url: `https://comandes.example.org/illustrations/${key}.svg`, mediaType: 'image/svg+xml' as const };
}

// People ------------------------------------------------------------------------------------------------------------

export const EVENT_ID = fixtureId('event', 1);
export const BAR = fixtureId('station', 1);
export const DEVICE = fixtureId('device', 1);
export const TABLET = fixtureId('device', 2);

export const LAIA = fixtureId('member', 1);
export const MARC = fixtureId('member', 2);
export const PAU = fixtureId('member', 3);
export const ONA = fixtureId('member', 4);
export const ARNAU = fixtureId('member', 5);
export const JULIA = fixtureId('member', 6);

export const roster: readonly RosterMember[] = [
  { id: LAIA, shortName: 'Laia', name: 'Laia Puig', manager: false, hasPin: true },
  { id: MARC, shortName: 'Marc', name: 'Marc Vidal', manager: false, hasPin: false },
  { id: PAU, shortName: 'Pau', name: 'Pau Serra', manager: false, hasPin: false },
  { id: ONA, shortName: 'Ona', name: 'Ona Roca', manager: false, hasPin: true },
  { id: ARNAU, shortName: 'Arnau', name: 'Arnau Font', manager: true, hasPin: true },
  { id: JULIA, shortName: 'Júlia', name: 'Júlia Mas', manager: true, hasPin: true },
];

export function me(): Me {
  return {
    member: {
      id: LAIA,
      email: 'laia@example.org',
      name: 'Laia Puig',
      shortName: 'Laia',
      kind: 'barrakudes',
      admin: false,
      status: 'active',
      hasPin: true,
      pinLocked: false,
    },
    device: { id: DEVICE, kind: 'personal' },
    events: [
      { id: EVENT_ID, slug: 'quina-2026', name: 'Quina Musical 2026', status: 'open', startsAt: at(0), manager: false },
    ],
  };
}

export function event(): Event {
  return {
    id: EVENT_ID,
    slug: 'quina-2026',
    name: 'Quina Musical 2026',
    tableLinkTemplate: DEFAULT_TABLE_LINK_TEMPLATE,
    status: 'open',
    startsAt: at(0),
    timeZone: 'Europe/Madrid',
    currency: 'eur',
    defaultVatRate: vatRate(10),
    customerOrdering: { paused: false },
    unpaidOrderLimits: { ...UNPAID_ORDER_CEILING },
    payFirst: { ...DEFAULT_PAY_FIRST },
    askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
    notices: {
      ageRestriction: 'No venem alcohol a menors de 18 anys.',
      noWithdrawal: 'No hi ha dret de desistiment.',
      notAnInvoice: 'Això no és una factura.',
    },
    customerRateLimits: {
      ordersPerCustomer: { limit: 5, periodSeconds: 60 },
      ordersPerIp: { limit: 300, periodSeconds: 60 },
      customersPerIp: { limit: 120, periodSeconds: 60 },
    },
    managerIds: [ARNAU, JULIA],
    // Customers pay on Redsys's page, with Stripe and Paycomet set up too (ADR 0015, 0017): the order detail names each.
    onlinePayments: { provider: 'redsys', available: ['redsys', 'stripe', 'paycomet'] },
    redsys: { livemode: false },
    openedAt: at(-60),
    createdAt: at(-60 * 24 * 7),
    updatedAt: at(-60),
  };
}

// The menu ----------------------------------------------------------------------------------------------------------

const CATEGORIES = {
  drinks: fixtureId('category', 1),
  beer: fixtureId('category', 2),
  mix: fixtureId('category', 3),
  food: fixtureId('category', 4),
};

interface EntrySpec {
  readonly n: number;
  readonly name: string;
  readonly category: keyof typeof CATEGORIES;
  readonly art: string;
  readonly price: number;
  readonly alcohol?: boolean;
  readonly variants?: readonly (readonly [name: string, art: string])[];
  readonly options?: readonly (readonly [name: string, delta: number, art?: string])[];
}

const ENTRIES: readonly EntrySpec[] = [
  { n: 1, name: 'Cervesa', category: 'beer', art: 'product-cervesa', price: 250, alcohol: true },
  { n: 2, name: 'Clara', category: 'beer', art: 'product-clara', price: 200, alcohol: true },
  { n: 3, name: 'Vi blanc', category: 'beer', art: 'product-vi-blanc', price: 300, alcohol: true },
  {
    n: 4,
    name: 'Combinat',
    category: 'mix',
    art: 'product-combinat',
    price: 500,
    alcohol: true,
    options: [
      ['Gin', 0],
      ['Rom', 0],
      ['Vodka', 0],
      ['Tònica', 0, 'option-combinat-tonica'],
      ['Coca-Cola', 0, 'option-combinat-coca-cola'],
      ['Red Bull', 100, 'option-combinat-red-bull'],
    ],
  },
  {
    n: 5,
    name: 'Refresc',
    category: 'drinks',
    art: 'product-refresc',
    price: 200,
    variants: [
      ['Coca-Cola', 'variant-refresc-coca-cola'],
      ['Fanta taronja', 'variant-refresc-fanta-taronja'],
    ],
  },
  { n: 6, name: 'Aigua', category: 'drinks', art: 'product-aigua', price: 150 },
  {
    n: 7,
    name: 'Tall de pizza',
    category: 'food',
    art: 'product-tall-de-pizza',
    price: 300,
    variants: [
      ['Formatges', 'variant-pizza-formatges'],
      ['Pernil i formatge', 'variant-pizza-pernil-i-formatge'],
    ],
  },
  { n: 8, name: 'Patates xips', category: 'food', art: 'product-patates-xips', price: 150 },
  { n: 9, name: 'Fruits secs', category: 'food', art: 'product-fruits-secs', price: 100 },
];

/** The Coca-Cola cans: one count for Refresc · Coca-Cola and the Coca-Cola in a Combinat, nearly gone. */
export const COCA_COLA = fixtureId('stockItem', 1);

export function stockItems(): StockItem[] {
  return [{ id: COCA_COLA, name: 'Coca-Cola', remaining: 4, initial: 48, version: 45, updatedAt: at(-5) }];
}

/** Line names (ADR 0011), written out as a manager would: products' plurals, and the picks that name a line. */
const PLURALS: Readonly<Record<string, string>> = {
  Cervesa: 'Cerveses',
  Clara: 'Clares',
  'Vi blanc': 'Vins blancs',
  Aigua: 'Aigües',
  'Tall de pizza': 'Talls de pizza',
};
const PICK_NAMES: Readonly<Record<string, LineName>> = {
  Gin: { one: 'Combinat de gin', other: 'Combinats de gin' },
  Rom: { one: 'Combinat de rom', other: 'Combinats de rom' },
  Vodka: { one: 'Combinat de vodka', other: 'Combinats de vodka' },
  'Coca-Cola': { one: 'Coca-Cola', other: 'Coca-Coles' },
  'Fanta taronja': { one: 'Fanta de taronja', other: 'Fantes de taronja' },
};
const productName = (name: string) => {
  const other = PLURALS[name];
  return other === undefined ? {} : { lineName: { one: name, other } };
};
const pickName = (name: string) => {
  const lineName = PICK_NAMES[name];
  return lineName === undefined ? {} : { lineName };
};

const linkedTo = (name: string) => (name === 'Coca-Cola' ? { stockLink: { stockItemId: COCA_COLA, quantity: 1 } } : {});

function entry(spec: EntrySpec): MenuEntry {
  const variants = spec.variants ?? [[spec.name, spec.art] as const];
  return {
    id: fixtureId('menuEntry', spec.n),
    productId: fixtureId('product', spec.n),
    categoryId: CATEGORIES[spec.category],
    stationId: BAR,
    name: spec.name,
    ...productName(spec.name),
    alcohol: spec.alcohol === true,
    vatRate: vatRate(10),
    allowNotes: false,
    customerVisible: true,
    sortOrder: spec.n,
    availability: { kind: 'available' },
    variants: variants.map(([name, key], index) => ({
      id: fixtureId('variant', spec.n * 10 + index),
      name,
      priceCents: cents(spec.price),
      ...(spec.variants === undefined ? {} : { illustration: art(key), ...pickName(name) }),
      ...linkedTo(name),
    })),
    optionGroups:
      spec.options === undefined
        ? []
        : [
            {
              id: fixtureId('optionGroup', spec.n),
              name: 'Amb què?',
              min: 1,
              max: 2,
              options: spec.options.map(([name, delta, key], index) => ({
                id: fixtureId('option', spec.n * 10 + index),
                name,
                priceDeltaCents: cents(delta),
                soldOut: false,
                ...(key === undefined ? {} : { illustration: art(key) }),
                ...(spec.n === 4 ? pickName(name) : {}),
                ...linkedTo(name),
              })),
            },
          ],
    combinations:
      spec.n === 4
        ? [
            {
              id: fixtureId('combination', 41),
              optionIds: [fixtureId('option', 40), fixtureId('option', 43)],
              illustration: art('combination-combinat-gin-tonica'),
              lineName: { one: 'Gintònic', other: 'Gintònics' },
            },
          ]
        : [],
    illustration: art(spec.art),
    updatedAt: at(-60),
  };
}

export function menu(): Menu {
  return {
    categories: [
      { id: CATEGORIES.drinks, name: 'Begudes', sortOrder: 1, tone: 'drink' },
      { id: CATEGORIES.beer, name: 'Cervesa i vi', sortOrder: 2, tone: 'beer' },
      { id: CATEGORIES.mix, name: 'Combinats', sortOrder: 3, tone: 'mix' },
      { id: CATEGORIES.food, name: 'Menjar', sortOrder: 4, tone: 'food' },
    ],
    entries: ENTRIES.map(entry),
  };
}

// The venue -----------------------------------------------------------------------------------------------------------

const AREAS = { tent: fixtureId('area', 1), open: fixtureId('area', 2) };
export const CACTUS = tableId('tbcac');

/** Table n's id: `tb001`…`tb030`. */
export function table(n: number): TableId {
  return tableId(`tb${String(n).padStart(3, '0')}`);
}

export function venueMap(): VenueMap {
  const rows = [1, 11, 21];
  const tables = rows.flatMap((first, row) =>
    Array.from({ length: 10 }, (_, column) => ({
      id: table(first + column),
      label: String(first + column),
      shape: 'round' as const,
      x: 14 + column * 30,
      y: 36 + row * 22,
      width: 12,
      height: 12,
      rotation: 0,
      areaId: row < 2 ? AREAS.tent : AREAS.open,
    })),
  );
  return {
    width: 320,
    height: 112,
    tables: [...tables, { id: CACTUS, label: '🌵', shape: 'round', x: 184, y: 10, width: 12, height: 12, rotation: 0 }],
    landmarks: [
      { id: fixtureId('landmark', 1), label: 'Escenari', x: 54, y: 16, icon: 'stage' },
      { id: fixtureId('landmark', 2), label: 'Barra', x: 282, y: 16, icon: 'bar' },
    ],
    areas: [
      { id: AREAS.tent, label: 'Carpa', x: 8, y: 30, width: 304, height: 46 },
      { id: AREAS.open, label: 'Zona descoberta', x: 8, y: 78, width: 304, height: 26 },
    ],
    version: 3,
  };
}

export function tables(): Tables {
  const map = venueMap();
  return {
    tables: map.tables.map((candidate) => ({
      id: candidate.id,
      label: candidate.label,
      ...(candidate.areaId === undefined ? {} : { areaId: candidate.areaId }),
    })),
    areas: map.areas.map((area) => ({ id: area.id, label: area.label })),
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
      areas: map.areas,
    },
  };
}

export function assignments(): Assignments {
  return {
    assignments: [
      { memberId: LAIA, tableIds: [table(10), table(11), table(12), CACTUS] },
      { memberId: MARC, tableIds: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(table) },
      { memberId: PAU, tableIds: [21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(table) },
    ],
  };
}

// Orders --------------------------------------------------------------------------------------------------------------

export interface LineSpec {
  readonly entry: string;
  readonly variant?: string;
  readonly options?: readonly string[];
  readonly qty?: number;
  readonly removed?: LineRemovalReason;
  readonly giveAway?: GiveAwayReason;
  /** Ready since it was placed, as what no station prepares is (a bingo card). */
  readonly ready?: boolean;
}

export interface PaymentSpec {
  readonly method: PaymentMethod;
  readonly amount: number;
  readonly minutes: number;
  readonly by?: MemberId;
  /** On the customer's phone: who took it. Stripe when absent, as the API says. */
  readonly provider?: PaymentProvider;
}

type Spot = { readonly table: TableId; readonly label: string } | { readonly place: string };

/** Where it goes; `{ pickup }` is a pickup that says where the customer will be (ADR 0014). */
export type Where = Spot | { readonly pickup: Spot } | 'pickup' | 'onTheSpot';

export interface OrderSpec {
  readonly n: number;
  readonly number?: number;
  readonly status: OrderStatus;
  readonly where: Where;
  readonly lines: readonly LineSpec[];
  /** Placed by this member; a customer's when absent. */
  readonly by?: MemberId;
  readonly minutes: number;
  readonly readyMinutes?: number;
  readonly taken?: { readonly by: MemberId; readonly minutes: number };
  readonly payments?: readonly PaymentSpec[];
  readonly customerName?: string;
  /** Paid at handover: how the customer says they'll pay. */
  readonly paying?: HandoverPayment;
  /** On hold (ADR 0018): since when, by whom (the event's rule when absent), and who goes to collect it. */
  readonly hold?: {
    readonly minutes: number;
    readonly by?: MemberId;
    readonly going?: { readonly by: MemberId; readonly minutes: number };
  };
}

function specEntry(name: string): MenuEntry {
  const found = menu().entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No menu entry ${name}`);
  return found;
}

function line(orderN: number, index: number, spec: LineSpec, minutes: number): Order['lines'][number] {
  const menuEntry = specEntry(spec.entry);
  const variant =
    spec.variant === undefined
      ? menuEntry.variants[0]
      : menuEntry.variants.find((candidate) => candidate.name === spec.variant);
  if (variant === undefined) throw new Error(`No variant ${spec.variant ?? ''} of ${spec.entry}`);
  const group = menuEntry.optionGroups[0];
  const options = (spec.options ?? []).map((name) => {
    const option = group?.options.find((candidate) => candidate.name === name);
    if (group === undefined || option === undefined) throw new Error(`No option ${name} of ${spec.entry}`);
    return { optionId: option.id, optionGroupId: group.id, name, priceDeltaCents: option.priceDeltaCents };
  });
  const named = resolveLineName(menuEntry, { variantId: variant.id, optionIds: options.map((o) => o.optionId) });
  const quantity = spec.qty ?? 1;
  const unit = cents(variant.priceCents + options.reduce((sum, option) => sum + option.priceDeltaCents, 0));
  const pictured = options.map((option) => group?.options.find((o) => o.id === option.optionId)?.illustration);
  const illustration =
    pictured.find((candidate) => candidate !== undefined) ?? variant.illustration ?? menuEntry.illustration;
  return {
    id: fixtureId('line', orderN * 10 + index),
    kind: 'menuEntry',
    menuEntryId: menuEntry.id,
    productId: menuEntry.productId,
    productName: menuEntry.name,
    variantId: variant.id,
    ...(menuEntry.variants.length > 1 ? { variantName: variant.name } : {}),
    options,
    lineName: named.lineName,
    otherPicks: [...named.otherPicks],
    unitPriceCents: unit,
    quantity,
    totalCents: cents(unit * quantity),
    vatRate: menuEntry.vatRate,
    alcohol: menuEntry.alcohol,
    stationId: BAR,
    ...(illustration === undefined ? {} : { illustration }),
    ...(spec.ready === true ? { readyAt: at(minutes) } : {}),
    ...(spec.removed === undefined ? {} : { removed: { reason: spec.removed, memberId: LAIA, at: at(minutes + 1) } }),
    ...(spec.giveAway === undefined
      ? {}
      : {
          giveAway: {
            reason: spec.giveAway,
            memberId: LAIA,
            at: at(minutes),
            ...(spec.giveAway === 'other' ? { note: 'Prova' } : {}),
          },
        }),
  };
}

function payment(orderN: number, index: number, spec: PaymentSpec): Order['payments'][number] {
  const base = {
    id: fixtureId('payment', orderN * 10 + index),
    orderId: fixtureId('order', orderN),
    amountCents: cents(spec.amount),
    status: 'succeeded' as const,
    createdAt: at(spec.minutes),
    succeededAt: at(spec.minutes),
  };
  const takenBy = { memberId: spec.by ?? LAIA, deviceId: DEVICE };
  switch (spec.method) {
    case 'customerPhone':
      if (spec.provider === 'paycomet') {
        return { ...base, method: 'customerPhone', provider: 'paycomet', paycometOrder: `cmd${String(orderN)}a1` };
      }
      if (spec.provider === 'redsys') {
        const order = `${String(1000 + orderN)}FIXTURE0`;
        return { ...base, method: 'customerPhone', provider: 'redsys', redsysOrder: order };
      }
      return { ...base, method: 'customerPhone', stripePaymentIntentId: `pi_fixture${String(orderN)}` };
    case 'tapToPay':
      return {
        ...base,
        method: 'tapToPay',
        source: 'memberApp',
        stripePaymentIntentId: `pi_fixture${String(orderN)}`,
        takenBy,
      };
    case 'externalTerminal':
      return { ...base, method: 'externalTerminal', takenBy };
    case 'cash':
      return {
        ...base,
        method: 'cash',
        tenderedCents: cents(spec.amount),
        changeCents: cents(0),
        cashBoxId: fixtureId('cashBox', 1),
        takenBy,
      };
  }
}

function destination(spot: Spot): Extract<Order['handover'], { kind: 'delivery' }>['destination'] {
  return 'place' in spot
    ? { kind: 'place', place: spot.place }
    : { kind: 'table', tableId: spot.table, tableLabel: spot.label };
}

function handover(where: Where): Order['handover'] {
  if (where === 'pickup' || where === 'onTheSpot') return { kind: where };
  if ('pickup' in where) return { kind: 'pickup', destination: destination(where.pickup) };
  return { kind: 'delivery', destination: destination(where) };
}

export function makeOrder(spec: OrderSpec): Order {
  const ready = spec.status === 'ready' || spec.status === 'handedOver';
  const readyMinutes = spec.readyMinutes ?? spec.minutes + 4;
  // Lines carry their own readiness (ADR 0010).
  const lines = spec.lines
    .map((candidate, index) => line(spec.n, index, candidate, spec.minutes))
    .map((candidate) =>
      ready && candidate.removed === undefined ? { ...candidate, readyAt: at(readyMinutes) } : candidate,
    );
  const payments = (spec.payments ?? []).map((candidate, index) => payment(spec.n, index, candidate));
  let seq = spec.n * 100;
  const history: NonNullable<Order['history']> = [
    {
      seq: (seq += 1),
      type: 'order.placed',
      at: at(spec.minutes),
      ...(spec.by === undefined ? {} : { memberId: spec.by, identification: 'session' as const }),
    },
  ];
  for (const candidate of spec.payments ?? []) {
    history.push({
      seq: (seq += 1),
      type: 'payment.created',
      at: at(candidate.minutes),
      ...(candidate.method === 'customerPhone'
        ? {}
        : { memberId: candidate.by ?? LAIA, identification: 'session' as const }),
    });
  }
  if (ready && spec.where !== 'onTheSpot') history.push({ seq: (seq += 1), type: 'order.ready', at: at(readyMinutes) });
  if (spec.taken !== undefined) {
    history.push({ seq: (seq += 1), type: 'order.taken', at: at(spec.taken.minutes), memberId: spec.taken.by });
  }
  if (spec.hold?.by !== undefined) {
    history.push({
      seq: (seq += 1),
      type: 'order.held',
      at: at(spec.hold.minutes),
      memberId: spec.hold.by,
      identification: 'session',
    });
  }
  if (spec.hold?.going !== undefined) {
    history.push({
      seq: (seq += 1),
      type: 'order.hold_claimed',
      at: at(spec.hold.going.minutes),
      memberId: spec.hold.going.by,
      identification: 'session',
    });
  }
  if (spec.status === 'handedOver') {
    history.push({
      seq: (seq += 1),
      type: 'order.handed_over',
      at: at(spec.minutes),
      ...(spec.by === undefined ? {} : { memberId: spec.by, identification: 'session' as const }),
    });
  }
  const order: Order = {
    id: fixtureId('order', spec.n),
    eventId: EVENT_ID,
    ...(spec.number === undefined ? {} : { number: spec.number }),
    status: spec.status,
    channel: spec.by === undefined ? 'customer' : 'member',
    ...(spec.by === undefined
      ? { customerId: fixtureId('customer', spec.n) }
      : { placedBy: { memberId: spec.by, deviceId: DEVICE } }),
    ...(spec.customerName === undefined ? {} : { customerName: spec.customerName }),
    handover: handover(spec.where),
    ...(spec.by === undefined ? { paymentChoice: payments.length > 0 ? 'payNow' : 'atHandover' } : {}),
    ...(spec.paying === undefined ? {} : { handoverPayment: spec.paying }),
    ...(spec.hold === undefined
      ? {}
      : {
          hold: {
            at: at(spec.hold.minutes),
            ...(spec.hold.by === undefined ? {} : { memberId: spec.hold.by }),
            ...(spec.hold.going === undefined
              ? {}
              : { collector: { memberId: spec.hold.going.by, at: at(spec.hold.going.minutes) } }),
          },
        }),
    lines,
    tickets: [
      {
        stationId: BAR,
        status: ready ? 'ready' : 'preparing',
        ...(ready ? { readyAt: at(readyMinutes) } : {}),
        lineIds: lines.filter((candidate) => candidate.removed === undefined).map((candidate) => candidate.id),
      },
    ],
    ...(spec.taken === undefined ? {} : { taken: { memberId: spec.taken.by, at: at(spec.taken.minutes) } }),
    paymentState: 'unpaid',
    refunded: false,
    money: {
      itemsCents: cents(0),
      giveAwayCents: cents(0),
      dueCents: cents(0),
      paidCents: cents(0),
      balanceCents: cents(0),
      refundedCents: cents(0),
      pendingCents: cents(0),
      vat: [],
    },
    payments,
    refunds: [],
    history,
    createdAt: at(spec.minutes),
    placedAt: at(spec.minutes),
    ...(ready ? { readyAt: at(readyMinutes) } : {}),
    ...(spec.status === 'handedOver' ? { handedOverAt: at(spec.minutes), closedAt: at(spec.minutes) } : {}),
    autoClosed: false,
    updatedAt: at(Math.max(spec.minutes, ready ? readyMinutes : spec.minutes)),
    seq,
    version: history.length,
  };
  // A member carrying it carries its ready lines (ADR 0012).
  return withMoney({ ...order, lines: [...withTakenLines(order)] });
}

const at12 = { table: table(12), label: '12' };
const stage = { place: "Al costat de l'escenari" };

/** The night at 21:12, as the mockups have it. */
export const ORDER_SPECS: readonly OrderSpec[] = [
  {
    n: 1,
    number: 12,
    status: 'ready',
    where: { table: CACTUS, label: '🌵' },
    by: LAIA,
    minutes: 6,
    readyMinutes: 12,
    lines: [{ entry: 'Vi blanc' }, { entry: 'Clara' }, { entry: 'Aigua' }],
    payments: [{ method: 'cash', amount: 650, minutes: 6 }],
  },
  {
    n: 2,
    number: 23,
    status: 'ready',
    where: { table: table(10), label: '10' },
    minutes: 4,
    readyMinutes: 10,
    lines: [
      { entry: 'Combinat', options: ['Gin', 'Tònica'] },
      { entry: 'Tall de pizza', variant: 'Formatges' },
    ],
    payments: [{ method: 'customerPhone', amount: 800, minutes: 4, provider: 'paycomet' }],
    customerName: 'Carla',
  },
  {
    n: 3,
    number: 21,
    status: 'ready',
    where: { table: table(11), label: '11' },
    minutes: 3,
    readyMinutes: 8,
    lines: [
      { entry: 'Refresc', variant: 'Coca-Cola', qty: 2 },
      { entry: 'Tall de pizza', variant: 'Pernil i formatge' },
    ],
    payments: [{ method: 'tapToPay', amount: 700, minutes: 3, by: MARC }],
    by: MARC,
  },
  {
    n: 4,
    number: 19,
    status: 'ready',
    where: at12,
    minutes: 2,
    readyMinutes: 10,
    lines: [{ entry: 'Cervesa', qty: 2 }, { entry: 'Patates xips' }, { entry: 'Fruits secs' }],
  },
  {
    n: 5,
    number: 26,
    status: 'ready',
    where: { table: table(4), label: '4' },
    minutes: 5,
    readyMinutes: 9,
    taken: { by: PAU, minutes: 11 },
    lines: [{ entry: 'Combinat', options: ['Vodka', 'Red Bull'] }],
    payments: [{ method: 'customerPhone', amount: 600, minutes: 5, provider: 'redsys' }],
  },
  {
    n: 6,
    number: 15,
    status: 'ready',
    where: { table: table(27), label: '27' },
    minutes: 1,
    readyMinutes: 6,
    lines: [{ entry: 'Aigua' }, { entry: 'Fruits secs' }],
  },
  {
    n: 7,
    number: 33,
    status: 'ready',
    where: stage,
    minutes: 7,
    readyMinutes: 11,
    lines: [{ entry: 'Cervesa', qty: 2 }],
    payments: [{ method: 'customerPhone', amount: 500, minutes: 7 }],
  },
  {
    n: 8,
    number: 32,
    status: 'placed',
    where: { table: table(7), label: '7' },
    by: LAIA,
    minutes: 11,
    lines: [
      { entry: 'Combinat', options: ['Rom', 'Coca-Cola'] },
      { entry: 'Combinat', options: ['Vodka', 'Red Bull'] },
      { entry: 'Aigua' },
    ],
  },
  {
    n: 9,
    number: 31,
    status: 'placed',
    where: { table: CACTUS, label: '🌵' },
    minutes: 10,
    lines: [{ entry: 'Vi blanc', qty: 2 }, { entry: 'Fruits secs' }],
    payments: [{ method: 'customerPhone', amount: 700, minutes: 10 }],
  },
  {
    n: 10,
    number: 29,
    status: 'placed',
    where: stage,
    by: LAIA,
    minutes: 9,
    lines: [
      { entry: 'Refresc', variant: 'Fanta taronja', qty: 2 },
      { entry: 'Tall de pizza', variant: 'Pernil i formatge' },
    ],
  },
  {
    n: 11,
    number: 27,
    status: 'ready',
    // Nobody came for it (ADR 0014): «Ningú l'ha vinguda a buscar» in Per portar.
    where: { pickup: at12 },
    minutes: 2,
    readyMinutes: 5,
    lines: [{ entry: 'Tall de pizza', variant: 'Formatges' }],
    customerName: 'Jordi',
  },
  {
    n: 12,
    number: 18,
    status: 'ready',
    where: 'pickup',
    by: ONA,
    minutes: 5,
    readyMinutes: 8,
    lines: [{ entry: 'Patates xips' }, { entry: 'Aigua', qty: 2 }],
    payments: [{ method: 'externalTerminal', amount: 450, minutes: 5, by: ONA }],
  },
  {
    n: 13,
    number: 24,
    status: 'ready',
    where: at12,
    by: LAIA,
    minutes: 4,
    readyMinutes: 9,
    taken: { by: MARC, minutes: 10 },
    lines: [{ entry: 'Combinat', options: ['Gin', 'Tònica'] }, { entry: 'Cervesa' }],
    payments: [{ method: 'tapToPay', amount: 750, minutes: 6 }],
  },
  {
    n: 14,
    status: 'handedOver',
    where: 'onTheSpot',
    by: LAIA,
    minutes: 11,
    lines: [{ entry: 'Clara', qty: 2 }],
  },
  {
    n: 15,
    number: 22,
    status: 'ready',
    where: at12,
    by: ARNAU,
    minutes: 2,
    readyMinutes: 8,
    taken: { by: LAIA, minutes: 12 },
    lines: [{ entry: 'Cervesa', qty: 2 }],
  },
];

/**
 * Unpaid orders from customers (ADR 0018), added to the night by the fake: two on hold, and one being prepared whose
 * customer says how they'll pay.
 */
export const UNPAID_SPECS: readonly OrderSpec[] = [
  // On hold by the event's rule: 43,00 €, the customer pays with 50 €, and a part of it is ready to bring already.
  {
    n: 16,
    number: 37,
    status: 'placed',
    where: { table: table(10), label: '10' },
    minutes: 7,
    hold: { minutes: 7 },
    paying: { method: 'cash', cashCents: cents(5000) },
    lines: [
      { entry: 'Combinat', options: ['Gin', 'Tònica'], qty: 5 },
      { entry: 'Cervesa', qty: 5 },
      { entry: 'Tall de pizza', variant: 'Formatges' },
      { entry: 'Aigua' },
      { entry: 'Fruits secs', ready: true },
    ],
    customerName: 'Berta',
  },
  // Held by a member at the bar, with Marc on his way.
  {
    n: 17,
    number: 38,
    status: 'placed',
    where: { table: table(21), label: '21' },
    minutes: 8,
    hold: { minutes: 9, by: PAU, going: { by: MARC, minutes: 11 } },
    lines: [{ entry: 'Combinat', options: ['Vodka', 'Red Bull'], qty: 3 }],
  },
  // Being prepared, unpaid: it'll be by card.
  {
    n: 18,
    number: 39,
    status: 'placed',
    where: { table: table(11), label: '11' },
    minutes: 10,
    paying: { method: 'card' },
    lines: [{ entry: 'Clara', qty: 2 }, { entry: 'Patates xips' }],
    customerName: 'Nil',
  },
];

export function orders(): Order[] {
  return ORDER_SPECS.map(makeOrder);
}

export function unpaidOrders(): Order[] {
  return UNPAID_SPECS.map(makeOrder);
}

// Money and Jo --------------------------------------------------------------------------------------------------------

export function cashBoxes(paymentsCents: number, refundsCents: number): CashBox[] {
  const floatCents = 2000;
  return [
    {
      id: fixtureId('cashBox', 1),
      kind: 'member',
      memberId: LAIA,
      label: 'Laia',
      floatCents: cents(floatCents),
      paymentsCents: cents(paymentsCents),
      refundsCents: cents(refundsCents),
      expectedCents: cents(floatCents + paymentsCents - refundsCents),
    },
  ];
}

export function activity(): ActivityEntry[] {
  const entry = (n: number, minutes: number, summary: string, identification: 'selected' | 'pin'): ActivityEntry => ({
    id: fixtureId('auditEntry', n),
    at: at(minutes),
    eventId: EVENT_ID,
    action: identification === 'pin' ? 'refund.create' : 'payment.take',
    target: { kind: 'order', id: fixtureId('order', 20 + n) },
    summary,
    deviceId: TABLET,
    deviceName: 'Tauleta barra',
    identification,
  });
  return [
    entry(1, 8, 'Ha cobrat 7,50 € en efectiu de la comanda 14', 'selected'),
    entry(2, 3, 'Ha lliurat la comanda 9', 'selected'),
    entry(3, -20, 'Ha aprovat la devolució de 3,00 € de la comanda 4', 'pin'),
  ];
}

export const LIVE_CUSTOMERS: readonly OrderSpec[] = [
  {
    n: 40,
    number: 34,
    status: 'placed',
    where: { table: table(11), label: '11' },
    minutes: 12,
    lines: [{ entry: 'Cervesa' }, { entry: 'Patates xips' }],
  },
  {
    n: 41,
    number: 35,
    status: 'placed',
    where: { table: table(16), label: '16' },
    minutes: 13,
    lines: [{ entry: 'Combinat', options: ['Gin', 'Tònica'] }],
    payments: [{ method: 'customerPhone', amount: 500, minutes: 13 }],
  },
  {
    n: 42,
    number: 36,
    status: 'placed',
    where: 'pickup',
    minutes: 14,
    lines: [{ entry: 'Aigua', qty: 2 }],
  },
];

export const ZERO: Cents = cents(0);
