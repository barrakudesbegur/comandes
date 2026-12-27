import { z } from 'zod';

import {
  Event as EventSchema,
  exampleId,
  Menu as MenuSchema,
  Order as OrderSchema,
  RosterMember as RosterMemberSchema,
  Station as StationSchema,
} from '@comandes/contract';
import {
  DEFAULT_TABLE_LINK_TEMPLATE,
  resolveLineName,
  type EventId,
  type LineName,
  type MemberId,
  type NamedEntry,
  type StationId,
} from '@comandes/domain';

import type { Event, Menu, Order } from '@/api';

import type { RosterMember, Station } from './types.ts';

/**
 * Made-up data for the bar view's demo (`/dev/bar`) and its tests: the Quina Musical's bar, as in the BarView mockup.
 * Everything is built as the API would send it and parsed with the contract's schemas, so it's exactly what the app
 * gets from the real API. Names are the mockups' made-up ones.
 */
const ILLUSTRATIONS = 'https://comandes.barrakudesbegur.org/illustrations';

function illustration(key: string) {
  return { url: `${ILLUSTRATIONS}/${key}.svg`, mediaType: 'image/svg+xml' as const };
}

export const DEMO_EVENT_ID: EventId = exampleId('event', 77);
export const DEMO_BARRA: StationId = exampleId('station', 1);
export const DEMO_CUINA: StationId = exampleId('station', 2);

const iso = (ms: number): string => new Date(ms).toISOString();

// The roster ---------------------------------------------------------------------------------------------------------

const PEOPLE: readonly (readonly [string, boolean])[] = [
  ['Laia', false],
  ['Marc', false],
  ['Pau', false],
  ['Júlia', true],
  ['Arnau', true],
  ['Martina', false],
  ['Nil', false],
  ['Ona', false],
];

export function demoRoster(): readonly RosterMember[] {
  return z.array(RosterMemberSchema).parse(
    PEOPLE.map(([name, manager], index) => ({
      id: exampleId('member', index + 1),
      shortName: name,
      name,
      manager,
      hasPin: true,
    })),
  );
}

export function demoMember(shortName: string): MemberId {
  const index = PEOPLE.findIndex(([name]) => name === shortName);
  return exampleId('member', index < 0 ? 1 : index + 1);
}

/** The demo's managers' PIN. */
export const DEMO_PIN = '2468';

// The event and its stations -----------------------------------------------------------------------------------------

export function demoStations(createdAt: number): readonly Station[] {
  return z.array(StationSchema).parse([
    {
      id: DEMO_BARRA,
      name: 'Barra',
      sortOrder: 0,
      prepares: true,
      cashBoxId: exampleId('cashBox', 1),
      createdAt: iso(createdAt),
    },
    {
      id: DEMO_CUINA,
      name: 'Cuina',
      sortOrder: 1,
      prepares: true,
      cashBoxId: exampleId('cashBox', 2),
      createdAt: iso(createdAt),
    },
  ]);
}

export function demoEvent(now: number, paused = false): Event {
  return EventSchema.parse({
    id: DEMO_EVENT_ID,
    slug: 'quina-2026',
    tableLinkTemplate: DEFAULT_TABLE_LINK_TEMPLATE,
    name: 'Quina Musical 2026',
    status: 'open',
    timeZone: 'Europe/Madrid',
    currency: 'eur',
    defaultVatRate: 10,
    customerOrdering: { paused },
    unpaidOrderLimits: { maxOpenOrders: 10, maxTotalCents: 100_000 },
    payFirst: { mode: 'above', aboveCents: 5000 },
    askCashAmount: 'always',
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
    managerIds: [demoMember('Júlia'), demoMember('Arnau')],
    onlinePayments: { provider: 'stripe', available: ['stripe'] },
    createdAt: iso(now - 86_400_000),
    updatedAt: iso(now),
  });
}

// The menu -----------------------------------------------------------------------------------------------------------

interface ProductSpec {
  readonly n: number;
  readonly name: string;
  readonly price: number;
  readonly category: 1 | 2 | 3 | 4;
  readonly station: StationId;
  readonly alcohol?: boolean;
  readonly art: string;
  readonly variants?: readonly (readonly [name: string, art?: string])[];
  readonly options?: readonly (readonly [name: string, delta: number, art?: string])[];
  readonly allowNotes?: boolean;
}

const PRODUCTS: readonly ProductSpec[] = [
  { n: 1, name: 'Cervesa', price: 250, category: 2, station: DEMO_BARRA, alcohol: true, art: 'product-cervesa' },
  { n: 2, name: 'Clara', price: 200, category: 2, station: DEMO_BARRA, alcohol: true, art: 'product-clara' },
  { n: 3, name: 'Vi blanc', price: 300, category: 2, station: DEMO_BARRA, alcohol: true, art: 'product-vi-blanc' },
  { n: 4, name: 'Aigua', price: 150, category: 1, station: DEMO_BARRA, art: 'product-aigua' },
  {
    n: 5,
    name: 'Refresc',
    price: 200,
    category: 1,
    station: DEMO_BARRA,
    art: 'product-refresc',
    allowNotes: true,
    variants: [
      ['Coca-Cola', 'variant-refresc-coca-cola'],
      ['Coca-Cola Zero', 'variant-refresc-coca-cola-zero'],
      ['Fanta taronja', 'variant-refresc-fanta-taronja'],
      ['Fanta llimona', 'variant-refresc-fanta-llimona'],
      ['Nestea', 'variant-refresc-nestea'],
      ['Aquarius', 'variant-refresc-aquarius'],
    ],
  },
  {
    n: 6,
    name: 'Combinat',
    price: 500,
    category: 3,
    station: DEMO_BARRA,
    alcohol: true,
    art: 'product-combinat',
    allowNotes: true,
    variants: [
      ['Gin', 'option-combinat-ginebra'],
      ['Rom', 'option-combinat-rom'],
      ['Vodka', 'option-combinat-vodka'],
      ['Jäger', 'option-combinat-jager'],
      ['Whisky', 'option-combinat-whisky'],
      ['Ratafia', 'option-combinat-ratafia'],
    ],
    options: [
      ['Coca-Cola', 0, 'option-combinat-coca-cola'],
      ['Tònica', 0, 'option-combinat-tonica'],
      ['Llimona', 0, 'option-combinat-llimona'],
      ['Red Bull', 100, 'option-combinat-red-bull'],
    ],
  },
  {
    n: 10,
    name: 'Xarrup',
    price: 200,
    category: 3,
    station: DEMO_BARRA,
    alcohol: true,
    art: 'product-xarrup',
    options: [
      ['Ginebra', 0, 'option-xarrup-ginebra'],
      ['Rom', 0, 'option-xarrup-rom'],
      ['Vodka', 0, 'option-xarrup-vodka'],
      ['Jäger', 0, 'option-xarrup-jager'],
      ['Whisky', 0, 'option-xarrup-whisky'],
      ['Ratafia', 0, 'option-xarrup-ratafia'],
    ],
  },
  { n: 11, name: 'Ratafia', price: 300, category: 2, station: DEMO_BARRA, alcohol: true, art: 'product-ratafia' },
  { n: 7, name: 'Patates xips', price: 150, category: 4, station: DEMO_BARRA, art: 'product-patates-xips' },
  { n: 8, name: 'Fruits secs', price: 100, category: 4, station: DEMO_BARRA, art: 'product-fruits-secs' },
  {
    n: 9,
    name: 'Tall de pizza',
    price: 300,
    category: 4,
    station: DEMO_CUINA,
    art: 'product-tall-de-pizza',
    variants: [
      ['Pernil i formatge', 'variant-pizza-pernil-i-formatge'],
      ['Formatges', 'variant-pizza-formatges'],
    ],
  },
];

const variantN = (product: ProductSpec, index: number): number => product.n * 10 + index;
const optionN = (product: ProductSpec, index: number): number => product.n * 10 + index;

/** Line names (ADR 0011), written out as a manager would: the products' plurals, and variants that name a line. */
const PLURALS: Readonly<Record<string, string>> = {
  Cervesa: 'Cerveses',
  Clara: 'Clares',
  'Vi blanc': 'Vins blancs',
  Aigua: 'Aigües',
  Ratafia: 'Ratafies',
  Xarrup: 'Xarrups',
};
const VARIANT_NAMES: Readonly<Record<string, LineName>> = {
  'Coca-Cola': { one: 'Coca-Cola', other: 'Coca-Coles' },
  'Coca-Cola Zero': { one: 'Coca-Cola Zero', other: 'Coca-Coles Zero' },
  'Fanta taronja': { one: 'Fanta de taronja', other: 'Fantes de taronja' },
  'Fanta llimona': { one: 'Fanta de llimona', other: 'Fantes de llimona' },
  Nestea: { one: 'Nestea', other: 'Nesteas' },
  Gin: { one: 'Combinat de gin', other: 'Combinats de gin' },
  Rom: { one: 'Combinat de rom', other: 'Combinats de rom' },
  Vodka: { one: 'Combinat de vodka', other: 'Combinats de vodka' },
  Jäger: { one: 'Combinat de Jäger', other: 'Combinats de Jäger' },
  Ratafia: { one: 'Combinat de ratafia', other: 'Combinats de ratafia' },
  Whisky: { one: 'Combinat de whisky', other: 'Combinats de whisky' },
  'Pernil i formatge': { one: 'Pizza de pernil', other: 'Pizzes de pernil' },
  Formatges: { one: 'Pizza de formatges', other: 'Pizzes de formatges' },
};
const GIN_TONIC: LineName = { one: 'Gintònic', other: 'Gintònics' };

function productLineName(product: ProductSpec): { lineName?: LineName } {
  const other = PLURALS[product.name];
  return other === undefined ? {} : { lineName: { one: product.name, other } };
}

function variantLineName(product: ProductSpec, name: string): { lineName?: LineName } {
  const lineName = product.variants === undefined ? undefined : VARIANT_NAMES[name];
  return lineName === undefined ? {} : { lineName };
}

/** The parts of a product the line name rule reads, with the menu's ids. */
function namedEntry(product: ProductSpec): NamedEntry {
  return {
    name: product.name,
    ...productLineName(product),
    variants: (product.variants ?? [[product.name]]).map(([name], index) => ({
      id: exampleId('variant', variantN(product, index)),
      name,
      ...variantLineName(product, name),
    })),
    optionGroups: [
      {
        options: (product.options ?? []).map(([name], index) => ({
          id: exampleId('option', optionN(product, index)),
          name,
        })),
      },
    ],
    combinations:
      product.name === 'Combinat'
        ? [
            {
              variantId: exampleId('variant', variantN(product, 0)),
              optionIds: [exampleId('option', optionN(product, 1))],
              lineName: GIN_TONIC,
            },
          ]
        : [],
  };
}

function productSpec(name: string): ProductSpec {
  const product = PRODUCTS.find((candidate) => candidate.name === name);
  if (product === undefined) throw new Error(`No demo product ${name}`);
  return product;
}

export function demoMenu(now: number): Menu {
  return MenuSchema.parse({
    categories: [
      { id: exampleId('category', 1), name: 'Refrescs', sortOrder: 0, tone: 'drink' },
      { id: exampleId('category', 2), name: 'Cerveses i vins', sortOrder: 1, tone: 'beer' },
      { id: exampleId('category', 3), name: 'Combinats', sortOrder: 2, tone: 'mix' },
      { id: exampleId('category', 4), name: 'Menjar', sortOrder: 3, tone: 'food' },
    ],
    entries: PRODUCTS.map((product) => ({
      id: exampleId('menuEntry', product.n),
      productId: exampleId('product', product.n),
      categoryId: exampleId('category', product.category),
      stationId: product.station,
      name: product.name,
      ...productLineName(product),
      alcohol: product.alcohol === true,
      vatRate: 10,
      allowNotes: product.allowNotes === true,
      customerVisible: true,
      sortOrder: product.n,
      availability: product.n === 9 ? { kind: 'limited', remaining: 8 } : { kind: 'available' },
      variants: (product.variants ?? [[product.name]]).map(([name, art], index) => ({
        id: exampleId('variant', variantN(product, index)),
        name,
        ...variantLineName(product, name),
        priceCents: product.price,
        ...(art === undefined ? {} : { illustration: illustration(art) }),
      })),
      optionGroups:
        product.options === undefined
          ? []
          : [
              {
                id: exampleId('optionGroup', product.n),
                name: product.name === 'Xarrup' ? 'Què?' : 'Amb què?',
                min: 1,
                max: 1,
                options: product.options.map(([name, delta, art], index) => ({
                  id: exampleId('option', optionN(product, index)),
                  name,
                  priceDeltaCents: delta,
                  soldOut: false,
                  ...(art === undefined ? {} : { illustration: illustration(art) }),
                })),
              },
            ],
      combinations:
        product.name === 'Combinat'
          ? [
              {
                id: exampleId('combination', 1),
                variantId: exampleId('variant', variantN(product, 0)),
                optionIds: [exampleId('option', optionN(product, 1))],
                illustration: illustration('combination-combinat-gin-tonica'),
                lineName: GIN_TONIC,
              },
            ]
          : [],
      illustration: illustration(product.art),
      updatedAt: iso(now),
    })),
  });
}

// Orders -------------------------------------------------------------------------------------------------------------

export interface DemoLine {
  readonly product: string;
  readonly quantity: number;
  readonly variant?: string;
  readonly option?: string;
  readonly note?: string;
}

export type DemoHandover =
  | { readonly kind: 'pickup' }
  /** On the spot, from a member's phone: they wait at the bar (domain.md › Handover per kind). */
  | { readonly kind: 'now'; readonly member: string }
  | { readonly kind: 'table'; readonly label: string }
  | { readonly kind: 'place'; readonly place: string };

export interface DemoOrder {
  readonly n: number;
  /** None for an order on the spot. */
  readonly number?: number;
  readonly handover: DemoHandover;
  readonly customerName?: string;
  readonly paid: boolean;
  readonly handoverPayment?: { readonly method: 'cash' | 'card' };
  readonly minutesAgo: number;
  readonly lines: readonly DemoLine[];
  /** `ready` puts it on the shelf; `readyAt: 'barra'` makes only the bar's ticket ready. */
  readonly ready?: { readonly minutesAgo: number; readonly onlyBarra?: boolean };
  readonly takenBy?: string;
}

function lineArt(product: ProductSpec, variantIndex: number, optionIndex: number | undefined): string {
  if (product.name === 'Combinat' && variantIndex === 0 && optionIndex === 1) return 'combination-combinat-gin-tonica';
  if (optionIndex !== undefined) return product.options?.[optionIndex]?.[2] ?? product.art;
  return product.variants?.[variantIndex]?.[1] ?? product.art;
}

/** Table ids for the demo's tables: 5 Crockford base32 characters, as the venue map gives them. */
const TABLE_IDS: Readonly<Record<string, string>> = {
  '12': 'k7m2q',
  '🌵': 'c4c7s',
  '7': 'b7x2m',
  '30': 'd30aa',
  '31': 'd31ab',
};

export function demoOrder(spec: DemoOrder, now: number, seq: number): Order {
  const placedAt = now - spec.minutesAgo * 60_000;
  const lines = spec.lines.map((line, index) => {
    const product = productSpec(line.product);
    const variantIndex = Math.max(
      0,
      (product.variants ?? []).findIndex(([name]) => name === line.variant),
    );
    const optionIndex = product.options?.findIndex(([name]) => name === line.option);
    const option = optionIndex === undefined || optionIndex < 0 ? undefined : product.options?.[optionIndex];
    const unit = product.price + (option?.[1] ?? 0);
    const named = resolveLineName(namedEntry(product), {
      variantId: exampleId('variant', variantN(product, variantIndex)),
      optionIds:
        option === undefined || optionIndex === undefined ? [] : [exampleId('option', optionN(product, optionIndex))],
    });
    return {
      id: exampleId('line', spec.n * 20 + index),
      kind: 'menuEntry' as const,
      menuEntryId: exampleId('menuEntry', product.n),
      productId: exampleId('product', product.n),
      productName: product.name,
      variantId: exampleId('variant', variantN(product, variantIndex)),
      ...(product.variants === undefined ? {} : { variantName: product.variants[variantIndex]?.[0] ?? '' }),
      options:
        option === undefined || optionIndex === undefined
          ? []
          : [
              {
                optionId: exampleId('option', optionN(product, optionIndex)),
                optionGroupId: exampleId('optionGroup', product.n),
                name: option[0],
                priceDeltaCents: option[1],
              },
            ],
      lineName: named.lineName,
      otherPicks: [...named.otherPicks],
      unitPriceCents: unit,
      quantity: line.quantity,
      totalCents: unit * line.quantity,
      vatRate: 10,
      alcohol: product.alcohol === true,
      stationId: product.station,
      ...(line.note === undefined ? {} : { note: line.note }),
      illustration: illustration(
        lineArt(product, variantIndex, optionIndex === undefined || optionIndex < 0 ? undefined : optionIndex),
      ),
    };
  });
  const due = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const stations = [...new Set(lines.map((line) => line.stationId))];
  const readyAt = spec.ready === undefined ? undefined : now - spec.ready.minutesAgo * 60_000;
  const tickets = stations.map((stationId) => {
    const isReady = readyAt !== undefined && (spec.ready?.onlyBarra !== true || stationId === DEMO_BARRA);
    return isReady
      ? { stationId, status: 'ready', readyAt: iso(readyAt), lineIds: [] }
      : { stationId, status: 'preparing', lineIds: [] };
  });
  const allReady = tickets.every((ticket) => ticket.status === 'ready');
  // Lines carry their own readiness (ADR 0010): those of a ready ticket are ready since then.
  const readyStations = new Set(
    tickets.filter((ticket) => ticket.status === 'ready').map((ticket) => ticket.stationId),
  );
  // A member carrying it carries its ready lines (ADR 0012).
  const taken = spec.takenBy === undefined ? undefined : { memberId: demoMember(spec.takenBy), at: iso(now - 30_000) };
  const markedLines = lines.map((line) =>
    readyAt !== undefined && readyStations.has(line.stationId)
      ? { ...line, readyAt: iso(readyAt), ...(taken === undefined ? {} : { taken }) }
      : line,
  );
  const handover =
    spec.handover.kind === 'pickup'
      ? { kind: 'pickup' }
      : spec.handover.kind === 'now'
        ? { kind: 'onTheSpot' }
        : spec.handover.kind === 'table'
          ? {
              kind: 'delivery',
              destination: {
                kind: 'table',
                tableId: TABLE_IDS[spec.handover.label] ?? 'z9z9z',
                tableLabel: spec.handover.label,
              },
            }
          : { kind: 'delivery', destination: { kind: 'place', place: spec.handover.place } };
  return OrderSchema.parse({
    id: exampleId('order', spec.n),
    eventId: DEMO_EVENT_ID,
    ...(spec.number === undefined ? {} : { number: spec.number }),
    ...(spec.handover.kind === 'now'
      ? { placedBy: { memberId: demoMember(spec.handover.member), deviceId: exampleId('device', 5) } }
      : {}),
    status: allReady ? 'ready' : 'placed',
    channel: spec.customerName === undefined ? 'member' : 'customer',
    ...(spec.customerName === undefined ? {} : { customerName: spec.customerName }),
    handover,
    lines: markedLines,
    tickets: tickets.map((ticket) => ({
      ...ticket,
      lineIds: lines.filter((line) => line.stationId === ticket.stationId).map((line) => line.id),
    })),
    ...(taken === undefined ? {} : { taken }),
    ...(spec.handoverPayment === undefined ? {} : { handoverPayment: spec.handoverPayment }),
    paymentState: spec.paid ? 'paid' : 'unpaid',
    refunded: false,
    money: {
      itemsCents: due,
      giveAwayCents: 0,
      dueCents: due,
      paidCents: spec.paid ? due : 0,
      balanceCents: spec.paid ? 0 : due,
      refundedCents: 0,
      pendingCents: 0,
      vat: [],
    },
    // Optimistic transitions recompute the balance from the payment records.
    payments:
      spec.paid && due > 0
        ? [
            {
              id: exampleId('payment', spec.n),
              orderId: exampleId('order', spec.n),
              method: 'externalTerminal',
              amountCents: due,
              status: 'succeeded',
              createdAt: iso(placedAt),
              succeededAt: iso(placedAt),
              takenBy: { memberId: demoMember('Arnau'), deviceId: exampleId('device', 5) },
            },
          ]
        : [],
    refunds: [],
    createdAt: iso(placedAt),
    placedAt: iso(placedAt),
    ...(allReady && readyAt !== undefined ? { readyAt: iso(readyAt) } : {}),
    autoClosed: false,
    updatedAt: iso(readyAt ?? placedAt),
    seq,
    version: 1,
  });
}

/** The mockup's queue (BarView › state.queue) and shelf (state.shelf). */
export const DEMO_ORDERS: readonly DemoOrder[] = [
  {
    n: 14,
    number: 14,
    handover: { kind: 'table', label: '12' },
    customerName: 'Montse',
    paid: true,
    minutesAgo: 12,
    lines: [
      { product: 'Cervesa', quantity: 3 },
      { product: 'Combinat', quantity: 1, variant: 'Gin', option: 'Tònica' },
      { product: 'Refresc', quantity: 1, variant: 'Fanta taronja', note: 'Sense gel' },
      { product: 'Tall de pizza', quantity: 1, variant: 'Formatges' },
    ],
  },
  {
    n: 17,
    number: 17,
    handover: { kind: 'pickup' },
    customerName: 'Jordi',
    paid: false,
    minutesAgo: 9,
    lines: [{ product: 'Cervesa', quantity: 3 }],
  },
  {
    n: 19,
    number: 19,
    handover: { kind: 'place', place: "Al costat de l'escenari" },
    paid: true,
    minutesAgo: 7,
    lines: [
      { product: 'Combinat', quantity: 2, variant: 'Rom', option: 'Coca-Cola' },
      { product: 'Combinat', quantity: 1, variant: 'Gin', option: 'Red Bull', note: 'Amb poc gel' },
    ],
  },
  {
    n: 21,
    handover: { kind: 'now', member: 'Pau' },
    paid: true,
    minutesAgo: 4,
    lines: [
      { product: 'Cervesa', quantity: 2 },
      { product: 'Patates xips', quantity: 1 },
    ],
  },
  {
    n: 23,
    number: 23,
    handover: { kind: 'pickup' },
    customerName: 'Rosa',
    paid: false,
    minutesAgo: 3,
    lines: [
      { product: 'Cervesa', quantity: 4 },
      { product: 'Aigua', quantity: 2 },
      { product: 'Fruits secs', quantity: 1 },
    ],
  },
  {
    n: 24,
    number: 24,
    handover: { kind: 'table', label: '🌵' },
    paid: true,
    minutesAgo: 1,
    lines: [
      { product: 'Cervesa', quantity: 2 },
      { product: 'Combinat', quantity: 1, variant: 'Gin', option: 'Llimona' },
      { product: 'Vi blanc', quantity: 1 },
    ],
  },
  {
    n: 10,
    number: 10,
    handover: { kind: 'table', label: '7' },
    paid: true,
    minutesAgo: 14,
    lines: [{ product: 'Clara', quantity: 2 }],
    ready: { minutesAgo: 5 },
    takenBy: 'Marc',
  },
  {
    n: 11,
    number: 11,
    handover: { kind: 'pickup' },
    customerName: 'Pere',
    paid: true,
    minutesAgo: 11,
    lines: [{ product: 'Refresc', quantity: 2, variant: 'Coca-Cola' }],
    ready: { minutesAgo: 3 },
  },
  {
    n: 13,
    number: 13,
    handover: { kind: 'pickup' },
    paid: false,
    minutesAgo: 9,
    lines: [
      { product: 'Cervesa', quantity: 1 },
      { product: 'Patates xips', quantity: 1 },
    ],
    ready: { minutesAgo: 2 },
  },
  {
    n: 16,
    number: 16,
    handover: { kind: 'table', label: '30' },
    paid: true,
    minutesAgo: 6,
    lines: [
      { product: 'Vi blanc', quantity: 2 },
      { product: 'Tall de pizza', quantity: 2, variant: 'Pernil i formatge' },
    ],
    ready: { minutesAgo: 1, onlyBarra: true },
  },
];

/** What arrives when the demo simulates a new order (BarView › sims()). */
export const DEMO_ARRIVALS: readonly Omit<DemoOrder, 'n' | 'number' | 'minutesAgo'>[] = [
  {
    handover: { kind: 'pickup' },
    customerName: 'Núria',
    paid: true,
    lines: [
      { product: 'Cervesa', quantity: 2 },
      { product: 'Refresc', quantity: 1, variant: 'Coca-Cola' },
    ],
  },
  {
    handover: { kind: 'table', label: '31' },
    handoverPayment: { method: 'card' },
    paid: false,
    lines: [
      { product: 'Combinat', quantity: 1, variant: 'Vodka', option: 'Llimona' },
      { product: 'Clara', quantity: 1 },
    ],
  },
  {
    handover: { kind: 'place', place: 'Banc de la plaça, samarreta groga' },
    customerName: 'Carles',
    paid: true,
    lines: [
      { product: 'Vi blanc', quantity: 2 },
      { product: 'Fruits secs', quantity: 1 },
    ],
  },
  {
    handover: { kind: 'pickup' },
    paid: false,
    lines: [
      { product: 'Aigua', quantity: 3 },
      { product: 'Patates xips', quantity: 1 },
      { product: 'Tall de pizza', quantity: 1, variant: 'Formatges' },
    ],
  },
];

export function demoOrders(now: number): readonly Order[] {
  return DEMO_ORDERS.map((spec, index) => demoOrder(spec, now, index + 1));
}
