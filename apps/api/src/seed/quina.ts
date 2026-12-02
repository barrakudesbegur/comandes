import type { WebhookEventType } from '@comandes/domain';

/**
 * The Quina Musical's menu, as the organizers set it on 30 Nov 2026, and the test data around it. The seed loads it
 * (local and staging), and so does scripts/production-data.ts through the admin API (production). Both find what
 * exists by name (and `formerNames`), update it to match, and add what's missing, so a rerun after a change here
 * updates products, variants, options, prices, combinations and illustrations in the catalog and on the menus.
 * Prices are in cents, VAT included, at the catalog's default rate (10%). Nothing here is real personal data.
 */

export interface SeedCategory {
  readonly key: string;
  readonly name: string;
  readonly tone: 'drink' | 'beer' | 'mix' | 'food' | 'card';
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

export interface SeedVariant extends Named {
  readonly illustration?: string;
}

export interface SeedOption extends Named {
  readonly deltaCents: number;
  readonly illustration?: string;
}

export interface SeedOptionGroup extends Named {
  readonly min: number;
  readonly max?: number;
  readonly options: readonly SeedOption[];
}

/** A combination: its options by key, its illustration, and its name on screen (the suggestion's label). */
export interface SeedCombination {
  readonly name?: string;
  readonly variant?: string;
  readonly options: readonly string[];
  readonly illustration: string;
}

export interface SeedProduct extends Named {
  readonly description?: string;
  readonly category: string;
  readonly priceCents: number;
  readonly alcohol?: boolean;
  readonly illustration?: string;
  /** Several priced forms, all at `priceCents`; a product with one form gets one variant named like the product. */
  readonly variants?: readonly SeedVariant[];
  readonly groups?: readonly SeedOptionGroup[];
  /** In this order: the menu's default suggestions follow it. */
  readonly combinations?: readonly SeedCombination[];
}

export const CATEGORIES: readonly SeedCategory[] = [
  { key: 'refrescs', name: 'Refrescs', tone: 'drink', icon: 'icon-refresc.svg' },
  { key: 'cerveses', name: 'Cerveses', tone: 'beer', icon: 'icon-cervesa.svg' },
  { key: 'combinats', name: 'Combinats', tone: 'mix', icon: 'icon-combinat.svg' },
  { key: 'xarrups', name: 'Xarrups', tone: 'mix', icon: 'icon-xarrup.svg' },
  { key: 'menjar', name: 'Menjar', tone: 'food' },
  { key: 'cartrons', name: 'Cartrons', tone: 'card' },
];

export interface Spirit {
  readonly key: string;
  readonly name: string;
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
  { key: 'ginebra', name: 'Ginebra', bottle: 'option-combinat-ginebra.svg', shot: 'option-xarrup-ginebra.svg' },
  { key: 'rom', name: 'Rom', bottle: 'option-combinat-rom.svg', shot: 'option-xarrup-rom.svg' },
  { key: 'vodka', name: 'Vodka', bottle: 'option-combinat-vodka.svg', shot: 'option-xarrup-vodka.svg' },
  { key: 'jager', name: 'Jäger', bottle: 'option-combinat-jager.svg', shot: 'option-xarrup-jager.svg' },
  { key: 'whisky', name: 'Whisky', bottle: 'option-combinat-whisky.svg', shot: 'option-xarrup-whisky.svg' },
];

function spirits(drawing: 'bottle' | 'shot'): SeedOption[] {
  return SPIRITS.map((spirit) => {
    const illustration = spirit[drawing];
    return {
      key: spirit.key,
      name: spirit.name,
      deltaCents: 0,
      ...(illustration === undefined ? {} : { illustration }),
    };
  });
}

export const PRODUCTS: readonly SeedProduct[] = [
  // Begudes.
  { key: 'aigua', name: 'Aigua', category: 'refrescs', priceCents: 150, illustration: 'product-aigua.svg' },
  {
    key: 'refresc',
    name: 'Refresc',
    category: 'refrescs',
    priceCents: 200,
    illustration: 'product-refresc.svg',
    variants: [
      { key: 'fanta-llimona', name: 'Fanta Llimona', illustration: 'variant-refresc-fanta-llimona.svg' },
      { key: 'fanta-taronja', name: 'Fanta Taronja', illustration: 'variant-refresc-fanta-taronja.svg' },
      { key: 'coca-cola', name: 'Coca-Cola', illustration: 'variant-refresc-coca-cola.svg' },
      { key: 'coca-cola-zero', name: 'Coca-Cola Zero', illustration: 'variant-refresc-coca-cola-zero.svg' },
      { key: 'nestea', name: 'Nestea', illustration: 'variant-refresc-nestea.svg' },
      { key: 'aquarius', name: 'Aquarius', illustration: 'variant-refresc-aquarius.svg' },
      // The organizers list it with the soft drinks, at their price.
      { key: 'red-bull', name: 'Red Bull', illustration: 'variant-refresc-red-bull.svg' },
    ],
  },
  {
    key: 'clara',
    name: 'Clara',
    description: 'Cervesa amb llimona',
    category: 'cerveses',
    priceCents: 250,
    alcohol: true,
    illustration: 'product-clara.svg',
  },
  {
    key: 'birra',
    name: 'Birra',
    formerNames: ['Cervesa'],
    category: 'cerveses',
    priceCents: 250,
    alcohol: true,
    illustration: 'product-cervesa.svg',
    variants: [
      { key: 'estrella', name: 'Estrella', illustration: 'variant-birra-estrella.svg' },
      { key: 'daura', name: 'Daura', illustration: 'variant-birra-daura.svg' },
    ],
  },
  {
    key: 'combinat',
    name: 'Combinat',
    category: 'combinats',
    priceCents: 500,
    alcohol: true,
    illustration: 'product-combinat.svg',
    // «Alcohol» first, as it's asked. Its bottles then show over the mixer's can; a named combination over both.
    groups: [
      { key: 'alcohol', name: 'Alcohol', min: 1, max: 1, options: spirits('bottle') },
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
      { name: 'Gintònic', options: ['ginebra', 'tonica'], illustration: 'combination-combinat-gin-tonica.svg' },
      { name: 'Roncola', options: ['rom', 'coca-cola'], illustration: 'combination-combinat-rom-coca-cola.svg' },
      {
        name: 'Vodka llimona',
        options: ['vodka', 'fanta-llimona'],
        illustration: 'combination-combinat-vodka-fanta-llimona.svg',
      },
      {
        name: 'Whisky-cola',
        options: ['whisky', 'coca-cola'],
        illustration: 'combination-combinat-whisky-coca-cola.svg',
      },
      {
        name: 'Vodka Red Bull',
        options: ['vodka', 'red-bull'],
        illustration: 'combination-combinat-vodka-red-bull.svg',
      },
      {
        name: 'Jäger Red Bull',
        options: ['jager', 'red-bull'],
        illustration: 'combination-combinat-jager-red-bull.svg',
      },
    ],
  },
  {
    key: 'xarrup',
    name: 'Xarrup',
    category: 'xarrups',
    priceCents: 200,
    alcohol: true,
    illustration: 'product-xarrup.svg',
    groups: [{ key: 'que', name: 'Què?', min: 1, max: 1, options: spirits('shot') }],
  },
  {
    key: 'vi-blanc',
    name: 'Vi blanc',
    category: 'cerveses',
    priceCents: 300,
    alcohol: true,
    illustration: 'product-vi-blanc.svg',
  },
  // Menjar.
  {
    key: 'patates-xips',
    name: 'Patates xips',
    category: 'menjar',
    priceCents: 150,
    illustration: 'product-patates-xips.svg',
    variants: [
      { key: 'ruedas', name: 'Ruedas', illustration: 'variant-patates-xips-ruedas.svg' },
      { key: 'caseras', name: 'Caseras', illustration: 'product-patates-xips.svg' },
    ],
  },
  {
    key: 'fruits-secs',
    name: 'Barreja de fruits secs',
    formerNames: ['Fruits secs'],
    category: 'menjar',
    priceCents: 100,
    illustration: 'product-fruits-secs.svg',
  },
  { key: 'crispetes', name: 'Crispetes', category: 'menjar', priceCents: 100, illustration: 'product-crispetes.svg' },
  {
    key: 'palitos-fuet-formatge',
    name: 'Palitos, fuet i formatge',
    description: 'Un plat per picar',
    category: 'menjar',
    priceCents: 400,
    illustration: 'product-palitos-fuet-formatge.svg',
  },
  {
    key: 'bikini',
    name: 'Bikini',
    category: 'menjar',
    priceCents: 350,
    illustration: 'product-bikini.svg',
    variants: [
      { key: 'pernil', name: 'Pernil', illustration: 'variant-bikini-pernil.svg' },
      { key: 'formatge', name: 'Formatge', illustration: 'variant-bikini-formatge.svg' },
      { key: 'nutella', name: 'Nutella', illustration: 'variant-bikini-nutella.svg' },
      { key: 'pernil-i-formatge', name: 'Pernil i formatge', illustration: 'product-bikini.svg' },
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
  },
  {
    key: 'cartro-especial',
    name: 'Cartró especial',
    category: 'cartrons',
    priceCents: 500,
    illustration: 'product-cartro-especial.svg',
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
  allowedOrigins: [
    'https://quina.barrakudesbegur.org',
    'https://quina-dev.barrakudesbegur.org',
    'http://localhost:5173',
  ],
} as const;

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
