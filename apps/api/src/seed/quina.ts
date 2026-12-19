import type { WebhookEventType } from '@comandes/domain';

/**
 * The Quina Musical's menu, as the organizers set it on 30 Nov 2026, and the test data around it. The seed loads it
 * (local and staging), and so does scripts/production-data.ts through the admin API (production). Both find what
 * exists by name (and `formerNames`), update it to match, and add what's missing, so a rerun after a change here
 * updates products, variants, options, prices, combinations, illustrations and line names in the catalog and on the
 * menus.
 * Prices are in cents, VAT included, at the catalog's default rate (10%). Nothing here is real personal data.
 */

export type SeedTone = 'drink' | 'beer' | 'mix' | 'food' | 'card';

export interface SeedCategory {
  readonly key: string;
  readonly name: string;
  /** Names it had before: a category saved under one is renamed, keeping its id (and its menus' entries in it). */
  readonly formerNames?: readonly string[];
  readonly tone: SeedTone;
  readonly icon?: string;
}

/**
 * A variant, an option or an option group: its stable `key` (unique within its product, or its group; what other
 * seed data links to, such as stock items), its name on screen, and names it had before. The catalog itself has no
 * keys: the seed and the production loader find a saved item by its name or a former one.
 */
interface Named {
  readonly key: string;
  readonly name: string;
  readonly formerNames?: readonly string[];
}

/** What one of a pick is called on orders (ADR 0011), written out with its plural: no guessed plurals in data. */
export interface SeedLineName {
  readonly one: string;
  readonly other: string;
}

/** Members only (ADR 0019): customers never see or order it; members still sell it. Left out: customers see it. */
interface Hideable {
  readonly customerVisible?: false;
}

export interface SeedVariant extends Named, Hideable {
  readonly illustration?: string;
  readonly lineName?: SeedLineName;
}

export interface SeedOption extends Named, Hideable {
  readonly deltaCents: number;
  readonly illustration?: string;
  readonly lineName?: SeedLineName;
}

export interface SeedOptionGroup extends Named {
  readonly min: number;
  readonly max?: number;
  readonly options: readonly SeedOption[];
}

/** A combination: its options by key, its illustration, and its line name (whose singular labels the suggestion). */
export interface SeedCombination {
  readonly lineName?: SeedLineName;
  readonly variant?: string;
  readonly options: readonly string[];
  readonly illustration: string;
}

export interface SeedProduct extends Named, Hideable {
  readonly description?: string;
  readonly category: string;
  readonly priceCents: number;
  readonly alcohol?: boolean;
  readonly illustration?: string;
  readonly lineName?: SeedLineName;
  /** Its card's colour, when not its category's: the beers and the spirits inside «Begudes». */
  readonly tone?: SeedTone;
  /** Several priced forms, all at `priceCents`; a product with one form gets one variant named like the product. */
  readonly variants?: readonly SeedVariant[];
  readonly groups?: readonly SeedOptionGroup[];
  /** In this order: the menu's default suggestions follow it. */
  readonly combinations?: readonly SeedCombination[];
}

/**
 * The menu's three pills, in this order (the organizers, 3 Dec 2026). «Begudes» is the old «Refrescs», so it keeps
 * that id; its icon is the glass (`icon-copa.svg`), which reads as any drink, where the old bottle said soft drink.
 */
export const CATEGORIES: readonly SeedCategory[] = [
  { key: 'begudes', name: 'Begudes', formerNames: ['Refrescs'], tone: 'drink', icon: 'icon-copa.svg' },
  { key: 'menjar', name: 'Menjar', tone: 'food' },
  { key: 'cartrons', name: 'Cartrons', tone: 'card' },
];

/**
 * Categories merged into another: their products (archived ones too) move into it, then the category is deleted, so
 * no menu and no catalog list shows it. An event's menu keeps its own copy, used by nothing once its entries moved
 * (a closed event's entries stay where they were).
 */
export const RETIRED_CATEGORIES: readonly { readonly name: string; readonly into: string }[] = [
  { name: 'Cerveses', into: 'begudes' },
  { name: 'Combinats', into: 'begudes' },
  { name: 'Xarrups', into: 'begudes' },
];

export interface Spirit {
  readonly key: string;
  readonly name: string;
  /** How it reads inside a line name: «Combinat de ginebra», «Xarrup de Jäger». */
  readonly inName: string;
  /** Its bottle, for Combinat's «Alcohol». */
  readonly bottle?: string;
  /** Its shot, for Xarrup's «Què?». */
  readonly shot?: string;
}

/**
 * The spirits, one list for Combinat's «Alcohol» and Xarrup's «Què?»: any spirit goes in any drink, so one added here
 * is offered in both (its drawings are optional). A bottle that runs out is marked sold out as an option of each entry.
 */
export const SPIRITS: readonly Spirit[] = [
  {
    key: 'ginebra',
    name: 'Ginebra',
    inName: 'ginebra',
    bottle: 'option-combinat-ginebra.svg',
    shot: 'option-xarrup-ginebra.svg',
  },
  { key: 'rom', name: 'Rom', inName: 'rom', bottle: 'option-combinat-rom.svg', shot: 'option-xarrup-rom.svg' },
  {
    key: 'vodka',
    name: 'Vodka',
    inName: 'vodka',
    bottle: 'option-combinat-vodka.svg',
    shot: 'option-xarrup-vodka.svg',
  },
  {
    key: 'jager',
    name: 'Jäger',
    inName: 'Jäger',
    bottle: 'option-combinat-jager.svg',
    shot: 'option-xarrup-jager.svg',
  },
  {
    key: 'whisky',
    name: 'Whisky',
    inName: 'whisky',
    bottle: 'option-combinat-whisky.svg',
    shot: 'option-xarrup-whisky.svg',
  },
  // The members who run the bar, 18 Dec 2026: ratafia in a Combinat and as a Xarrup, and on its own (below).
  {
    key: 'ratafia',
    name: 'Ratafia',
    inName: 'ratafia',
    bottle: 'option-combinat-ratafia.svg',
    shot: 'option-xarrup-ratafia.svg',
  },
];

/**
 * The spirits as one product's options, each with its drawing and a line name made from the product's: a Combinat of
 * rum is «Combinat de rom» / «Combinats de rom», whatever its mixer (which the order still says).
 */
function spirits(drawing: 'bottle' | 'shot', product: SeedLineName): SeedOption[] {
  return SPIRITS.map((spirit) => {
    const illustration = spirit[drawing];
    return {
      key: spirit.key,
      name: spirit.name,
      deltaCents: 0,
      ...(illustration === undefined ? {} : { illustration }),
      lineName: { one: `${product.one} de ${spirit.inName}`, other: `${product.other} de ${spirit.inName}` },
    };
  });
}

/** A name that reads the same for any count: «2 × Crispetes». */
function same(name: string): SeedLineName {
  return { one: name, other: name };
}

export const PRODUCTS: readonly SeedProduct[] = [
  // Begudes: soft drinks, then beer and wine (beer's colour), then spirits (mix's colour).
  {
    key: 'aigua',
    name: 'Aigua',
    category: 'begudes',
    priceCents: 150,
    illustration: 'product-aigua.svg',
    lineName: { one: 'Aigua', other: 'Aigües' },
  },
  {
    key: 'refresc',
    name: 'Refresc',
    category: 'begudes',
    priceCents: 200,
    illustration: 'product-refresc.svg',
    lineName: { one: 'Refresc', other: 'Refrescos' },
    variants: [
      {
        key: 'fanta-llimona',
        name: 'Fanta Llimona',
        illustration: 'variant-refresc-fanta-llimona.svg',
        lineName: { one: 'Fanta de llimona', other: 'Fantes de llimona' },
      },
      {
        key: 'fanta-taronja',
        name: 'Fanta Taronja',
        illustration: 'variant-refresc-fanta-taronja.svg',
        lineName: { one: 'Fanta de taronja', other: 'Fantes de taronja' },
      },
      {
        key: 'coca-cola',
        name: 'Coca-Cola',
        illustration: 'variant-refresc-coca-cola.svg',
        lineName: { one: 'Coca-Cola', other: 'Coca-Coles' },
      },
      {
        key: 'coca-cola-zero',
        name: 'Coca-Cola Zero',
        illustration: 'variant-refresc-coca-cola-zero.svg',
        lineName: { one: 'Coca-Cola Zero', other: 'Coca-Coles Zero' },
      },
      {
        key: 'nestea',
        name: 'Nestea',
        illustration: 'variant-refresc-nestea.svg',
        lineName: { one: 'Nestea', other: 'Nestees' },
      },
      {
        key: 'aquarius',
        name: 'Aquarius',
        illustration: 'variant-refresc-aquarius.svg',
        lineName: same('Aquarius'),
      },
      // The organizers list it with the soft drinks, at their price.
      {
        key: 'red-bull',
        name: 'Red Bull',
        illustration: 'variant-refresc-red-bull.svg',
        lineName: { one: 'Red Bull', other: 'Red Bulls' },
      },
    ],
  },
  {
    key: 'birra',
    name: 'Birra',
    formerNames: ['Cervesa'],
    category: 'begudes',
    priceCents: 250,
    alcohol: true,
    tone: 'beer',
    illustration: 'product-cervesa.svg',
    lineName: { one: 'Birra', other: 'Birres' },
    variants: [
      {
        key: 'estrella',
        name: 'Estrella',
        illustration: 'variant-birra-estrella.svg',
        lineName: { one: 'Estrella', other: 'Estrelles' },
      },
      {
        key: 'daura',
        name: 'Daura',
        illustration: 'variant-birra-daura.svg',
        lineName: { one: 'Daura', other: 'Daures' },
      },
    ],
  },
  {
    key: 'clara',
    name: 'Clara',
    category: 'begudes',
    priceCents: 250,
    alcohol: true,
    tone: 'beer',
    illustration: 'product-clara.svg',
    lineName: { one: 'Clara', other: 'Clares' },
  },
  {
    key: 'vi-blanc',
    name: 'Vi blanc',
    category: 'begudes',
    priceCents: 300,
    alcohol: true,
    tone: 'beer',
    illustration: 'product-vi-blanc.svg',
    lineName: { one: 'Vi blanc', other: 'Vins blancs' },
  },
  // The members who run the bar, 18 Dec 2026: members only (ADR 0019), so the bar and the tables sell it and customers
  // never see it.
  {
    key: 'vermut',
    name: 'Vermut',
    category: 'begudes',
    priceCents: 300,
    alcohol: true,
    tone: 'beer',
    customerVisible: false,
    illustration: 'product-vermut.svg',
    lineName: { one: 'Vermut', other: 'Vermuts' },
  },
  // The two beers finish the second row on a phone. Keep straight ratafia with the singles,
  // then line up the six mixed drinks with their six shots in the same order.
  {
    key: 'ratafia',
    name: 'Ratafia',
    category: 'begudes',
    priceCents: 300,
    alcohol: true,
    tone: 'beer',
    illustration: 'product-ratafia.svg',
    lineName: { one: 'Ratafia', other: 'Ratafies' },
  },
  {
    key: 'combinat',
    name: 'Combinat',
    category: 'begudes',
    priceCents: 500,
    alcohol: true,
    tone: 'mix',
    illustration: 'product-combinat.svg',
    lineName: { one: 'Combinat', other: 'Combinats' },
    // «Alcohol» first, as it's asked. Its bottles then show over the mixer's can; a named combination over both. The
    // same goes for names: «Combinat de rom» (and the mixer below it), or a combination's «Roncola».
    groups: [
      {
        key: 'alcohol',
        name: 'Alcohol',
        min: 1,
        max: 1,
        options: spirits('bottle', { one: 'Combinat', other: 'Combinats' }),
      },
      {
        key: 'amb-que',
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { key: 'coca-cola', name: 'Coca-Cola', deltaCents: 0, illustration: 'variant-refresc-coca-cola.svg' },
          {
            key: 'coca-cola-zero',
            name: 'Coca-Cola Zero',
            deltaCents: 0,
            illustration: 'variant-refresc-coca-cola-zero.svg',
          },
          {
            key: 'fanta-taronja',
            name: 'Fanta Taronja',
            deltaCents: 0,
            illustration: 'variant-refresc-fanta-taronja.svg',
          },
          {
            key: 'fanta-llimona',
            name: 'Fanta Llimona',
            formerNames: ['Llimona'],
            deltaCents: 0,
            illustration: 'variant-refresc-fanta-llimona.svg',
          },
          { key: 'nestea', name: 'Nestea', deltaCents: 0, illustration: 'variant-refresc-nestea.svg' },
          { key: 'tonica', name: 'Tònica', deltaCents: 0, illustration: 'option-combinat-tonica.svg' },
          { key: 'red-bull', name: 'Red Bull', deltaCents: 100, illustration: 'variant-refresc-red-bull.svg' },
        ],
      },
    ],
    // The default suggestions, most ordered first, until the night's own counts take over.
    combinations: [
      {
        lineName: { one: 'Gintònic', other: 'Gintònics' },
        options: ['ginebra', 'tonica'],
        illustration: 'combination-combinat-gin-tonica.svg',
      },
      {
        lineName: { one: 'Roncola', other: 'Roncoles' },
        options: ['rom', 'coca-cola'],
        illustration: 'combination-combinat-rom-coca-cola.svg',
      },
      {
        lineName: { one: 'Vodka llimona', other: 'Vodkes llimona' },
        options: ['vodka', 'fanta-llimona'],
        illustration: 'combination-combinat-vodka-fanta-llimona.svg',
      },
      {
        lineName: { one: 'Whisky-cola', other: 'Whisky-coles' },
        options: ['whisky', 'coca-cola'],
        illustration: 'combination-combinat-whisky-coca-cola.svg',
      },
      {
        lineName: { one: 'Vodka Red Bull', other: 'Vodkes Red Bull' },
        options: ['vodka', 'red-bull'],
        illustration: 'combination-combinat-vodka-red-bull.svg',
      },
      {
        lineName: { one: 'Jäger Red Bull', other: 'Jägers Red Bull' },
        options: ['jager', 'red-bull'],
        illustration: 'combination-combinat-jager-red-bull.svg',
      },
    ],
  },
  {
    key: 'xarrup',
    name: 'Xarrup',
    category: 'begudes',
    priceCents: 200,
    alcohol: true,
    tone: 'mix',
    illustration: 'product-xarrup.svg',
    lineName: { one: 'Xarrup', other: 'Xarrups' },
    groups: [
      { key: 'que', name: 'Què?', min: 1, max: 1, options: spirits('shot', { one: 'Xarrup', other: 'Xarrups' }) },
    ],
  },
  // Menjar.
  {
    key: 'patates-xips',
    name: 'Patates xips',
    category: 'menjar',
    priceCents: 150,
    illustration: 'product-patates-xips.svg',
    lineName: same('Patates xips'),
    variants: [
      {
        key: 'ruedas',
        name: 'Ruedas',
        illustration: 'variant-patates-xips-ruedas.svg',
        lineName: same('Patates Ruedas'),
      },
      {
        key: 'caseras',
        name: 'Caseras',
        illustration: 'product-patates-xips.svg',
        lineName: same('Patates Caseras'),
      },
    ],
  },
  {
    key: 'fruits-secs',
    name: 'Barreja de fruits secs',
    formerNames: ['Fruits secs'],
    category: 'menjar',
    priceCents: 100,
    illustration: 'product-fruits-secs.svg',
    lineName: { one: 'Barreja de fruits secs', other: 'Barreges de fruits secs' },
  },
  {
    key: 'crispetes',
    name: 'Crispetes',
    category: 'menjar',
    priceCents: 100,
    illustration: 'product-crispetes.svg',
    lineName: same('Crispetes'),
  },
  {
    key: 'palitos-fuet-formatge',
    name: 'Palitos, fuet i formatge',
    category: 'menjar',
    priceCents: 400,
    illustration: 'product-palitos-fuet-formatge.svg',
    lineName: same('Palitos, fuet i formatge'),
  },
  {
    key: 'bikini',
    name: 'Bikini',
    category: 'menjar',
    priceCents: 350,
    illustration: 'product-bikini.svg',
    lineName: { one: 'Bikini', other: 'Bikinis' },
    variants: [
      {
        key: 'pernil',
        name: 'Pernil',
        illustration: 'variant-bikini-pernil.svg',
        lineName: { one: 'Bikini de pernil', other: 'Bikinis de pernil' },
      },
      {
        key: 'formatge',
        name: 'Formatge',
        illustration: 'variant-bikini-formatge.svg',
        lineName: { one: 'Bikini de formatge', other: 'Bikinis de formatge' },
      },
      {
        key: 'nutella',
        name: 'Nutella',
        illustration: 'variant-bikini-nutella.svg',
        lineName: { one: 'Bikini de Nutella', other: 'Bikinis de Nutella' },
      },
      {
        key: 'pernil-i-formatge',
        name: 'Pernil i formatge',
        illustration: 'product-bikini.svg',
        lineName: { one: 'Bikini de pernil i formatge', other: 'Bikinis de pernil i formatge' },
      },
    ],
  },
  // quina's card entries: one variant each, customer-visible; quina's cloud sets their price and availability, so a
  // rerun leaves their entries as they are (it only moves them to «Cartrons»). The normal card starts at 15 €: quina's
  // 1,50 € for each regular Quina left, ten before Quina 1, so 1,50 € less after each one. The special one is 5 €.
  {
    key: 'cartro-normal',
    name: 'Cartró normal',
    category: 'cartrons',
    priceCents: 1500,
    illustration: 'product-cartro-normal.svg',
    lineName: { one: 'Cartró normal', other: 'Cartrons normals' },
  },
  {
    key: 'cartro-especial',
    name: 'Cartró especial',
    category: 'cartrons',
    priceCents: 500,
    illustration: 'product-cartro-especial.svg',
    lineName: { one: 'Cartró especial', other: 'Cartrons especials' },
  },
];

export const CARD_PRODUCTS = ['cartro-normal', 'cartro-especial'] as const;

/** The mockups' items that aren't on the real menu: archived in the catalog, and taken off every menu. */
export const RETIRED_PRODUCTS: readonly string[] = [
  'Free Damm',
  'Tall de pizza',
  'Cafè',
  'Aigua amb gas',
  'Cava',
  'Entrepà de fuet',
  'Gelat',
];

/** Every event's stations: drinks and food at the bar, the cards at «Cartrons», which prepares nothing. */
export const STATIONS = [
  { key: 'barra', name: 'Barra', prepares: true },
  { key: 'cartrons', name: 'Cartrons', prepares: false },
] as const;

export type StationKey = (typeof STATIONS)[number]['key'];

/** What takes from a stock item: a product's variant, or an option of one of its groups (by their keys). */
export type SeedStockLink =
  | { readonly product: string; readonly variant: string; readonly quantity?: number }
  | { readonly product: string; readonly group: string; readonly option: string; readonly quantity?: number };

/** A stock item: one count shared by every variant and option linked to it (the same can, sold two ways). */
export interface SeedStockItem {
  readonly key: string;
  readonly name: string;
  /** The count a missing item starts with. A count already there (sold from, or counted) is never reset. */
  readonly count: number;
  readonly links: readonly SeedStockLink[];
}

/**
 * Every event's stock items. Nestea 25 is provisional until the organizers count the cans; Red Bull 48 is from their
 * stock sheet. Each can is sold as a Refresc and as a Combinat's mixer, and both take from the one count.
 */
export const STOCK_ITEMS: readonly SeedStockItem[] = [
  {
    key: 'nestea',
    name: 'Nestea',
    count: 25,
    links: [
      { product: 'refresc', variant: 'nestea' },
      { product: 'combinat', group: 'amb-que', option: 'nestea' },
    ],
  },
  {
    key: 'red-bull',
    name: 'Red Bull',
    count: 48,
    links: [
      { product: 'refresc', variant: 'red-bull' },
      { product: 'combinat', group: 'amb-que', option: 'red-bull' },
    ],
  },
];

export function stationOf(product: SeedProduct): StationKey {
  return CARD_PRODUCTS.some((key) => key === product.key) ? 'cartrons' : 'barra';
}

export interface SeedEvent {
  readonly key: 'quina' | 'assaig';
  readonly slug: string;
  readonly name: string;
  readonly startsAt: string;
  readonly open: boolean;
}

export const EVENTS: readonly SeedEvent[] = [
  {
    key: 'quina',
    slug: 'quina-prova',
    name: 'Quina Musical (prova)',
    startsAt: '2026-12-27T19:00:00.000Z',
    open: true,
  },
  { key: 'assaig', slug: 'assaig', name: 'Assaig', startsAt: '2026-12-22T19:00:00.000Z', open: true },
];

/** The fake seller, never real data (the repo is public). An admin fills in the real one on production. */
export const FAKE_ORGANIZATION = {
  name: 'Barrakudes (prova)',
  taxId: 'G00000000',
  address: 'Begur (prova)',
  email: 'prova@example.org',
} as const;

export const QUINA_CLIENT = {
  name: 'quina',
  allowedOrigins: ['https://quina.barrakudesbegur.org', 'http://localhost:5173'],
} as const;

/**
 * Origins quina's client had once and must lose: the seed takes them off an existing client. `quina-dev` doesn't
 * resolve (5 Dec), and its `returnUrl`s (ADR 0015) would be accepted there.
 */
export const RETIRED_QUINA_ORIGINS: readonly string[] = ['https://quina-dev.barrakudesbegur.org'];

/** quina's webhook endpoint: its cloud hears about its players' orders and the card entries it prices. */
export const QUINA_WEBHOOK = {
  url: 'https://quina.barrakudesbegur.org/hooks/comandes',
  eventTypes: [
    'order.placed',
    'order.ready',
    'order.taken',
    'order.handed_over',
    'order.cancelled',
    'order.payment_updated',
    'menu.entry_updated',
  ],
} as const satisfies { readonly url: string; readonly eventTypes: readonly WebhookEventType[] };

/** Table labels: 1–12, and a cactus. Ids are made once and shared by both events, as a copied map keeps them. */
export const TABLE_LABELS: readonly string[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '🌵'];
