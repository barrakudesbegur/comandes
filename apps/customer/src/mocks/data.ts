import {
  cents,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_PAY_FIRST,
  encodeUlid,
  ID_PREFIXES,
  type Id,
  type IdKind,
  isId,
  isTableId,
  type StockItem,
  type TableId,
  UNPAID_ORDER_CEILING,
  vatRate,
  CROCKFORD_ALPHABET,
} from '@comandes/domain';

import type { Category, Illustration, Menu, MenuEntry, PublicEvent, Tables } from '../lib/api/index.ts';

/**
 * The Quina Musical's menu, as in the mockups (design/mockups/CustomerApp.dc.html), with the starter stickers from
 * design/illustrations. Made-up but realistic: prices in cents, VAT included.
 */

const T0 = Date.parse('2026-12-27T19:00:00.000Z');
const kinds = Object.keys(ID_PREFIXES);

/** A stable id of a kind: the same on every load, so a phone's saved cart survives a reload of the mock. */
export function mockId<K extends IdKind>(kind: K, n: number): Id<K> {
  const random = new Uint8Array(10);
  random[0] = kinds.indexOf(kind);
  random[8] = Math.floor(n / 256);
  random[9] = n % 256;
  const id = `${ID_PREFIXES[kind]}_${encodeUlid(T0 + n, random)}`;
  if (!isId(kind, id)) throw new Error(`Bad mock id ${id}`);
  return id;
}

// `no-inline`: small SVGs would otherwise become data: URLs, and the contract wants http(s) URLs, as R2 serves them.
const illustrations = import.meta.glob<string>('../../../../design/illustrations/*.svg', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});
const icons = import.meta.glob<string>('../../../../design/icons/*.svg', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});

function absolute(url: string): string {
  return new URL(url, location.origin).href;
}

function art(name: string): Illustration {
  const url = illustrations[`../../../../design/illustrations/${name}.svg`];
  if (url === undefined) throw new Error(`No illustration ${name}`);
  return { url: absolute(url), mediaType: 'image/svg+xml' };
}

/** A drawing from design/icons, by its name (`icon-cervesa`). */
export function icon(name: string): Illustration {
  const url = icons[`../../../../design/icons/${name}.svg`];
  if (url === undefined) throw new Error(`No icon ${name}`);
  return { url: absolute(url), mediaType: 'image/svg+xml' };
}

export const EVENT_ID = mockId('event', 1);
export const EVENT_SLUG = 'quina-2026';
const BAR = mockId('station', 1);
const UPDATED = '2026-12-27T19:00:00.000Z';

export function mockEvent(): PublicEvent {
  return {
    id: EVENT_ID,
    slug: EVENT_SLUG,
    name: 'Quina Musical 2026',
    status: 'open',
    startsAt: '2026-12-27T20:00:00.000Z',
    timeZone: 'Europe/Madrid',
    currency: 'eur',
    defaultVatRate: vatRate(10),
    customerOrdering: { paused: false },
    unpaidOrderLimits: { ...UNPAID_ORDER_CEILING },
    payFirst: { ...DEFAULT_PAY_FIRST },
    askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
    // A placeholder NIF, address, email and phone: the real ones come from the API and never live in this public repo.
    seller: {
      name: 'Associació Juvenil Barrakudes',
      taxId: 'G00000000',
      address: 'Carrer de prova 1, 17255 Begur, Espanya',
      email: 'hola@example.org',
      phone: '+34 600 000 000',
    },
    notices: {
      ageRestriction: 'No venem alcohol a menors de 18 anys.',
      noWithdrawal: 'Productes per consumir ara: sense dret de desistiment.',
      notAnInvoice: 'Això no és una factura.',
    },
    stripe: {
      publishableKey: 'pk_test_mock',
      livemode: false,
      captureMethod: 'automatic_async',
      paymentMethodConfiguration: 'pmc_mock',
    },
  } satisfies PublicEvent;
}

const categories: Category[] = [
  { id: mockId('category', 1), name: 'Begudes', sortOrder: 1, tone: 'drink', icon: icon('icon-refresc') },
  { id: mockId('category', 2), name: 'Combinats', sortOrder: 2, tone: 'mix', icon: icon('icon-combinat') },
  { id: mockId('category', 3), name: 'Menjar', sortOrder: 3, tone: 'food' },
  { id: mockId('category', 4), name: 'Cartrons', sortOrder: 4, tone: 'card' },
];

/**
 * The event's stock items: one count for the same can, whichever way it's sold. Nestea is nearly out, so a few
 * orders (or `__mock.sellStock('Nestea')`) show «Queden N» and «Esgotat» on Refresc and Combinat alike.
 */
const STOCK = {
  nestea: { id: mockId('stockItem', 1), name: 'Nestea', remaining: 3, initial: 24 },
  redBull: { id: mockId('stockItem', 2), name: 'Red Bull', remaining: 8, initial: 24 },
} as const satisfies Record<string, StockItem>;

type StockKey = keyof typeof STOCK;

export function mockStockItems(): StockItem[] {
  return Object.values(STOCK).map((item) => ({ ...item }));
}

let counter = 0;
const next = () => (counter += 1);

interface EntrySpec {
  readonly name: string;
  readonly category: number;
  readonly price: number;
  readonly art?: string;
  readonly description?: string;
  readonly alcohol?: boolean;
  readonly allowNotes?: boolean;
  readonly availability?: MenuEntry['availability'];
  /** The line name (ADR 0011): singular and plural. */
  readonly line?: Plural;
  /** Why it costs this now (ADR 0013), as quina's cloud sets it with the price. */
  readonly priceLabel?: string;
  readonly variants?: readonly (readonly [name: string, art?: string | undefined, line?: Plural])[];
  readonly groups?: readonly {
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly (readonly [name: string, delta: number, art?: string])[];
  }[];
  readonly combos?: readonly {
    readonly variant?: string;
    readonly options: readonly string[];
    readonly art: string;
    readonly line?: Plural;
  }[];
  /** Variants and options (by name) that take from a stock item. */
  readonly stock?: Readonly<Record<string, StockKey>>;
}

type Plural = readonly [one: string, other: string];

function lineName(line: Plural | undefined) {
  return line === undefined ? {} : { lineName: { one: line[0], other: line[1] } };
}

function stockLink(spec: EntrySpec, name: string) {
  const key = spec.stock?.[name];
  return key === undefined ? {} : { stockLink: { stockItemId: STOCK[key].id, quantity: 1 } };
}

function entry(spec: EntrySpec, sortOrder: number): MenuEntry {
  const n = next();
  const variants = (spec.variants ?? [[spec.name]]).map(([name, variantArt, line], i) => ({
    id: mockId('variant', n * 10 + i),
    name,
    priceCents: cents(spec.price),
    ...(variantArt === undefined ? {} : { illustration: art(variantArt) }),
    ...lineName(line),
    ...stockLink(spec, name),
  }));
  const optionGroups = (spec.groups ?? []).map((group, g) => ({
    id: mockId('optionGroup', n * 10 + g),
    name: group.name,
    min: group.min,
    ...(group.max === undefined ? {} : { max: group.max }),
    options: group.options.map(([name, delta, optionArt], i) => ({
      id: mockId('option', n * 100 + g * 10 + i),
      name,
      priceDeltaCents: cents(delta),
      soldOut: false,
      ...(optionArt === undefined ? {} : { illustration: art(optionArt) }),
      ...stockLink(spec, name),
    })),
  }));
  const optionByName = new Map(
    optionGroups.flatMap((group) => group.options.map((option) => [option.name, option.id])),
  );
  const variantByName = new Map(variants.map((variant) => [variant.name, variant.id]));
  const combinations = (spec.combos ?? []).map((combo, i) => {
    const variantId = combo.variant === undefined ? undefined : variantByName.get(combo.variant);
    return {
      id: mockId('combination', n * 10 + i),
      ...(variantId === undefined ? {} : { variantId }),
      optionIds: combo.options.flatMap((name) => {
        const id = optionByName.get(name);
        return id === undefined ? [] : [id];
      }),
      illustration: art(combo.art),
      ...lineName(combo.line),
    };
  });
  const category = categories[spec.category];
  if (category === undefined) throw new Error('No such category');
  return {
    id: mockId('menuEntry', n),
    productId: mockId('product', n),
    categoryId: category.id,
    stationId: BAR,
    name: spec.name,
    ...(spec.description === undefined ? {} : { description: spec.description }),
    alcohol: spec.alcohol ?? false,
    vatRate: vatRate(10),
    allowNotes: spec.allowNotes ?? false,
    customerVisible: true,
    sortOrder,
    availability: spec.availability ?? { kind: 'available' },
    variants,
    optionGroups,
    combinations,
    ...(spec.art === undefined ? {} : { illustration: art(spec.art) }),
    ...lineName(spec.line),
    ...(spec.priceLabel === undefined ? {} : { priceLabel: spec.priceLabel }),
    updatedAt: UPDATED,
  };
}

const SPECS: readonly EntrySpec[] = [
  { name: 'Aigua', category: 0, price: 150, art: 'product-aigua', line: ['Aigua', 'Aigües'] },
  {
    name: 'Refresc',
    category: 0,
    price: 200,
    art: 'product-refresc',
    description: 'Coca-Cola, Fanta taronja i més',
    variants: [
      ['Coca-Cola', 'variant-refresc-coca-cola', ['Coca-Cola', 'Coca-Coles']],
      ['Coca-Cola Zero', 'variant-refresc-coca-cola-zero', ['Coca-Cola Zero', 'Coca-Coles Zero']],
      ['Fanta taronja', 'variant-refresc-fanta-taronja', ['Fanta de taronja', 'Fantes de taronja']],
      ['Fanta llimona', 'variant-refresc-fanta-llimona', ['Fanta de llimona', 'Fantes de llimona']],
      ['Nestea', 'variant-refresc-nestea', ['Nestea', 'Nesteas']],
      ['Aquarius', 'variant-refresc-aquarius', ['Aquarius', 'Aquarius']],
      ['Red Bull', 'variant-refresc-red-bull', ['Red Bull', 'Red Bulls']],
    ],
    stock: { Nestea: 'nestea', 'Red Bull': 'redBull' },
  },
  { name: 'Cervesa', category: 0, price: 250, art: 'product-cervesa', alcohol: true, line: ['Cervesa', 'Cerveses'] },
  { name: 'Clara', category: 0, price: 200, art: 'product-clara', alcohol: true, line: ['Clara', 'Clares'] },
  { name: 'Free Damm', category: 0, price: 250, art: 'product-free-damm', description: 'Sense alcohol' },
  {
    name: 'Vi blanc',
    category: 0,
    price: 300,
    art: 'product-vi-blanc',
    alcohol: true,
    line: ['Vi blanc', 'Vins blancs'],
  },
  {
    name: 'Combinat',
    category: 1,
    price: 500,
    art: 'product-combinat',
    alcohol: true,
    allowNotes: true,
    description: 'Gin, rom, vodka o whisky',
    variants: [
      ['Gin', undefined, ['Combinat de gin', 'Combinats de gin']],
      ['Rom', undefined, ['Combinat de rom', 'Combinats de rom']],
      ['Vodka', undefined, ['Combinat de vodka', 'Combinats de vodka']],
      ['Whisky', undefined, ['Combinat de whisky', 'Combinats de whisky']],
    ],
    groups: [
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          ['Coca-Cola', 0, 'option-combinat-coca-cola'],
          ['Tònica', 0, 'option-combinat-tonica'],
          ['Llimona', 0, 'option-combinat-llimona'],
          ['Red Bull', 100, 'option-combinat-red-bull'],
          ['Nestea', 0, 'variant-refresc-nestea'],
        ],
      },
    ],
    combos: [
      { variant: 'Gin', options: ['Tònica'], art: 'combination-combinat-gin-tonica', line: ['Gintònic', 'Gintònics'] },
    ],
    stock: { Nestea: 'nestea', 'Red Bull': 'redBull' },
  },
  {
    name: 'Xarrup',
    category: 1,
    price: 200,
    art: 'product-xarrup',
    alcohol: true,
    description: 'Un xupito de la casa',
    line: ['Xarrup', 'Xarrups'],
  },
  { name: 'Patates xips', category: 2, price: 150, art: 'product-patates-xips' },
  { name: 'Fruits secs', category: 2, price: 100, art: 'product-fruits-secs' },
  {
    name: 'Crispetes',
    category: 2,
    price: 100,
    art: 'product-crispetes',
    availability: { kind: 'soldOut', cause: 'stock' },
  },
  {
    name: 'Tall de pizza',
    category: 2,
    price: 300,
    art: 'product-tall-de-pizza',
    allowNotes: true,
    description: 'Pernil i formatge o formatges',
    availability: { kind: 'limited', remaining: 8 },
    variants: [
      [
        'Pernil i formatge',
        'variant-pizza-pernil-i-formatge',
        ['Tall de pernil i formatge', 'Talls de pernil i formatge'],
      ],
      ['Formatges', 'variant-pizza-formatges', ['Tall de formatges', 'Talls de formatges']],
    ],
  },
  {
    name: 'Cartró normal',
    category: 3,
    // 1,50 € for each Quina still to play: 7 from the fourth one (ADR 0004, ADR 0013).
    price: 1050,
    priceLabel: 'Des de la Quina 4',
    art: 'product-cartro-normal',
    line: ['Cartró normal', 'Cartrons normals'],
    description: 'Per a la propera ronda',
  },
  { name: 'Cartró especial', category: 3, price: 500, art: 'product-cartro-especial', description: 'Juga tota la nit' },
];

export function mockMenu(): Menu {
  counter = 0;
  return { categories, entries: SPECS.map((spec, i) => entry(spec, i + 1)) };
}

/**
 * The tables: 1 to 28 and a cactus, with stable ids. Table 12 is the spec's example, `k7m2q`. On the map they're five
 * rows of six round tables, under the stage, with the bar along the bottom.
 */
export function mockTables(): Tables {
  const labels = [...Array.from({ length: 28 }, (_, i) => String(i + 1)), '🌵'];
  const tables = labels.map((label, i) => {
    const id =
      label === '12'
        ? 'k7m2q'
        : `t${CROCKFORD_ALPHABET[Math.floor(i / 32) + 1] ?? '1'}0${CROCKFORD_ALPHABET[i % 32] ?? '0'}x`;
    if (!isTableId(id)) throw new Error(`Bad table id ${id}`);
    const tableId: TableId = id;
    return { id: tableId, label };
  });
  const map = {
    width: 360,
    height: 400,
    tables: tables.map(({ id }, i) => ({
      id,
      shape: 'round' as const,
      x: 40 + (i % 6) * 56,
      y: 90 + Math.floor(i / 6) * 56,
      width: 44,
      height: 44,
      rotation: 0,
    })),
    landmarks: [
      { id: mockId('landmark', 1), label: 'Escenari', x: 180, y: 28, width: 320, height: 40, icon: 'stage' },
      { id: mockId('landmark', 2), label: 'Barra', x: 180, y: 372, width: 320, height: 40, icon: 'bar' },
    ],
    areas: [],
  };
  return { tables, areas: [], version: 1, map };
}
