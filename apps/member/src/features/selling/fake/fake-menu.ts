import {
  cents,
  DEFAULT_VAT_RATE,
  encodeUlid,
  suggestCombinations,
  ID_PREFIXES,
  normalizeTableId,
  parseId,
  type Id,
  type IdKind,
  type TableId,
} from '@comandes/domain';

import type { Collaborator, Menu, MenuEntry, StockItem, Tables } from '@/api/types';

/**
 * The Quina Musical's menu as the mockups show it (design/mockups/Main.dc.html), padded with the night's other
 * products to about 60 entries, so the grid is measured at the size it'll have. Used by the selling fake
 * (fake-api.ts) and by the unit tests. Ids are deterministic. Nothing here is real data.
 */

const BASE_TIME = Date.UTC(2026, 11, 27, 18, 0, 0);
const UPDATED_AT = new Date(BASE_TIME).toISOString();

/** A deterministic, well-formed id: `ent_…`, `var_…`. */
export function fakeId<K extends IdKind>(kind: K, n: number): Id<K> {
  const random = new Uint8Array(10);
  random[0] = Object.keys(ID_PREFIXES).indexOf(kind);
  random[8] = (n >> 8) & 255;
  random[9] = n & 255;
  const id = parseId(kind, `${ID_PREFIXES[kind]}_${encodeUlid(BASE_TIME + n, random)}`);
  if (id === undefined) throw new Error(`Made a malformed ${kind} id`);
  return id;
}

const ART_BASE = 'https://comandes.barrakudesbegur.org/illustrations/';
const ICON_BASE = 'https://comandes.barrakudesbegur.org/icons/';

function art(name: string): { url: string; mediaType: 'image/svg+xml' } {
  return { url: `${ART_BASE}${name}.svg`, mediaType: 'image/svg+xml' };
}

interface CategorySpec {
  readonly key: string;
  readonly name: string;
  readonly tone: 'drink' | 'beer' | 'mix' | 'food' | 'card';
  readonly icon?: string;
}

const CATEGORIES: readonly CategorySpec[] = [
  { key: 'refrescs', name: 'Refrescs', tone: 'drink', icon: 'icon-refresc' },
  { key: 'cerveses', name: 'Cerveses', tone: 'beer', icon: 'icon-cervesa' },
  { key: 'combinats', name: 'Combinats', tone: 'mix', icon: 'icon-combinat' },
  { key: 'xarrups', name: 'Xarrups', tone: 'mix', icon: 'icon-xarrup' },
  { key: 'menjar', name: 'Menjar', tone: 'food' },
  { key: 'cartrons', name: 'Cartrons', tone: 'card' },
  { key: 'fitxes', name: 'Fitxes', tone: 'card', icon: 'icon-copa' },
];

interface EntrySpec {
  readonly name: string;
  /** The line name's plural (ADR 0011); left out, the name has none of its own («2 × Patates xips»). */
  readonly plural?: string;
  /** The price's label (ADR 0013): «Des de la Quina 4». */
  readonly priceLabel?: string;
  readonly category: string;
  readonly price: number;
  readonly alcohol?: boolean;
  readonly art?: string;
  readonly description?: string;
  /** Customers never see it (ADR 0019): members only. */
  readonly membersOnly?: boolean;
  readonly variants?: readonly {
    readonly name: string;
    /** The variant's own line name, singular and plural: «Coca-Cola» / «Coca-Coles». */
    readonly lineName?: readonly [string, string];
    readonly art?: string;
    readonly price?: number;
    /** The shared stock item it takes from (`FAKE_STOCK`). */
    readonly stock?: FakeStockKey;
    readonly membersOnly?: boolean;
  }[];
  readonly group?: {
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly {
      readonly name: string;
      readonly delta: number;
      readonly art?: string;
      readonly soldOut?: boolean;
      readonly stock?: FakeStockKey;
      readonly membersOnly?: boolean;
    }[];
  };
  readonly combinations?: readonly {
    readonly variant: string;
    readonly option: string;
    readonly art: string;
    /** Its line name, singular and plural: «Gintònic» / «Gintònics». */
    readonly lineName?: readonly [string, string];
  }[];
  readonly availability?: MenuEntry['availability'];
  readonly allowNotes?: boolean;
}

/**
 * The night's shared stock: the Coca-Cola cans, sold as Refresc · Coca-Cola and in a Combinat, and the last Nestea
 * cans («Queden 3»). The fake room counts them down as it sells.
 */
const FAKE_STOCK = [
  { key: 'cocaCola', name: 'Coca-Cola', remaining: 30, initial: 48 },
  { key: 'nestea', name: 'Nestea', remaining: 3, initial: 24 },
] as const;

type FakeStockKey = (typeof FAKE_STOCK)[number]['key'];

function stockItemIdOf(key: FakeStockKey) {
  return fakeId('stockItem', FAKE_STOCK.findIndex((item) => item.key === key) + 1);
}

/** The fake's stock items, fresh each time. */
export function fakeStockItems(): StockItem[] {
  return FAKE_STOCK.map((item, index) => ({
    id: fakeId('stockItem', index + 1),
    name: item.name,
    remaining: item.remaining,
    initial: item.initial,
    version: item.initial - item.remaining + 1,
    updatedAt: UPDATED_AT,
  }));
}

/** The fake's collaborators: the DJ and the band with allowances, the crew and the town hall without. */
export function fakeCollaborators(): Omit<Collaborator, 'used'>[] {
  const people = [
    { name: 'DJ Pau', kind: 'dj', allowance: 6 },
    { name: 'Els Catarres', kind: 'band', allowance: 20 },
    { name: 'Muntatge', kind: 'crew' },
    { name: 'Ajuntament', kind: 'townHall', allowance: 4 },
  ] as const;
  return people.map((person, index) => ({
    id: fakeId('collaborator', index + 1),
    ...person,
    version: 1,
    createdAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
  }));
}

function stockLinkOf(key: FakeStockKey | undefined) {
  return key === undefined ? {} : { stockLink: { stockItemId: stockItemIdOf(key), quantity: 1 } };
}

const BAR = fakeId('station', 1);
const KITCHEN = fakeId('station', 2);

const ENTRIES: readonly EntrySpec[] = [
  { name: 'Aigua', plural: 'Aigües', category: 'refrescs', price: 150, art: 'product-aigua' },
  {
    name: 'Refresc',
    category: 'refrescs',
    price: 200,
    art: 'product-refresc',
    variants: [
      { name: 'Coca-Cola', lineName: ['Coca-Cola', 'Coca-Coles'], art: 'variant-refresc-coca-cola', stock: 'cocaCola' },
      {
        name: 'Coca-Cola Zero',
        lineName: ['Coca-Cola Zero', 'Coca-Coles Zero'],
        art: 'variant-refresc-coca-cola-zero',
      },
      {
        name: 'Fanta taronja',
        lineName: ['Fanta de taronja', 'Fantes de taronja'],
        art: 'variant-refresc-fanta-taronja',
      },
      {
        name: 'Fanta llimona',
        lineName: ['Fanta de llimona', 'Fantes de llimona'],
        art: 'variant-refresc-fanta-llimona',
      },
      { name: 'Nestea', lineName: ['Nestea', 'Nesteas'], art: 'variant-refresc-nestea', stock: 'nestea' },
      { name: 'Aquarius', lineName: ['Aquarius', 'Aquarius'], art: 'variant-refresc-aquarius' },
    ],
  },
  { name: 'Aigua amb gas', category: 'refrescs', price: 180, art: 'product-aigua' },
  { name: 'Tònica', plural: 'Tòniques', category: 'refrescs', price: 200, art: 'product-refresc' },
  { name: 'Red Bull', plural: 'Red Bulls', category: 'refrescs', price: 300, art: 'option-combinat-red-bull' },
  { name: 'Suc de taronja', plural: 'Sucs de taronja', category: 'refrescs', price: 200 },
  {
    name: 'Cafè',
    category: 'refrescs',
    price: 120,
    allowNotes: true,
    variants: [
      { name: 'Sol', lineName: ['Cafè sol', 'Cafès sols'] },
      { name: 'Tallat', lineName: ['Tallat', 'Tallats'] },
      { name: 'Amb llet', lineName: ['Cafè amb llet', 'Cafès amb llet'], price: 150 },
    ],
  },
  { name: 'Cervesa', plural: 'Cerveses', category: 'cerveses', price: 250, alcohol: true, art: 'product-cervesa' },
  { name: 'Clara', plural: 'Clares', category: 'cerveses', price: 200, alcohol: true, art: 'product-clara' },
  { name: 'Free Damm', plural: 'Free Damms', category: 'cerveses', price: 250, art: 'product-free-damm' },
  { name: 'Vi blanc', plural: 'Vins blancs', category: 'cerveses', price: 300, alcohol: true, art: 'product-vi-blanc' },
  { name: 'Vi negre', plural: 'Vins negres', category: 'cerveses', price: 300, alcohol: true, art: 'product-vi-blanc' },
  { name: 'Ratafia', plural: 'Ratafies', category: 'cerveses', price: 300, alcohol: true, art: 'product-ratafia' },
  {
    name: 'Gerra de cervesa',
    category: 'cerveses',
    price: 900,
    alcohol: true,
    art: 'product-cervesa',
    availability: { kind: 'limited', remaining: 12 },
  },
  {
    name: 'Cava',
    category: 'cerveses',
    price: 400,
    alcohol: true,
    art: 'product-vi-blanc',
    availability: { kind: 'limited', remaining: 4 },
  },
  { name: 'Sangria', plural: 'Sangries', category: 'cerveses', price: 350, alcohol: true },
  {
    name: 'Combinat',
    category: 'combinats',
    price: 500,
    alcohol: true,
    art: 'product-combinat',
    allowNotes: true,
    variants: [
      { name: 'Gin', lineName: ['Combinat de gin', 'Combinats de gin'] },
      { name: 'Rom', lineName: ['Combinat de rom', 'Combinats de rom'] },
      { name: 'Vodka', lineName: ['Combinat de vodka', 'Combinats de vodka'] },
      { name: 'Whisky', lineName: ['Combinat de whisky', 'Combinats de whisky'] },
      { name: 'Ratafia', lineName: ['Combinat de ratafia', 'Combinats de ratafia'], art: 'option-combinat-ratafia' },
    ],
    group: {
      name: 'Amb què?',
      min: 1,
      max: 1,
      options: [
        { name: 'Coca-Cola', delta: 0, art: 'option-combinat-coca-cola', stock: 'cocaCola' },
        { name: 'Tònica', delta: 0, art: 'option-combinat-tonica' },
        { name: 'Llimona', delta: 0, art: 'option-combinat-llimona' },
        // Members only (ADR 0019): the bar sells it, customers never see it.
        { name: 'Red Bull', delta: 100, art: 'option-combinat-red-bull', membersOnly: true },
      ],
    },
    combinations: [
      { variant: 'Gin', option: 'Tònica', art: 'combination-combinat-gin-tonica', lineName: ['Gintònic', 'Gintònics'] },
      { variant: 'Rom', option: 'Coca-Cola', art: 'option-combinat-coca-cola', lineName: ['Roncola', 'Roncoles'] },
      { variant: 'Vodka', option: 'Llimona', art: 'option-combinat-llimona' },
      { variant: 'Vodka', option: 'Red Bull', art: 'option-combinat-red-bull' },
    ],
  },
  {
    name: 'Mojito',
    plural: 'Mojitos',
    category: 'combinats',
    price: 600,
    alcohol: true,
    availability: { kind: 'unavailable', reason: 'Durant la quina' },
  },
  {
    name: 'Cubata premium',
    category: 'combinats',
    price: 700,
    alcohol: true,
    art: 'product-combinat',
    variants: [{ name: 'Gin premium' }, { name: 'Rom premium' }],
  },
  // Members only (ADR 0019): the bar and the members at the tables sell it; customers never see it.
  {
    name: 'Vermut',
    plural: 'Vermuts',
    category: 'combinats',
    price: 300,
    alcohol: true,
    art: 'product-vermut',
    membersOnly: true,
    group: {
      name: 'Extres',
      min: 0,
      max: 2,
      options: [
        { name: 'Olives', delta: 0 },
        { name: 'Sifó', delta: 0 },
        { name: 'Patates', delta: 50, soldOut: true },
      ],
    },
  },
  {
    name: 'Xarrup',
    plural: 'Xarrups',
    category: 'xarrups',
    price: 200,
    alcohol: true,
    art: 'product-xarrup',
    group: {
      name: 'Què?',
      min: 1,
      max: 1,
      options: [
        { name: 'Ginebra', delta: 0, art: 'option-xarrup-ginebra' },
        { name: 'Rom', delta: 0, art: 'option-xarrup-rom' },
        { name: 'Vodka', delta: 0, art: 'option-xarrup-vodka' },
        { name: 'Whisky', delta: 0, art: 'option-xarrup-whisky' },
        { name: 'Jäger', delta: 0, art: 'option-xarrup-jager' },
        { name: 'Ratafia', delta: 0, art: 'option-xarrup-ratafia' },
      ],
    },
  },
  { name: 'Xarrup de préssec', category: 'xarrups', price: 200, alcohol: true, art: 'product-xarrup' },
  { name: 'Xarrup de poma', category: 'xarrups', price: 200, alcohol: true, art: 'product-xarrup' },
  { name: 'Xarrup de llimona', category: 'xarrups', price: 200, alcohol: true, art: 'product-xarrup' },
  { name: 'Xarrup de maduixa', category: 'xarrups', price: 200, alcohol: true, art: 'product-xarrup' },
  { name: 'Patates xips', category: 'menjar', price: 150, art: 'product-patates-xips' },
  { name: 'Fruits secs', category: 'menjar', price: 100, art: 'product-fruits-secs' },
  {
    name: 'Crispetes',
    category: 'menjar',
    price: 100,
    art: 'product-crispetes',
    availability: { kind: 'soldOut', cause: 'stock' },
  },
  {
    name: 'Tall de pizza',
    category: 'menjar',
    price: 300,
    art: 'product-tall-de-pizza',
    availability: { kind: 'limited', remaining: 8 },
    variants: [
      { name: 'Pernil i formatge', art: 'variant-pizza-pernil-i-formatge' },
      { name: 'Formatges', art: 'variant-pizza-formatges' },
    ],
  },
  { name: 'Entrepà de pernil', plural: 'Entrepans de pernil', category: 'menjar', price: 450, allowNotes: true },
  { name: 'Entrepà vegetal', plural: 'Entrepans vegetals', category: 'menjar', price: 400, allowNotes: true },
  {
    name: 'Frankfurt',
    plural: 'Frankfurts',
    category: 'menjar',
    price: 350,
    allowNotes: true,
    group: {
      name: 'Salses',
      min: 0,
      options: [
        { name: 'Quétxup', delta: 0 },
        { name: 'Mostassa', delta: 0 },
        { name: 'Maionesa', delta: 0 },
      ],
    },
  },
  { name: 'Nachos', category: 'menjar', price: 400 },
  { name: 'Galetes', category: 'menjar', price: 150 },
  { name: 'Xocolatina', plural: 'Xocolatines', category: 'menjar', price: 150 },
  { name: 'Gominoles', category: 'menjar', price: 100, availability: { kind: 'limited', remaining: 30 } },
  { name: 'Coca de recapte', category: 'menjar', price: 250, availability: { kind: 'soldOut', cause: 'manual' } },
  // Its price falls as the Quinas go by, with a label saying why (ADR 0013).
  {
    name: 'Cartró normal',
    plural: 'Cartrons normals',
    category: 'cartrons',
    price: 1050,
    priceLabel: 'Des de la Quina 4',
    art: 'product-cartro-normal',
  },
  // During a round quina's cloud stops it for the players only: members still sell it.
  {
    name: 'Cartró especial',
    category: 'cartrons',
    price: 500,
    art: 'product-cartro-especial',
    availability: { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' },
  },
  {
    name: 'Cartró infantil',
    category: 'cartrons',
    price: 300,
    art: 'product-cartro-normal',
    description: 'Per als petits',
  },
  { name: 'Pack 3 cartrons', category: 'cartrons', price: 3000, art: 'product-cartro-normal' },
  {
    name: 'Cartró de la sort',
    category: 'cartrons',
    price: 1000,
    art: 'product-cartro-especial',
    availability: { kind: 'limited', remaining: 3 },
  },
  { name: 'Fitxa aigua', category: 'fitxes', price: 150 },
  { name: 'Fitxa refresc', category: 'fitxes', price: 200 },
  { name: 'Fitxa cervesa', category: 'fitxes', price: 250, alcohol: true },
  { name: 'Fitxa xarrup', category: 'fitxes', price: 200, alcohol: true },
  { name: 'Fitxa copa', category: 'fitxes', price: 500, alcohol: true },
  { name: 'Fitxa combinat', category: 'fitxes', price: 500, alcohol: true },
  { name: 'Fitxa Red Bull', category: 'fitxes', price: 300 },
  { name: 'Got reutilitzable', category: 'fitxes', price: 100 },
  { name: 'Mocador de festa', category: 'fitxes', price: 500, availability: { kind: 'limited', remaining: 20 } },
  {
    name: 'Samarreta',
    category: 'fitxes',
    price: 1500,
    variants: [{ name: 'S' }, { name: 'M' }, { name: 'L' }, { name: 'XL' }],
  },
  { name: 'Gorra', category: 'fitxes', price: 1000 },
  { name: 'Ventall', category: 'fitxes', price: 300 },
  { name: 'Polsera', category: 'fitxes', price: 200 },
  { name: 'Tassa', category: 'fitxes', price: 800 },
  { name: 'Clauer', category: 'fitxes', price: 300, availability: { kind: 'soldOut', cause: 'manual' } },
  { name: 'Bossa', category: 'fitxes', price: 600 },
  { name: 'Xapa', category: 'fitxes', price: 100 },
];

/** The catalog's combinations as the server suggests them on a night with no orders yet (none: left out). */
function withSuggestions(
  entry: Pick<MenuEntry, 'variants' | 'optionGroups' | 'combinations'>,
): Pick<MenuEntry, 'suggestions'> {
  const suggestions = suggestCombinations(entry, []).map((suggestion) => ({
    ...suggestion,
    optionIds: [...suggestion.optionIds],
  }));
  return suggestions.length === 0 ? {} : { suggestions };
}

function build(): Menu {
  let counter = 0;
  const next = (): number => {
    counter += 1;
    return counter;
  };
  const categoryIds = new Map(CATEGORIES.map((category, index) => [category.key, fakeId('category', index + 1)]));
  const categories: Menu['categories'] = CATEGORIES.map((category, index) => ({
    id: fakeId('category', index + 1),
    name: category.name,
    sortOrder: index,
    tone: category.tone,
    ...(category.icon === undefined
      ? {}
      : { icon: { url: `${ICON_BASE}${category.icon}.svg`, mediaType: 'image/svg+xml' as const } }),
  }));
  const entries = ENTRIES.map((spec, index): MenuEntry => {
    const categoryId = categoryIds.get(spec.category);
    if (categoryId === undefined) throw new Error(`Unknown category ${spec.category}`);
    const variants = (spec.variants ?? [{ name: spec.name }]).map((variant) => ({
      id: fakeId('variant', next()),
      name: variant.name,
      priceCents: cents(variant.price ?? spec.price),
      ...(variant.lineName === undefined ? {} : { lineName: { one: variant.lineName[0], other: variant.lineName[1] } }),
      ...(variant.art === undefined ? {} : { illustration: art(variant.art) }),
      ...stockLinkOf('stock' in variant ? variant.stock : undefined),
      ...('membersOnly' in variant && variant.membersOnly ? { customerVisible: false } : {}),
    }));
    const group = spec.group;
    const optionGroups: MenuEntry['optionGroups'] =
      group === undefined
        ? []
        : [
            {
              id: fakeId('optionGroup', next()),
              name: group.name,
              min: group.min,
              ...(group.max === undefined ? {} : { max: group.max }),
              options: group.options.map((option) => ({
                id: fakeId('option', next()),
                name: option.name,
                priceDeltaCents: cents(option.delta),
                soldOut: option.soldOut === true,
                ...(option.art === undefined ? {} : { illustration: art(option.art) }),
                ...stockLinkOf(option.stock),
                ...(option.membersOnly === true ? { customerVisible: false } : {}),
              })),
            },
          ];
    const combinations: MenuEntry['combinations'] = (spec.combinations ?? []).flatMap((combination) => {
      const variant = variants.find((candidate) => candidate.name === combination.variant);
      const option = optionGroups[0]?.options.find((candidate) => candidate.name === combination.option);
      if (variant === undefined || option === undefined) return [];
      return [
        {
          id: fakeId('combination', next()),
          variantId: variant.id,
          optionIds: [option.id],
          illustration: art(combination.art),
          ...(combination.lineName === undefined
            ? {}
            : { lineName: { one: combination.lineName[0], other: combination.lineName[1] } }),
        },
      ];
    });
    const food = spec.category === 'menjar';
    return {
      id: fakeId('menuEntry', index + 1),
      productId: fakeId('product', index + 1),
      categoryId,
      stationId: food ? KITCHEN : BAR,
      name: spec.name,
      ...(spec.plural === undefined ? {} : { lineName: { one: spec.name, other: spec.plural } }),
      ...(spec.priceLabel === undefined ? {} : { priceLabel: spec.priceLabel }),
      ...(spec.description === undefined ? {} : { description: spec.description }),
      alcohol: spec.alcohol === true,
      vatRate: DEFAULT_VAT_RATE,
      allowNotes: spec.allowNotes === true,
      customerVisible: spec.membersOnly !== true,
      sortOrder: index,
      availability: spec.availability ?? { kind: 'available' },
      variants,
      optionGroups,
      combinations,
      ...withSuggestions({ variants, optionGroups, combinations }),
      ...(spec.art === undefined ? {} : { illustration: art(spec.art) }),
      updatedAt: UPDATED_AT,
    };
  });
  return { categories, entries };
}

/** A fresh copy each time, so the fake's stock and a test's changes never leak into another. */
export function fakeMenu(): Menu {
  return build();
}

export const FAKE_STATIONS = { bar: BAR, kitchen: KITCHEN } as const;

/** A small venue: the Carpa and the open-air area, with labels as the mockups use them (numbers and an emoji). */
export interface FakeTable {
  readonly label: string;
  readonly area: 'carpa' | 'descoberta';
  readonly x: number;
  readonly y: number;
  readonly shape: 'round' | 'rect';
}

export const FAKE_AREAS = {
  carpa: { id: fakeId('area', 1), label: 'Carpa', x: 20, y: 20, width: 560, height: 300 },
  descoberta: { id: fakeId('area', 2), label: 'Zona descoberta', x: 20, y: 350, width: 560, height: 230 },
} as const;

const TABLE_CODES = 'abcdefghjkmnpqrstvwxyz0123456789';

/** Table ids are 5 Crockford characters; these are made up and stable. */
export function fakeTableId(n: number): string {
  const a = TABLE_CODES.charAt(n % 32);
  const b = TABLE_CODES.charAt(Math.floor(n / 32) % 32);
  return `t${b}${a}k7`;
}

export function fakeTables(): readonly FakeTable[] {
  const tables: FakeTable[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 6; column += 1) {
      tables.push({
        label: String(row * 6 + column + 1),
        area: 'carpa',
        x: 70 + column * 88,
        y: 90 + row * 80,
        shape: 'rect',
      });
    }
  }
  const emoji = ['🌵', '🎺', '🍕', '🎲', '⭐', '🐙'];
  emoji.forEach((label, index) => {
    tables.push({ label, area: 'descoberta', x: 70 + index * 88, y: 420 + (index % 2) * 70, shape: 'round' });
  });
  return tables;
}

/** The fake venue map (without its version): the tables where `fakeTables` puts them, the two areas and the bar. */
export function fakeVenueMap() {
  return {
    width: 600,
    height: 600,
    areas: Object.values(FAKE_AREAS),
    landmarks: [{ id: fakeId('landmark', 1), label: 'Barra', x: 300, y: 330, icon: 'bar' }],
    tables: fakeTables().map((table, index) => ({
      id: tableIdOf(index),
      label: table.label,
      shape: table.shape,
      x: table.x,
      y: table.y,
      width: table.shape === 'round' ? 56 : 64,
      height: table.shape === 'round' ? 56 : 48,
      rotation: 0,
      areaId: FAKE_AREAS[table.area].id,
    })),
  };
}

export function fakeTablesList(): Tables {
  const map = fakeVenueMap();
  return {
    tables: fakeTables().map((table, index) => ({
      id: tableIdOf(index),
      label: table.label,
      areaId: FAKE_AREAS[table.area].id,
    })),
    areas: Object.values(FAKE_AREAS).map((area) => ({ id: area.id, label: area.label })),
    version: 1,
    map: {
      ...map,
      tables: map.tables.map(({ id, shape, x, y, width, height, rotation }) => ({
        id,
        shape,
        x,
        y,
        width,
        height,
        rotation,
      })),
    },
  };
}

export function tableIdOf(index: number): TableId {
  const id = normalizeTableId(fakeTableId(index));
  if (id === undefined) throw new Error(`Made a malformed table id: ${fakeTableId(index)}`);
  return id;
}
