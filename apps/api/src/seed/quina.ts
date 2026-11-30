import type { WebhookEventType } from '@comandes/domain';

/**
 * The test data the seed loads (local and staging): the Quina Musical's menu, as the mockups show it
 * (design/mockups/Main.dc.html for the menu, ManagerMenu.dc.html for availability and the catalog extras), the
 * stations, a few tables, and quina's API client. Prices are in cents. Nothing here is real personal data.
 */

export interface SeedCategory {
  readonly key: string;
  readonly name: string;
  readonly tone: 'drink' | 'beer' | 'mix' | 'food' | 'card';
  readonly icon?: string;
}

export interface SeedProduct {
  readonly key: string;
  readonly name: string;
  readonly category: string;
  readonly priceCents: number;
  readonly alcohol?: boolean;
  readonly illustration?: string;
  /** Several priced forms; a product with one form gets one variant named like the product. */
  readonly variants?: readonly { readonly name: string; readonly illustration?: string }[];
  readonly group?: {
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly { readonly name: string; readonly deltaCents: number; readonly illustration?: string }[];
  };
  readonly combinations?: readonly {
    readonly variant: string;
    readonly option: string;
    readonly illustration: string;
  }[];
  /** On the events' menus (the catalog extras aren't). */
  readonly onMenu: boolean;
  readonly availability?:
    | { readonly kind: 'available' }
    | { readonly kind: 'soldOut' }
    | { readonly kind: 'limited'; readonly remaining: number };
}

export const CATEGORIES: readonly SeedCategory[] = [
  { key: 'refrescs', name: 'Refrescs', tone: 'drink', icon: 'icon-refresc.svg' },
  { key: 'cerveses', name: 'Cerveses', tone: 'beer', icon: 'icon-cervesa.svg' },
  { key: 'combinats', name: 'Combinats', tone: 'mix', icon: 'icon-combinat.svg' },
  { key: 'xarrups', name: 'Xarrups', tone: 'mix', icon: 'icon-xarrup.svg' },
  { key: 'menjar', name: 'Menjar', tone: 'food' },
  { key: 'cartrons', name: 'Cartrons', tone: 'card' },
];

export const PRODUCTS: readonly SeedProduct[] = [
  {
    key: 'aigua',
    name: 'Aigua',
    category: 'refrescs',
    priceCents: 150,
    illustration: 'product-aigua.svg',
    onMenu: true,
  },
  {
    key: 'refresc',
    name: 'Refresc',
    category: 'refrescs',
    priceCents: 200,
    illustration: 'product-refresc.svg',
    variants: [
      { name: 'Coca-Cola', illustration: 'variant-refresc-coca-cola.svg' },
      { name: 'Coca-Cola Zero', illustration: 'variant-refresc-coca-cola-zero.svg' },
      { name: 'Fanta taronja', illustration: 'variant-refresc-fanta-taronja.svg' },
      { name: 'Fanta llimona', illustration: 'variant-refresc-fanta-llimona.svg' },
      { name: 'Nestea', illustration: 'variant-refresc-nestea.svg' },
      { name: 'Aquarius', illustration: 'variant-refresc-aquarius.svg' },
    ],
    onMenu: true,
  },
  {
    key: 'cervesa',
    name: 'Cervesa',
    category: 'cerveses',
    priceCents: 250,
    alcohol: true,
    illustration: 'product-cervesa.svg',
    onMenu: true,
  },
  {
    key: 'clara',
    name: 'Clara',
    category: 'cerveses',
    priceCents: 200,
    alcohol: true,
    illustration: 'product-clara.svg',
    onMenu: true,
  },
  {
    key: 'free-damm',
    name: 'Free Damm',
    category: 'cerveses',
    priceCents: 250,
    illustration: 'product-free-damm.svg',
    onMenu: true,
  },
  {
    key: 'vi-blanc',
    name: 'Vi blanc',
    category: 'cerveses',
    priceCents: 300,
    alcohol: true,
    illustration: 'product-vi-blanc.svg',
    onMenu: true,
  },
  {
    key: 'combinat',
    name: 'Combinat',
    category: 'combinats',
    priceCents: 500,
    alcohol: true,
    illustration: 'product-combinat.svg',
    variants: [{ name: 'Gin' }, { name: 'Rom' }, { name: 'Vodka' }, { name: 'Whisky' }],
    group: {
      name: 'Amb què?',
      min: 1,
      max: 1,
      options: [
        { name: 'Coca-Cola', deltaCents: 0, illustration: 'option-combinat-coca-cola.svg' },
        { name: 'Tònica', deltaCents: 0, illustration: 'option-combinat-tonica.svg' },
        { name: 'Llimona', deltaCents: 0, illustration: 'option-combinat-llimona.svg' },
        { name: 'Red Bull', deltaCents: 100, illustration: 'option-combinat-red-bull.svg' },
      ],
    },
    combinations: [{ variant: 'Gin', option: 'Tònica', illustration: 'combination-combinat-gin-tonica.svg' }],
    onMenu: true,
  },
  {
    key: 'xarrup',
    name: 'Xarrup',
    category: 'xarrups',
    priceCents: 200,
    alcohol: true,
    illustration: 'product-xarrup.svg',
    onMenu: true,
  },
  {
    key: 'patates-xips',
    name: 'Patates xips',
    category: 'menjar',
    priceCents: 150,
    illustration: 'product-patates-xips.svg',
    onMenu: true,
  },
  {
    key: 'fruits-secs',
    name: 'Fruits secs',
    category: 'menjar',
    priceCents: 100,
    illustration: 'product-fruits-secs.svg',
    onMenu: true,
  },
  {
    key: 'crispetes',
    name: 'Crispetes',
    category: 'menjar',
    priceCents: 100,
    illustration: 'product-crispetes.svg',
    onMenu: true,
    availability: { kind: 'soldOut' },
  },
  {
    key: 'tall-de-pizza',
    name: 'Tall de pizza',
    category: 'menjar',
    priceCents: 300,
    illustration: 'product-tall-de-pizza.svg',
    variants: [
      { name: 'Pernil i formatge', illustration: 'variant-pizza-pernil-i-formatge.svg' },
      { name: 'Formatges', illustration: 'variant-pizza-formatges.svg' },
    ],
    onMenu: true,
    availability: { kind: 'limited', remaining: 8 },
  },
  // quina's card entries: one variant each, customer-visible; quina's cloud sets their price and availability.
  {
    key: 'cartro-normal',
    name: 'Cartró normal',
    category: 'cartrons',
    priceCents: 1200,
    illustration: 'product-cartro-normal.svg',
    onMenu: true,
  },
  {
    key: 'cartro-especial',
    name: 'Cartró especial',
    category: 'cartrons',
    priceCents: 500,
    illustration: 'product-cartro-especial.svg',
    onMenu: true,
  },
  // In the catalog, not on the menu («Afegir del catàleg»).
  { key: 'cafe', name: 'Cafè', category: 'refrescs', priceCents: 120, onMenu: false },
  { key: 'aigua-amb-gas', name: 'Aigua amb gas', category: 'refrescs', priceCents: 180, onMenu: false },
  { key: 'cava', name: 'Cava', category: 'cerveses', priceCents: 300, alcohol: true, onMenu: false },
  { key: 'entrepa-de-fuet', name: 'Entrepà de fuet', category: 'menjar', priceCents: 350, onMenu: false },
  { key: 'gelat', name: 'Gelat', category: 'menjar', priceCents: 200, onMenu: false },
];

export const CARD_PRODUCTS = ['cartro-normal', 'cartro-especial'] as const;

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
