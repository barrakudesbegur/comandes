/**
 * An in-memory fake of the W9 operations, typed by the contract, for dev builds while the API's features are being
 * built (see ./backend.ts). It holds the Quina's data from the mockups (ManagerMenu, Metrics, CloseEvent, MapBuilder):
 * names and figures are made up. Nothing here runs in a release build, and nothing runs until the first call.
 */
import { getRandomBytes } from 'expo-crypto';

import { EventPatch, Problem, problemType, StockItemLinkInput, VenueMapInput } from '@comandes/contract';
import {
  adjustedCount,
  cents,
  createIdFactory,
  DEFAULT_TABLE_LINK_TEMPLATE,
  isId,
  isTableId,
  sameCollaboratorName,
  newTableId,
  newToken,
  normalizeTableId,
  resolveLineName,
  stockLinkTargetIssue,
  vatRate,
  withStockAvailability,
  withStockItemLinks,
  type ApiClientId,
  type AreaId,
  type CashBoxId,
  type CategoryId,
  type EventId,
  type LineName,
  type MemberId,
  type OptionId,
  type PaymentProvider,
  type ProblemCode,
  type ProductId,
  type StationId,
  type StockItemId,
  type StockLinkTarget,
  type TableId,
  type VariantId,
  type WebhookEndpointId,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_PAY_FIRST,
  UNPAID_ORDER_CEILING,
} from '@comandes/domain';

import {
  ApiError,
  type Category,
  type Collaborator,
  type Event,
  type MenuEntry,
  type Order,
  type StockItem,
} from '@/api';

import type { Backend } from './backend.ts';
import type {
  ApiClient,
  AuditEntry,
  CashBox,
  Customer,
  Device,
  Invitation,
  Member,
  Metrics,
  Organization,
  PriceChange,
  Product,
  ProductInput,
  PurchasePrice,
  Report,
  Station,
  UnmatchedPayment,
  VenueMap,
  WebhookDelivery,
  WebhookEndpoint,
} from './types.ts';

// Helpers ---------------------------------------------------------------------------------------------------------

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });
const random = (length: number): Uint8Array => getRandomBytes(length);

const ILLUSTRATIONS = 'https://comandes.barrakudesbegur.org/v1/illustrations/';
const art = (key: string) => ({ url: `${ILLUSTRATIONS}${key}.svg`, mediaType: 'image/svg+xml' as const });
const now = (): string => new Date().toISOString();
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

/** A line's name as placing snapshots it (ADR 0011). */
function named(pick: { readonly lineName: LineName; readonly otherPicks: readonly string[] }): {
  lineName: LineName;
  otherPicks: string[];
} {
  return { lineName: pick.lineName, otherPicks: [...pick.otherPicks] };
}

function wait(ms = 220): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fail(code: ProblemCode, status: number, title: string, extra: Record<string, unknown> = {}): never {
  const problem = Problem.parse({ type: problemType(code), title, status, code, ...extra });
  throw new ApiError('problem', title, { status, problem });
}

const notFound = (): never => fail('notFound', 404, 'Not found');

function find<T extends { readonly id: string }>(list: readonly T[], id: string): T {
  return list.find((item) => item.id === id) ?? notFound();
}

function replace<T extends { readonly id: string }>(list: T[], next: T): T {
  const index = list.findIndex((item) => item.id === next.id);
  if (index < 0) list.push(next);
  else list[index] = next;
  return next;
}

/** A page of a list, as cursor-paginated operations return it. */
function paged<T>(
  items: readonly T[],
  query: { readonly cursor?: string | undefined; readonly limit?: number | undefined } = {},
) {
  const start = query.cursor === undefined ? 0 : Number(query.cursor);
  const limit = query.limit ?? 50;
  const slice = items.slice(start, start + limit);
  const next = start + limit < items.length ? String(start + limit) : undefined;
  return next === undefined ? { items: slice } : { items: slice, nextCursor: next };
}

function memberId(key: string): MemberId {
  const id = state().memberIds.get(key);
  if (id === undefined) throw new Error(`No fake member ${key}`);
  return id;
}

// The data ----------------------------------------------------------------------------------------------------------

interface Room {
  event: Event;
  stations: Station[];
  /** Stored: options' `soldOut` is the manual mark; `view` adds what the stock items show. */
  entries: MenuEntry[];
  stockItems: StockItem[];
  collaborators: Collaborator[];
  priceHistory: PriceChange[];
  map: VenueMap;
  assignments: { memberId: MemberId; tableIds: TableId[] }[];
  customers: Customer[];
  boxes: CashBox[];
  unmatched: UnmatchedPayment[];
  orders: Order[];
  devices: Device[];
}

interface FakeState {
  memberIds: Map<string, MemberId>;
  members: Member[];
  invitations: Invitation[];
  categories: Category[];
  products: Product[];
  purchasePrices: Map<ProductId, PurchasePrice[]>;
  clients: ApiClient[];
  endpoints: WebhookEndpoint[];
  deliveries: WebhookDelivery[];
  audit: AuditEntry[];
  organization: Organization | undefined;
  events: Event[];
  rooms: Map<EventId, Room>;
  quinaClientId: ApiClientId;
}

let current: FakeState | undefined;

function state(): FakeState {
  current ??= seed();
  return current;
}

const PEOPLE = [
  ['julia', 'Júlia Serra', 'Júlia', true],
  ['arnau', 'Arnau Vila', 'Arnau', false],
  ['laia', 'Laia Puig', 'Laia', false],
  ['marc', 'Marc Roca', 'Marc', false],
  ['pau', 'Pau Ferrer', 'Pau', false],
  ['ona', 'Ona Mas', 'Ona', false],
  ['nuria', 'Núria Soler', 'Núria', false],
] as const;

interface SeedProduct {
  readonly key: string;
  readonly name: string;
  readonly category: string;
  readonly price: number;
  readonly alcohol?: boolean;
  /** Customers never see it (ADR 0019): members only. */
  readonly membersOnly?: boolean;
  readonly variants?: readonly (readonly [string, string | undefined])[];
  readonly group?: {
    readonly name: string;
    /** Name, price change, drawing, and whether it's members only (ADR 0019). */
    readonly options: readonly (readonly [string, number, string | undefined, 'membersOnly'?])[];
  };
  readonly combo?: { readonly variant: string; readonly option: string; readonly art: string };
  readonly menu: boolean;
  readonly purchase?: number;
}

const CATALOG: readonly SeedProduct[] = [
  { key: 'aigua', name: 'Aigua', category: 'refrescs', price: 150, menu: true, purchase: 35 },
  {
    key: 'refresc',
    name: 'Refresc',
    category: 'refrescs',
    price: 200,
    menu: true,
    purchase: 60,
    variants: [
      ['Coca-Cola', 'variant-refresc-coca-cola'],
      ['Coca-Cola Zero', 'variant-refresc-coca-cola-zero'],
      ['Fanta taronja', 'variant-refresc-fanta-taronja'],
      ['Fanta llimona', 'variant-refresc-fanta-llimona'],
      ['Nestea', 'variant-refresc-nestea'],
      ['Aquarius', 'variant-refresc-aquarius'],
    ],
  },
  { key: 'cervesa', name: 'Cervesa', category: 'cerveses', price: 250, alcohol: true, menu: true, purchase: 70 },
  { key: 'clara', name: 'Clara', category: 'cerveses', price: 200, alcohol: true, menu: true },
  { key: 'free-damm', name: 'Free Damm', category: 'cerveses', price: 250, menu: true },
  { key: 'vi-blanc', name: 'Vi blanc', category: 'cerveses', price: 300, alcohol: true, menu: true },
  { key: 'ratafia', name: 'Ratafia', category: 'cerveses', price: 300, alcohol: true, menu: true },
  // Members only (ADR 0019): the bar and the members at the tables sell it; customers never see it.
  { key: 'vermut', name: 'Vermut', category: 'cerveses', price: 300, alcohol: true, membersOnly: true, menu: true },
  {
    key: 'combinat',
    name: 'Combinat',
    category: 'combinats',
    price: 500,
    alcohol: true,
    menu: true,
    purchase: 140,
    variants: [
      ['Gin', undefined],
      ['Rom', undefined],
      ['Vodka', undefined],
      ['Whisky', undefined],
      ['Ratafia', 'option-combinat-ratafia'],
    ],
    group: {
      name: 'Amb què?',
      options: [
        ['Coca-Cola', 0, 'option-combinat-coca-cola'],
        ['Tònica', 0, 'option-combinat-tonica'],
        ['Llimona', 0, 'option-combinat-llimona'],
        ['Red Bull', 100, 'option-combinat-red-bull', 'membersOnly'],
      ],
    },
    combo: { variant: 'Gin', option: 'Tònica', art: 'combination-combinat-gin-tonica' },
  },
  {
    key: 'xarrup',
    name: 'Xarrup',
    category: 'xarrups',
    price: 200,
    alcohol: true,
    menu: true,
    group: {
      name: 'Què?',
      options: [
        ['Ginebra', 0, 'option-xarrup-ginebra'],
        ['Rom', 0, 'option-xarrup-rom'],
        ['Vodka', 0, 'option-xarrup-vodka'],
        ['Jäger', 0, 'option-xarrup-jager'],
        ['Whisky', 0, 'option-xarrup-whisky'],
        ['Ratafia', 0, 'option-xarrup-ratafia'],
      ],
    },
  },
  { key: 'patates-xips', name: 'Patates xips', category: 'menjar', price: 150, menu: true },
  { key: 'fruits-secs', name: 'Fruits secs', category: 'menjar', price: 100, menu: true },
  { key: 'crispetes', name: 'Crispetes', category: 'menjar', price: 100, menu: true },
  {
    key: 'tall-de-pizza',
    name: 'Tall de pizza',
    category: 'menjar',
    price: 300,
    menu: true,
    variants: [
      ['Pernil i formatge', 'variant-pizza-pernil-i-formatge'],
      ['Formatges', 'variant-pizza-formatges'],
    ],
  },
  { key: 'cartro-normal', name: 'Cartró normal', category: 'cartrons', price: 1500, menu: true },
  { key: 'cartro-especial', name: 'Cartró especial', category: 'cartrons', price: 500, menu: true },
  { key: 'cafe', name: 'Cafè', category: 'refrescs', price: 120, menu: false },
  { key: 'aigua-amb-gas', name: 'Aigua amb gas', category: 'refrescs', price: 180, menu: false },
  { key: 'cava', name: 'Cava', category: 'cerveses', price: 300, alcohol: true, menu: false },
  { key: 'entrepa', name: 'Entrepà de fuet', category: 'menjar', price: 350, menu: false },
  { key: 'gelat', name: 'Gelat', category: 'menjar', price: 200, menu: false },
];

const STARTER_ART = new Set([
  'aigua',
  'refresc',
  'cervesa',
  'clara',
  'free-damm',
  'vi-blanc',
  'ratafia',
  'vermut',
  'combinat',
  'xarrup',
  'patates-xips',
  'fruits-secs',
  'crispetes',
  'tall-de-pizza',
  'cartro-normal',
  'cartro-especial',
]);

function seed(): FakeState {
  const memberIds = new Map<string, MemberId>();
  const members: Member[] = PEOPLE.map(([key, name, shortName, admin], index) => {
    const id = newId('member');
    memberIds.set(key, id);
    return {
      id,
      email: `${key}@example.org`,
      name,
      shortName,
      kind: key === 'nuria' ? 'external' : 'barrakudes',
      admin,
      status: 'active',
      hasPin: index < 4,
      pinLocked: false,
      createdAt: ago(60 * 24 * (40 - index)),
      lastSeenAt: ago(index * 7),
    };
  });

  const categoryIds = new Map<string, CategoryId>();
  const categories: Category[] = [
    ['refrescs', 'Refrescs', 'drink', 'icon-refresc'],
    ['cerveses', 'Cerveses', 'beer', 'icon-cervesa'],
    ['combinats', 'Combinats', 'mix', 'icon-combinat'],
    ['xarrups', 'Xarrups', 'mix', 'icon-xarrup'],
    ['menjar', 'Menjar', 'food', undefined],
    ['cartrons', 'Cartrons', 'card', undefined],
  ].map(([key = '', name = '', tone, icon], index) => {
    const id = newId('category');
    categoryIds.set(key, id);
    const toneValue = tone === 'drink' || tone === 'beer' || tone === 'mix' || tone === 'food' ? tone : 'card';
    return {
      id,
      name,
      sortOrder: index,
      tone: toneValue,
      ...(icon === undefined ? {} : { icon: { url: `${ILLUSTRATIONS}${icon}.svg`, mediaType: 'image/svg+xml' } }),
    };
  });

  const purchasePrices = new Map<ProductId, PurchasePrice[]>();
  const products: Product[] = CATALOG.map((item) => {
    const id = newId('product');
    const variants = (item.variants ?? [[item.name, undefined]]).map(([name, key]) => ({
      id: newId('variant'),
      name,
      defaultPriceCents: cents(item.price),
      ...(key === undefined ? {} : { illustration: art(key) }),
    }));
    const optionGroups =
      item.group === undefined
        ? []
        : [
            {
              id: newId('optionGroup'),
              name: item.group.name,
              min: 1,
              max: 1,
              options: item.group.options.map(([name, delta, key, only]) => ({
                id: newId('option'),
                name,
                defaultPriceDeltaCents: cents(delta),
                ...(key === undefined ? {} : { illustration: art(key) }),
                ...(only === undefined ? {} : { customerVisible: false }),
              })),
            },
          ];
    const combo = item.combo;
    const combinations =
      combo === undefined
        ? []
        : [
            {
              id: newId('combination'),
              ...optionalVariant(variants.find((variant) => variant.name === combo.variant)?.id),
              optionIds: optionGroups
                .flatMap((group) => group.options)
                .filter((option) => option.name === combo.option)
                .map((option) => option.id),
              illustration: art(combo.art),
            },
          ];
    if (item.purchase !== undefined) {
      purchasePrices.set(id, [
        { id: newId('purchasePrice'), amountCents: cents(item.purchase), from: ago(60 * 24 * 30), setBy: memberId0() },
        {
          id: newId('purchasePrice'),
          amountCents: cents(item.purchase - 5),
          from: ago(60 * 24 * 400),
          setBy: memberId0(),
        },
      ]);
    }
    return {
      id,
      name: item.name,
      categoryId: categoryIds.get(item.category) ?? notFound(),
      alcohol: item.alcohol === true,
      defaultVatRate: vatRate(10),
      customerVisible: item.membersOnly !== true,
      allowNotes: item.key === 'combinat',
      archived: false,
      variants,
      optionGroups,
      combinations,
      ...(STARTER_ART.has(item.key) ? { illustration: art(`product-${item.key}`) } : {}),
      ...(item.purchase === undefined ? {} : { purchasePriceCents: cents(item.purchase) }),
      createdAt: ago(60 * 24 * 60),
      updatedAt: ago(60 * 24 * 5),
    };
  });

  function memberId0(): MemberId {
    return memberIds.get('julia') ?? notFound();
  }

  const quinaClientId = newId('apiClient');
  const clients: ApiClient[] = [
    {
      id: quinaClientId,
      name: 'Quina Musical',
      publishableKey: newToken('publishableKey', random),
      secretKeyHint: 'k3q9',
      allowedOrigins: ['https://quina.barrakudesbegur.org', 'http://localhost:5174'],
      scopes: [
        {
          kind: 'menuEntries',
          productIds: products.filter((product) => product.name.startsWith('Cartró')).map((product) => product.id),
          fields: ['prices', 'availability'],
        },
        { kind: 'orders' },
      ],
      createdAt: ago(60 * 24 * 20),
    },
    {
      id: newId('apiClient'),
      name: 'App dels clients',
      publishableKey: newToken('publishableKey', random),
      allowedOrigins: ['https://comandes.barrakudesbegur.org'],
      scopes: [],
      createdAt: ago(60 * 24 * 30),
    },
  ];
  const endpointId = newId('webhookEndpoint');
  const endpoints: WebhookEndpoint[] = [
    {
      id: endpointId,
      clientId: quinaClientId,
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
      enabled: true,
      createdAt: ago(60 * 24 * 20),
    },
  ];

  const julia = memberIds.get('julia') ?? notFound();
  const arnau = memberIds.get('arnau') ?? notFound();
  const quina: Event = {
    ...baseEvent(newId('event'), 'quina-2026', 'Quina Musical 2026', 'open', [julia, arnau]),
    ...onlinePaymentsOn('redsys'),
  };
  const assaig: Event = baseEvent(newId('event'), 'assaig-2026', 'Assaig', 'draft', [julia]);
  const last: Event = baseEvent(newId('event'), 'quina-2025', 'Quina Musical 2025', 'closed', [julia]);
  const events = [quina, assaig, last];

  const deliveries: WebhookDelivery[] = Array.from({ length: 6 }, (_, index) => ({
    id: newId('webhookDelivery'),
    messageId: newId('webhookMessage'),
    endpointId,
    type: index % 3 === 0 ? 'order.ready' : index % 3 === 1 ? 'order.placed' : 'menu.entry_updated',
    eventId: quina.id,
    seq: 400 - index,
    attempt: index === 2 ? 3 : 1,
    status: index === 2 ? 'failed' : 'succeeded',
    responseStatus: index === 2 ? 502 : 204,
    at: ago(index * 4),
  }));

  const state: FakeState = {
    memberIds,
    members,
    invitations: [
      {
        id: newId('invitation'),
        email: 'nuria@example.org',
        invitedBy: julia,
        access: { kind: 'events', eventIds: [quina.id] },
        status: 'accepted',
        createdAt: ago(60 * 24 * 6),
        acceptedAt: ago(60 * 24 * 5),
        memberId: memberIds.get('nuria') ?? notFound(),
      },
      {
        id: newId('invitation'),
        email: 'cosina@example.org',
        invitedBy: arnau,
        access: { kind: 'events', eventIds: [quina.id] },
        status: 'pending',
        createdAt: ago(60 * 3),
      },
    ],
    categories,
    products,
    purchasePrices,
    clients,
    endpoints,
    deliveries,
    audit: [],
    organization: undefined,
    events,
    rooms: new Map(),
    quinaClientId,
  };
  state.audit = seedAudit(state, quina.id);
  return state;
}

function optionalVariant(id: VariantId | undefined): { variantId?: VariantId } {
  return id === undefined ? {} : { variantId: id };
}

/**
 * Who customers pay with on their phone (ADR 0015, 0017), with all three providers set up, as on staging with the
 * banks' test terminals: the public `redsys` or `paycomet` is there only while the event is on it.
 */
function onlinePaymentsOn(
  provider: PaymentProvider,
): Pick<Event, 'onlinePayments'> & Partial<Pick<Event, 'paycomet' | 'redsys'>> {
  return {
    onlinePayments: { provider, available: ['redsys', 'stripe', 'paycomet'] },
    ...(provider === 'paycomet' ? { paycomet: { livemode: false } } : {}),
    ...(provider === 'redsys' ? { redsys: { livemode: false } } : {}),
  };
}

function baseEvent(id: EventId, slug: string, name: string, status: Event['status'], managerIds: MemberId[]): Event {
  return {
    id,
    slug,
    name,
    status,
    startsAt: status === 'closed' ? '2025-12-27T20:00:00.000Z' : '2026-12-27T20:00:00.000Z',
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
    venueAddress: 'Plaça de la Vila, Begur',
    tableLinkTemplate: DEFAULT_TABLE_LINK_TEMPLATE,
    customerRateLimits: {
      ordersPerCustomer: { limit: 5, periodSeconds: 60 },
      ordersPerIp: { limit: 300, periodSeconds: 60 },
      customersPerIp: { limit: 120, periodSeconds: 60 },
    },
    managerIds,
    ...onlinePaymentsOn('stripe'),
    ...(status === 'draft' ? {} : { sheetUrl: 'https://docs.google.com/spreadsheets/d/exemple' }),
    ...(status === 'draft' ? {} : { openedAt: ago(180) }),
    ...(status === 'closed' ? { closedAt: '2025-12-28T00:10:00.000Z' } : {}),
    createdAt: ago(60 * 24 * 30),
    updatedAt: ago(30),
  };
}

function seedAudit(data: FakeState, eventId: EventId): AuditEntry[] {
  const rows: [string, string, AuditEntry['actor']['kind'], 'session' | 'selected' | 'pin', string | undefined][] = [
    ['menu.edit', 'julia', 'member', 'session', 'Cervesa: 2,00 € → 2,50 €'],
    ['payment.take', 'laia', 'member', 'selected', undefined],
    ['order.handOver', 'marc', 'member', 'selected', undefined],
    ['refund.create', 'pau', 'member', 'pin', 'Error al cobrar'],
    ['session.signedIn', 'ona', 'member', 'session', undefined],
    ['pin.failed', 'pau', 'member', 'selected', undefined],
    ['menu.edit', 'quina', 'apiClient', 'session', 'Cartró normal: 15,00 € → 13,50 €'],
    ['customer.block', 'arnau', 'member', 'session', 'Comandes de broma'],
    ['event.open', 'julia', 'member', 'session', undefined],
  ];
  return rows.map(([action, who, kind, identification, reason], index) => ({
    id: newId('auditEntry'),
    at: ago(index * 9 + 2),
    action,
    outcome: action === 'pin.failed' ? 'failed' : 'succeeded',
    actor:
      kind === 'apiClient'
        ? { kind: 'apiClient', apiClientId: data.quinaClientId }
        : { kind: 'member', memberId: data.memberIds.get(who) ?? notFound(), identification },
    ...(identification === 'pin' ? { approverId: data.memberIds.get('julia') ?? notFound() } : {}),
    ...(reason === undefined ? {} : { reason }),
    eventId,
    requestId: newId('request'),
  }));
}

// One event's contents ----------------------------------------------------------------------------------------------

function room(id: string): Room {
  const eventId: EventId = isId('event', id) ? id : notFound();
  const data = state();
  const existing = data.rooms.get(eventId);
  if (existing !== undefined) return existing;
  // An event the fake doesn't know (the real one the app is signed in to) becomes a copy of the Quina's.
  const known = data.events.find((event) => event.id === eventId);
  const event = known ?? { ...(data.events[0] ?? notFound()), id: eventId };
  if (known === undefined) data.events.unshift(event);
  const created = seedRoom(event);
  data.rooms.set(eventId, created);
  return created;
}

function seedRoom(event: Event): Room {
  const data = state();
  const barraBox = newId('cashBox');
  const cuinaBox = newId('cashBox');
  const barra: Station = {
    id: newId('station'),
    name: 'Barra',
    sortOrder: 0,
    prepares: true,
    cashBoxId: barraBox,
    createdAt: ago(900),
  };
  const cuina: Station = {
    id: newId('station'),
    name: 'Cuina',
    sortOrder: 1,
    prepares: true,
    cashBoxId: cuinaBox,
    createdAt: ago(900),
  };
  const draft = event.status === 'draft';
  const entries: MenuEntry[] = draft
    ? []
    : data.products
        .filter((product) => CATALOG.find((item) => item.name === product.name)?.menu === true)
        .map((product, index) =>
          entryFromProduct(product, product.categoryId, food(product) ? cuina.id : barra.id, index),
        );
  const setAvailability = (name: string, availability: MenuEntry['availability']): void => {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry !== undefined) entries[entries.indexOf(entry)] = { ...entry, availability };
  };
  setAvailability('Crispetes', { kind: 'soldOut', cause: 'manual' });
  setAvailability('Tall de pizza', { kind: 'limited', remaining: 8 });
  setAvailability('Cartró especial', { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' });
  const cartro = entries.find((entry) => entry.name === 'Cartró normal');
  if (cartro !== undefined) {
    const variant = cartro.variants[0];
    if (variant !== undefined) {
      // Its price falls as the Quinas go by, with a label saying why (ADR 0013).
      entries[entries.indexOf(cartro)] = {
        ...cartro,
        priceLabel: 'Des de la Quina 4',
        variants: [{ ...variant, priceCents: cents(1050) }],
      };
    }
  }
  const stockItems = draft ? [] : seedStockItems(entries);
  const collaborators = draft ? [] : seedCollaborators();
  const priceHistory: PriceChange[] = entries.flatMap((entry) => {
    const variant = entry.variants[0];
    if (variant === undefined) return [];
    const first: PriceChange = {
      id: newId('priceChange'),
      menuEntryId: entry.id,
      target: { kind: 'variant', variantId: variant.id },
      beforeCents: cents(0),
      afterCents: cents(entry.name === 'Cervesa' ? 200 : entry.name === 'Cartró normal' ? 1500 : variant.priceCents),
      by: { kind: 'member', memberId: memberId('arnau') },
      at: ago(60 * 24 * 3),
    };
    if (entry.name === 'Cervesa') {
      return [
        {
          ...first,
          id: newId('priceChange'),
          beforeCents: cents(200),
          afterCents: cents(250),
          by: { kind: 'member', memberId: memberId('julia') },
          at: ago(70),
        },
        first,
      ];
    }
    if (entry.name === 'Cartró normal') {
      return [
        {
          ...first,
          id: newId('priceChange'),
          beforeCents: cents(1500),
          afterCents: cents(1350),
          by: { kind: 'apiClient', apiClientId: data.quinaClientId },
          at: ago(20),
        },
        { ...first, by: { kind: 'apiClient', apiClientId: data.quinaClientId }, at: ago(55) },
      ];
    }
    return [first];
  });

  const boxes: CashBox[] = [
    box(barraBox, 'station', 'Barra', 15_000, 49_700, 500, { stationId: barra.id }),
    box(cuinaBox, 'station', 'Cuina', 5000, 12_350, 0, { stationId: cuina.id }),
    box(newId('cashBox'), 'member', 'Laia', undefined, 8550, 0, { memberId: memberId('laia') }),
    box(newId('cashBox'), 'member', 'Marc', 2000, 2000, 0, { memberId: memberId('marc') }),
  ];

  return {
    event,
    stations: [barra, cuina],
    entries,
    stockItems,
    collaborators,
    priceHistory,
    map: seedMap(),
    assignments: [],
    customers: Array.from({ length: 6 }, (_, index) => ({
      id: newId('customer'),
      blocked: index === 4,
      createdAt: ago(150 - index * 20),
      orderCount: [3, 1, 2, 5, 9, 1][index] ?? 1,
    })),
    boxes,
    unmatched: draft
      ? []
      : [
          {
            id: newId('payment'),
            eventId: event.id,
            amountCents: cents(750),
            stripePaymentIntentId: 'pi_fake_0001',
            note: 'taula 12',
            cardBrand: 'visa',
            last4: '4242',
            takenAt: ago(12),
          },
          {
            id: newId('payment'),
            eventId: event.id,
            amountCents: cents(400),
            stripePaymentIntentId: 'pi_fake_0002',
            cardBrand: 'mastercard',
            last4: '5100',
            takenAt: ago(31),
          },
        ],
    orders: draft ? [] : seedOrders(event.id, entries, barra.id),
    devices: [
      {
        id: newId('device'),
        kind: 'shared',
        platform: 'android',
        name: 'Tauleta barra',
        eventId: event.id,
        stationId: barra.id,
        createdAt: ago(240),
        lastSeenAt: ago(1),
      },
    ],
  };
}

function food(product: Product): boolean {
  return /pizza|xips|fruits|crispetes/iu.test(product.name);
}

function box(
  id: CashBoxId,
  kind: CashBox['kind'],
  label: string,
  float: number | undefined,
  payments: number,
  refunds: number,
  owner: { stationId?: StationId; memberId?: MemberId },
): CashBox {
  return {
    id,
    kind,
    label,
    ...owner,
    ...(float === undefined ? {} : { floatCents: cents(float) }),
    paymentsCents: cents(payments),
    refundsCents: cents(refunds),
    expectedCents: cents((float ?? 0) + payments - refunds),
  };
}

/**
 * The shared stock from the mockups: the Coca-Cola cans sold as Refresc · Coca-Cola and in a Combinat, the last
 * Nestea, and no Red Bull left. Links the entries to them in place.
 */
function seedStockItems(entries: MenuEntry[]): StockItem[] {
  const item = (name: string, remaining: number, initial: number): StockItem => ({
    id: newId('stockItem'),
    name,
    remaining,
    initial,
    version: initial - remaining + 1,
    updatedAt: ago(5),
  });
  const cocaCola = item('Coca-Cola', 30, 48);
  const nestea = item('Nestea', 4, 24);
  const redBull = item('Red Bull', 0, 12);
  const link = (stockItemId: StockItemId) => ({ stockLink: { stockItemId, quantity: 1 } });
  for (const [index, entry] of entries.entries()) {
    if (entry.name === 'Refresc') {
      entries[index] = {
        ...entry,
        variants: entry.variants.map((variant) =>
          variant.name === 'Coca-Cola'
            ? { ...variant, ...link(cocaCola.id) }
            : variant.name === 'Nestea'
              ? { ...variant, ...link(nestea.id) }
              : variant,
        ),
      };
    }
    if (entry.name === 'Combinat') {
      entries[index] = {
        ...entry,
        optionGroups: entry.optionGroups.map((group) => ({
          ...group,
          options: group.options.map((option) =>
            option.name === 'Coca-Cola'
              ? { ...option, ...link(cocaCola.id) }
              : option.name === 'Red Bull'
                ? { ...option, ...link(redBull.id) }
                : option,
          ),
        })),
      };
    }
  }
  return [cocaCola, nestea, redBull];
}

/** The Quina's collaborators, made up: the DJ past his drinks, the band with some left, the crew with no limit. */
function seedCollaborators(): Collaborator[] {
  const at = ago(60 * 3);
  const one = (name: string, kind: Collaborator['kind'], used: number, allowance?: number): Collaborator => ({
    id: newId('collaborator'),
    name,
    kind,
    ...(allowance === undefined ? {} : { allowance }),
    used,
    version: 1,
    createdAt: at,
    updatedAt: at,
  });
  return [
    one('Ajuntament', 'townHall', 2, 6),
    one('DJ Pau', 'dj', 7, 6),
    one('Els Catarres', 'band', 9, 12),
    one('Muntatge', 'crew', 14),
  ];
}

function collaborator(target: Room, id: string): Collaborator {
  return find(target.collaborators, id);
}

function checkCollaboratorName(target: Room, name: string, except?: string): void {
  if (target.collaborators.some((other) => other.id !== except && sameCollaboratorName(other.name, name))) {
    fail('conflict', 409, 'Another collaborator has that name');
  }
}

function collaboratorsByName(list: readonly Collaborator[]): Collaborator[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'ca'));
}

/** An entry as the API shows it: with what its stock items say (`withStockAvailability`). */
function view(target: Room, entry: MenuEntry): MenuEntry {
  return withStockAvailability(entry, (id) => target.stockItems.find((item) => item.id === id));
}

function stockItem(target: Room, id: string): StockItem {
  return find(target.stockItems, id);
}

function byName(items: readonly StockItem[]): StockItem[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'ca'));
}

function checkStockName(target: Room, name: string, except?: StockItemId): void {
  const taken = target.stockItems.some(
    (item) => item.id !== except && item.name.localeCompare(name, 'ca', { sensitivity: 'base' }) === 0,
  );
  if (taken) fail('conflict', 409, 'Another stock item has that name');
}

/** A request's links with their ids checked, as the API reads them. */
function linksOf(links: unknown): StockLinkTarget[] {
  return StockItemLinkInput.array().parse(links);
}

/** Refuses links to what the menu hasn't got, as the API does. */
function checkStockLinks(target: Room, links: readonly StockLinkTarget[] | undefined): void {
  if (links === undefined) return;
  const issue = stockLinkTargetIssue((id) => target.entries.find((entry) => entry.id === id), links);
  if (issue?.issue === 'unknownEntry') {
    fail('validation', 400, 'No such menu entry', {
      issues: [{ path: ['links', issue.index, 'menuEntryId'], message: 'No such menu entry at this event' }],
    });
  }
  if (issue !== undefined) {
    fail('invalidSelection', 422, 'That pick doesn’t fit', { issue: issue.issue, menuEntryId: issue.menuEntryId });
  }
}

/** An item's links set as a whole, as the API does (`links` on a stock item's create and update). */
function setStockLinks(target: Room, stockItemId: StockItemId, links: readonly StockLinkTarget[]): void {
  checkStockLinks(target, links);
  for (const entry of withStockItemLinks(target.entries, stockItemId, links)) {
    replace(target.entries, { ...entry, updatedAt: now() });
  }
}

type StoredLink = NonNullable<MenuEntry['variants'][number]['stockLink']>;

/** A link after a patch's row: kept when the patch doesn't name it, gone with `null`. */
function linkAfter(
  current: StoredLink | undefined,
  row: { readonly stockItemId: string | null; readonly quantity?: number | undefined } | undefined,
): StoredLink | undefined {
  if (row === undefined) return current;
  if (row.stockItemId === null || !isId('stockItem', row.stockItemId)) return undefined;
  return { stockItemId: row.stockItemId, quantity: row.quantity ?? 1 };
}

/** Members only (ADR 0019) is stored and sent only as `customerVisible: false`. */
function membersOnlyOf(item: { readonly customerVisible?: boolean | undefined }): { customerVisible?: false } {
  return item.customerVisible === false ? { customerVisible: false } : {};
}

/**
 * Saving a product flows its variants' and options' order and members-only marks to every menu that isn't closed,
 * as the API does.
 */
function flowCatalogChoices(product: Product): void {
  const variants = new Map(product.variants.map((variant) => [variant.id, variant]));
  const options = new Map(product.optionGroups.flatMap((group) => group.options).map((option) => [option.id, option]));
  const byCatalog = (ids: Iterable<string>) => {
    const rank = new Map(Array.from(ids, (id, index) => [id, index]));
    return (a: { readonly id: string }, b: { readonly id: string }): number =>
      (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size);
  };
  const variantOrder = byCatalog(variants.keys());
  const optionOrder = byCatalog(options.keys());
  type StoredVariant = MenuEntry['variants'][number];
  type StoredOption = MenuEntry['optionGroups'][number]['options'][number];
  // The product's mark replaces the menu's; an item the product no longer has keeps its own.
  const markVariant = ({ customerVisible, ...rest }: StoredVariant): StoredVariant => ({
    ...rest,
    ...membersOnlyOf(variants.get(rest.id) ?? { customerVisible }),
  });
  const markOption = ({ customerVisible, ...rest }: StoredOption): StoredOption => ({
    ...rest,
    ...membersOnlyOf(options.get(rest.id) ?? { customerVisible }),
  });
  for (const target of state().rooms.values()) {
    if (target.event.status === 'closed') continue;
    target.entries = target.entries.map((entry) =>
      entry.productId === product.id
        ? {
            ...entry,
            variants: entry.variants.map(markVariant).sort(variantOrder),
            optionGroups: entry.optionGroups.map((group) => ({
              ...group,
              options: group.options.map(markOption).sort(optionOrder),
            })),
          }
        : entry,
    );
  }
}

function entryFromProduct(
  product: Product,
  categoryId: CategoryId,
  stationId: StationId,
  sortOrder: number,
): MenuEntry {
  return {
    id: newId('menuEntry'),
    productId: product.id,
    categoryId,
    stationId,
    name: product.name,
    ...(product.lineName === undefined ? {} : { lineName: product.lineName }),
    ...(product.description === undefined ? {} : { description: product.description }),
    alcohol: product.alcohol,
    vatRate: product.defaultVatRate,
    allowNotes: product.allowNotes,
    customerVisible: product.customerVisible,
    sortOrder,
    availability: { kind: 'available' },
    variants: product.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      ...(variant.lineName === undefined ? {} : { lineName: variant.lineName }),
      priceCents: variant.defaultPriceCents,
      ...(variant.illustration === undefined ? {} : { illustration: variant.illustration }),
      ...membersOnlyOf(variant),
    })),
    optionGroups: product.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      min: group.min,
      ...(group.max === undefined ? {} : { max: group.max }),
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        ...(option.lineName === undefined ? {} : { lineName: option.lineName }),
        priceDeltaCents: option.defaultPriceDeltaCents,
        soldOut: false,
        ...(option.illustration === undefined ? {} : { illustration: option.illustration }),
        ...membersOnlyOf(option),
      })),
    })),
    combinations: product.combinations,
    ...(product.illustration === undefined ? {} : { illustration: product.illustration }),
    updatedAt: now(),
  };
}

function seedMap(): VenueMap {
  const taken = new Set<string>();
  const tableId = (): TableId => {
    const id = newTableId(random, taken);
    taken.add(id);
    return id;
  };
  const carpa: AreaId = newId('area');
  const open: AreaId = newId('area');
  const cols = [76, 156, 236, 316, 396, 476];
  const rows = [128, 204, 290, 360];
  const tables: VenueMap['tables'] = Array.from({ length: 24 }, (_, index) => {
    const row = Math.floor(index / 6);
    const round = row < 2;
    return {
      id: tableId(),
      label: String(index + 1),
      shape: round ? 'round' : 'rect',
      x: cols[index % 6] ?? 0,
      y: rows[row] ?? 0,
      width: round ? 50 : 76,
      height: round ? 50 : 44,
      rotation: 0,
      areaId: carpa,
    };
  });
  const outside: readonly (readonly [string, number, 'round' | 'rect', number, number])[] = [
    ['🌵', 96, 'round', 60, 60],
    ['25', 191, 'round', 50, 50],
    ['26', 286, 'round', 50, 50],
    ['27', 381, 'rect', 76, 44],
    ['28', 476, 'rect', 76, 44],
  ];
  for (const [label, x, shape, width, height] of outside) {
    tables.push({ id: tableId(), label, shape, x, y: 598, width, height, rotation: 0, areaId: open });
  }
  return {
    width: 700,
    height: 690,
    tables,
    landmarks: [
      { id: newId('landmark'), label: 'Escenari', x: 276, y: 56, icon: 'stage' },
      { id: newId('landmark'), label: 'Barra', x: 276, y: 440, icon: 'bar' },
      { id: newId('landmark'), label: 'Lavabos', x: 623, y: 60, icon: 'wc' },
      { id: newId('landmark'), label: 'Entrada', x: 623, y: 486, icon: 'entrance' },
    ],
    areas: [
      { id: carpa, label: 'Carpa', x: 16, y: 16, width: 520, height: 460 },
      { id: open, label: 'Zona descoberta', x: 16, y: 496, width: 520, height: 178 },
    ],
    version: 7,
  };
}

function seedOrders(eventId: EventId, entries: readonly MenuEntry[], stationId: StationId): Order[] {
  const pick = (name: string): MenuEntry => entries.find((entry) => entry.name === name) ?? notFound();
  const make = (
    number: number,
    entry: MenuEntry,
    quantity: number,
    status: 'placed' | 'ready',
    paid: boolean,
    handover: Order['handover'],
    optionName?: string,
  ): Order => {
    const variant = entry.variants[0] ?? notFound();
    const option = entry.optionGroups[0]?.options.find((candidate) => candidate.name === optionName);
    const group = entry.optionGroups[0];
    const unit = variant.priceCents + (option?.priceDeltaCents ?? 0);
    const total = cents(unit * quantity);
    const lineId = newId('line');
    const placedAt = ago(40 - number / 2);
    const payment = newId('payment');
    return {
      id: newId('order'),
      eventId,
      number,
      status,
      channel: 'member',
      placedBy: { memberId: memberId('laia'), deviceId: newId('device') },
      handover,
      lines: [
        {
          id: lineId,
          kind: 'menuEntry',
          menuEntryId: entry.id,
          productId: entry.productId,
          productName: entry.name,
          variantId: variant.id,
          ...(entry.variants.length > 1 ? { variantName: variant.name } : {}),
          ...named(
            resolveLineName(entry, { variantId: variant.id, optionIds: option === undefined ? [] : [option.id] }),
          ),
          options:
            option === undefined || group === undefined
              ? []
              : [
                  {
                    optionId: option.id,
                    optionGroupId: group.id,
                    name: option.name,
                    priceDeltaCents: option.priceDeltaCents,
                  },
                ],
          unitPriceCents: cents(unit),
          quantity,
          totalCents: total,
          vatRate: entry.vatRate,
          alcohol: entry.alcohol,
          stationId,
          ...(entry.illustration === undefined ? {} : { illustration: entry.illustration }),
        },
      ],
      tickets: [{ stationId, status: status === 'ready' ? 'ready' : 'preparing', lineIds: [lineId] }],
      paymentState: paid ? 'paid' : 'unpaid',
      refunded: false,
      money: {
        itemsCents: total,
        giveAwayCents: cents(0),
        dueCents: total,
        paidCents: paid ? total : cents(0),
        balanceCents: paid ? cents(0) : total,
        refundedCents: cents(0),
        pendingCents: cents(0),
        vat: [],
      },
      payments: paid
        ? [
            {
              id: payment,
              orderId: newId('order'),
              amountCents: total,
              status: 'succeeded',
              createdAt: placedAt,
              method: 'cash',
              tenderedCents: total,
              changeCents: cents(0),
              cashBoxId: newId('cashBox'),
              takenBy: { memberId: memberId('laia'), deviceId: newId('device') },
            },
          ]
        : [],
      refunds: [],
      createdAt: placedAt,
      placedAt,
      ...(status === 'ready' ? { readyAt: ago(5) } : {}),
      autoClosed: false,
      updatedAt: ago(5),
      seq: 300 + number,
      version: 2,
    };
  };
  return [
    make(31, pick('Combinat'), 1, 'ready', false, { kind: 'pickup' }, 'Coca-Cola'),
    make(28, pick('Cervesa'), 3, 'ready', true, {
      kind: 'delivery',
      destination: { kind: 'table', tableId: normalizeTableId('k7m2q') ?? notFound(), tableLabel: '12' },
    }),
    make(35, pick('Refresc'), 2, 'placed', true, { kind: 'pickup' }),
  ];
}

function touchEvent(target: Room, patch: Partial<Event>): Event {
  target.event = { ...target.event, ...patch, updatedAt: now() };
  replace(state().events, target.event);
  return target.event;
}

function menuEntry(target: Room, id: string): MenuEntry {
  return find(target.entries, id);
}

// Figures --------------------------------------------------------------------------------------------------------

/** What each collaborator was given, at 2,50 € a drink: the figures' and the report's rows, most given first. */
function collaboratorGiveAways(target: Room) {
  return [...target.collaborators]
    .sort((a, b) => (b.used === a.used ? a.name.localeCompare(b.name, 'ca') : b.used - a.used))
    .map((collaborator) => ({
      collaboratorId: collaborator.id,
      name: collaborator.name,
      kind: collaborator.kind,
      ...(collaborator.allowance === undefined ? {} : { allowance: collaborator.allowance }),
      quantity: collaborator.used,
      valueCents: cents(collaborator.used * 250),
    }));
}

function metrics(target: Room): Metrics {
  const byCollaborator = collaboratorGiveAways(target);
  const limited = target.entries.flatMap((entry) =>
    entry.availability.kind === 'limited'
      ? [{ menuEntryId: entry.id, name: entry.name, remaining: entry.availability.remaining }]
      : [],
  );
  const top: [string, number][] = [
    ['Cervesa', 214],
    ['Refresc', 131],
    ['Combinat', 88],
    ['Tall de pizza', 61],
    ['Cartró normal', 34],
  ];
  return {
    at: now(),
    orders: {
      waiting: 7,
      ready: target.orders.filter((order) => order.status === 'ready').length,
      handedOver: 412,
      cancelled: 6,
      averagePlacedToReadySeconds: 252,
      byChannel: { customer: 166, member: 271 },
    },
    topEntries: top.flatMap(([name, quantity]) => {
      const entry = target.entries.find((candidate) => candidate.name === name);
      return entry === undefined ? [] : [{ menuEntryId: entry.id, name, quantity }];
    }),
    limitedStock: limited,
    giveAways: {
      byReason: [
        { reason: 'collaborator', quantity: byCollaborator.reduce((sum, row) => sum + row.quantity, 0) },
        { reason: 'member', quantity: 4 },
        { reason: 'customer', quantity: 2 },
      ],
      byCollaborator,
    },
    income: {
      totalCents: cents(207_950),
      byMethod: [
        { method: 'tapToPay', amountCents: cents(81_250) },
        { method: 'cash', amountCents: cents(51_200) },
        // The customer's phone, one row per provider that took payments (ADR 0015): most on Redsys, a few on
        // Stripe from before a switch.
        { method: 'customerPhone', provider: 'redsys', amountCents: cents(39_200) },
        { method: 'externalTerminal', amountCents: cents(27_550) },
        { method: 'customerPhone', provider: 'stripe', amountCents: cents(8750) },
      ],
      refundsCents: cents(1250),
      giveAwayCents: cents(1800),
    },
  };
}

function report(target: Room): Report {
  const figures = metrics(target);
  const units: Record<string, number> = { Cervesa: 214, Refresc: 131, Combinat: 88, 'Tall de pizza': 61 };
  return {
    eventId: target.event.id,
    generatedAt: now(),
    final: target.event.status === 'closed' && target.boxes.every((item) => item.count !== undefined),
    unitsSold: 702,
    salesByEntry: target.entries.flatMap((entry) => {
      const quantity = units[entry.name] ?? 12;
      const price = entry.variants[0]?.priceCents ?? cents(0);
      const row = {
        menuEntryId: entry.id,
        name: entry.name,
        ...(entry.priceLabel === undefined ? {} : { priceLabel: entry.priceLabel }),
        quantity,
        grossCents: cents(price * quantity),
        giveAwayQuantity: entry.name === 'Cervesa' ? 4 : 0,
      };
      // An entry sold at several price labels has a row for each (ADR 0013): the card, earlier in the night.
      if (entry.priceLabel === undefined) return [row];
      return [
        { ...row, priceLabel: 'Des de la Quina 3', quantity: 22, grossCents: cents(1200 * 22), giveAwayQuantity: 0 },
        row,
      ];
    }),
    byMethod: (figures.income?.byMethod ?? []).map((row, index) => ({
      method: row.method,
      ...(row.provider === undefined ? {} : { provider: row.provider }),
      count: [180, 140, 78, 60, 18][index] ?? 0,
      paymentsCents: cents(Math.max(0, row.amountCents)),
      refundsCents: cents(index === 1 ? 500 : index === 0 ? 750 : 0),
    })),
    byMember: ['laia', 'marc', 'pau', 'ona'].map((key, index) => ({
      memberId: memberId(key),
      name: state().members.find((member) => member.id === memberId(key))?.shortName ?? key,
      orders: [120, 96, 88, 40][index] ?? 0,
      paymentsCents: cents([48_200, 39_100, 30_550, 12_000][index] ?? 0),
    })),
    byStation: target.stations.map((station, index) => ({
      stationId: station.id,
      name: station.name,
      orders: index === 0 ? 352 : 85,
      units: index === 0 ? 590 : 112,
      grossCents: cents(index === 0 ? 172_300 : 35_650),
    })),
    byCashBox: target.boxes.map((item) => ({
      cashBoxId: item.id,
      label: item.label,
      expectedCents: item.expectedCents,
      ...(item.count === undefined
        ? {}
        : { countedCents: item.count.countedCents, differenceCents: item.count.differenceCents }),
    })),
    giveAways: [
      {
        reason: 'collaborator',
        quantity: target.collaborators.reduce((sum, collaborator) => sum + collaborator.used, 0),
        valueCents: cents(target.collaborators.reduce((sum, collaborator) => sum + collaborator.used * 250, 0)),
      },
      { reason: 'member', quantity: 4, valueCents: cents(1000) },
      { reason: 'customer', quantity: 2, valueCents: cents(500) },
      { reason: 'prize', quantity: 2, valueCents: cents(800) },
    ],
    giveAwaysByCollaborator: collaboratorGiveAways(target),
    refunds: [
      { reason: 'idCheckFailed', count: 2, amountCents: cents(750) },
      { reason: 'mistake', count: 1, amountCents: cents(500) },
    ],
    vat: [
      {
        vatRate: vatRate(10),
        grossCents: cents(207_950),
        baseCents: cents(189_045),
        vatCents: cents(18_905),
      },
    ],
    unpaidAutoClosed:
      target.event.status === 'closed' ? [{ orderId: newId('order'), number: 31, balanceCents: cents(500) }] : [],
    ...(target.event.sheetUrl === undefined ? {} : { sheetUrl: target.event.sheetUrl }),
  };
}

// Products -------------------------------------------------------------------------------------------------------

function productFrom(input: ProductInput, previous: Product | undefined): Product {
  const keyArt = (key: string | undefined) =>
    key === undefined ? {} : { illustration: { url: `${ILLUSTRATIONS}${key}`, mediaType: mediaTypeOf(key) } as const };
  const variants = input.variants.map((variant) => ({
    id: variant.id !== undefined && isId('variant', variant.id) ? variant.id : newId('variant'),
    name: variant.name,
    ...(variant.lineName === undefined ? {} : { lineName: variant.lineName }),
    defaultPriceCents: cents(variant.defaultPriceCents),
    ...keyArt(variant.illustrationKey),
    ...membersOnlyOf(variant),
  }));
  const optionGroups = input.optionGroups.map((group) => ({
    id: group.id !== undefined && isId('optionGroup', group.id) ? group.id : newId('optionGroup'),
    name: group.name,
    min: group.min,
    ...(group.max === undefined ? {} : { max: group.max }),
    options: group.options.map((option) => ({
      id: option.id !== undefined && isId('option', option.id) ? option.id : newId('option'),
      name: option.name,
      ...(option.lineName === undefined ? {} : { lineName: option.lineName }),
      defaultPriceDeltaCents: cents(option.defaultPriceDeltaCents),
      ...keyArt(option.illustrationKey),
      ...membersOnlyOf(option),
    })),
  }));
  const categoryId = isId('category', input.categoryId) ? input.categoryId : notFound();
  return {
    id: previous?.id ?? newId('product'),
    name: input.name,
    ...(input.lineName === undefined ? {} : { lineName: input.lineName }),
    ...(input.description === undefined ? {} : { description: input.description }),
    categoryId,
    alcohol: input.alcohol,
    defaultVatRate: vatRate(input.defaultVatRate ?? 10),
    customerVisible: input.customerVisible ?? true,
    allowNotes: input.allowNotes ?? false,
    archived: previous?.archived ?? false,
    variants,
    optionGroups,
    combinations: input.combinations.map((combination) => ({
      id: combination.id !== undefined && isId('combination', combination.id) ? combination.id : newId('combination'),
      ...(combination.variantId !== undefined && isId('variant', combination.variantId)
        ? { variantId: combination.variantId }
        : {}),
      optionIds: combination.optionIds.filter((id): id is OptionId => isId('option', id)),
      illustration: {
        url: `${ILLUSTRATIONS}${combination.illustrationKey}`,
        mediaType: mediaTypeOf(combination.illustrationKey),
      },
      ...(combination.lineName === undefined ? {} : { lineName: combination.lineName }),
    })),
    ...(input.illustrationKey === undefined
      ? previous?.illustration === undefined
        ? {}
        : { illustration: previous.illustration }
      : {
          illustration: {
            url: `${ILLUSTRATIONS}${input.illustrationKey}`,
            mediaType: mediaTypeOf(input.illustrationKey),
          },
        }),
    ...(previous?.purchasePriceCents === undefined ? {} : { purchasePriceCents: previous.purchasePriceCents }),
    createdAt: previous?.createdAt ?? now(),
    updatedAt: now(),
  };
}

function mediaTypeOf(key: string): 'image/svg+xml' | 'image/png' | 'image/webp' {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/svg+xml';
}

function webhookSecret(): `whsec_${string}` {
  const bytes = random(32);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `whsec_${btoa(binary)}`;
}

function audited(action: string, event?: string, reason?: string): void {
  const data = state();
  const eventId = event !== undefined && isId('event', event) ? event : undefined;
  data.audit.unshift({
    id: newId('auditEntry'),
    at: now(),
    action,
    outcome: 'succeeded',
    actor: { kind: 'member', memberId: memberId('julia'), identification: 'session' },
    ...(reason === undefined ? {} : { reason }),
    ...(eventId === undefined ? {} : { eventId }),
    requestId: newId('request'),
  });
}

// The operations -------------------------------------------------------------------------------------------------

export const fakeBackend: Backend = {
  events: {
    list: async (input) => {
      await wait();
      const status = input.query.status;
      return paged(
        state().events.filter((event) => status === undefined || event.status === status),
        input.query,
      );
    },
    getSettings: async ({ params }) => {
      await wait(120);
      return room(params.eventId).event;
    },
    create: async ({ body }) => {
      await wait();
      if (state().events.some((event) => event.slug === body.slug)) fail('conflict', 409, 'Slug taken');
      const event: Event = {
        ...baseEvent(newId('event'), body.slug, body.name, 'draft', [memberId('julia')]),
        ...(body.startsAt === undefined ? {} : { startsAt: body.startsAt }),
        ...(body.venueAddress === undefined ? {} : { venueAddress: body.venueAddress }),
        ...(body.tableLinkTemplate === undefined ? {} : { tableLinkTemplate: body.tableLinkTemplate }),
      };
      state().events.unshift(event);
      audited('event.create', event.id);
      return event;
    },
    update: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const { venueAddress, startsAt, endsAt, tableLinkTemplate, onlinePaymentProvider, ...rest } =
        EventPatch.parse(body);
      // As the API: a provider not set up here is refused, and switching is at once (ADR 0015, 0017).
      if (
        onlinePaymentProvider !== undefined &&
        !target.event.onlinePayments.available.includes(onlinePaymentProvider)
      ) {
        fail('featureDisabled', 503, 'That provider is not set up', { feature: onlinePaymentProvider });
      }
      const {
        venueAddress: oldAddress,
        startsAt: oldStart,
        endsAt: oldEnd,
        paycomet: oldPaycomet,
        redsys: oldRedsys,
        ...kept
      } = {
        ...target.event,
        ...rest,
        ...(onlinePaymentProvider === undefined
          ? {}
          : { onlinePayments: { ...target.event.onlinePayments, provider: onlinePaymentProvider } }),
        updatedAt: now(),
      };
      // The public `paycomet` or `redsys` is there only while customers pay on that bank's page.
      const paycomet = kept.onlinePayments.provider === 'paycomet' ? (oldPaycomet ?? { livemode: false }) : undefined;
      const redsys = kept.onlinePayments.provider === 'redsys' ? (oldRedsys ?? { livemode: false }) : undefined;
      const keep = (value: string | null | undefined, old: string | undefined) =>
        value === null ? undefined : (value ?? old);
      const address = keep(venueAddress, oldAddress);
      const start = keep(startsAt, oldStart);
      const end = keep(endsAt, oldEnd);
      const next: Event = {
        ...kept,
        ...(paycomet === undefined ? {} : { paycomet }),
        ...(redsys === undefined ? {} : { redsys }),
        ...(address === undefined ? {} : { venueAddress: address }),
        ...(start === undefined ? {} : { startsAt: start }),
        ...(end === undefined ? {} : { endsAt: end }),
        ...(tableLinkTemplate === undefined
          ? {}
          : { tableLinkTemplate: tableLinkTemplate ?? DEFAULT_TABLE_LINK_TEMPLATE }),
      };
      target.event = next;
      replace(state().events, next);
      return next;
    },
    copyFrom: async ({ params, body }) => {
      await wait(500);
      const target = room(params.eventId);
      const source = room(body.sourceEventId);
      const parts = body.parts ?? ['menu', 'stations', 'venueMap'];
      if (parts.includes('venueMap')) {
        target.map = { ...source.map, version: target.map.version + 1 };
        touchEvent(target, { tableLinkTemplate: source.event.tableLinkTemplate });
      }
      if (parts.includes('stations')) target.stations = source.stations.map((station) => ({ ...station }));
      if (parts.includes('menu')) {
        target.entries = source.entries.map((entry) => ({ ...entry, id: newId('menuEntry') }));
      }
      return touchEvent(target, { copiedFromEventId: source.event.id });
    },
    open: async ({ params }) => {
      await wait();
      if (state().organization === undefined) fail('conflict', 409, 'Fill in the organization first');
      audited('event.open', params.eventId);
      return touchEvent(room(params.eventId), { status: 'open', openedAt: now() });
    },
    close: async ({ params }) => {
      await wait(600);
      const target = room(params.eventId);
      target.orders = target.orders.map((order) => ({
        ...order,
        status: 'handedOver',
        autoClosed: true,
        closedAt: now(),
        version: order.version + 1,
      }));
      target.devices = target.devices.map((device) => ({ ...device, expiresAt: now() }));
      audited('event.close', params.eventId);
      return touchEvent(target, { status: 'closed', closedAt: now() });
    },
    reopen: async ({ params }) => {
      await wait();
      audited('event.reopen', params.eventId);
      const target = room(params.eventId);
      const { closedAt: _closedAt, ...rest } = target.event;
      target.event = { ...rest, status: 'open', updatedAt: now() };
      replace(state().events, target.event);
      return target.event;
    },
    putManager: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      const ids = new Set([...target.event.managerIds, params.memberId]);
      return touchEvent(target, { managerIds: [...ids].filter((id): id is MemberId => isId('member', id)) });
    },
    deleteManager: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      return touchEvent(target, { managerIds: target.event.managerIds.filter((id) => id !== params.memberId) });
    },
    getRoster: async ({ params }) => {
      await wait(120);
      const target = room(params.eventId);
      return {
        members: state()
          .members.filter((member) => member.status === 'active')
          .map((member) => ({
            id: member.id,
            shortName: member.shortName,
            name: member.name,
            manager: target.event.managerIds.includes(member.id) || member.admin,
            hasPin: member.hasPin,
          })),
      };
    },
    listKnownMembers: async ({ params }) => {
      await wait(120);
      const target = room(params.eventId);
      const invited = (member: Member): boolean =>
        state().invitations.some(
          (invitation) =>
            invitation.memberId === member.id &&
            invitation.status === 'accepted' &&
            (invitation.access.kind === 'permanent' || invitation.access.eventIds.some((id) => id === params.eventId)),
        );
      return {
        members: state()
          .members.filter((member) => member.status === 'active')
          .map((member) => ({
            id: member.id,
            email: member.email,
            name: member.name,
            shortName: member.shortName,
            kind: member.kind,
            admin: member.admin,
            canWork: member.kind === 'barrakudes' || member.admin || invited(member),
            manager: target.event.managerIds.includes(member.id),
            ...(member.lastSeenAt === undefined ? {} : { lastSeenAt: member.lastSeenAt }),
            ...(member.avatarUrl === undefined ? {} : { avatarUrl: member.avatarUrl }),
          })),
      };
    },
    setCustomerOrdering: async ({ params, body }) => {
      await wait();
      return touchEvent(room(params.eventId), {
        customerOrdering: body.message === undefined ? { paused: body.paused } : body,
      });
    },
  },

  menu: {
    listEntries: async ({ params }) => {
      await wait(150);
      const target = room(params.eventId);
      return {
        items: [...target.entries].sort((a, b) => a.sortOrder - b.sortOrder).map((entry) => view(target, entry)),
      };
    },
    createEntry: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const product = find(state().products, body.productId);
      if (target.entries.some((entry) => entry.productId === product.id)) fail('conflict', 409, 'Already on the menu');
      const stationId = isId('station', body.stationId) ? body.stationId : notFound();
      const entry = entryFromProduct(product, product.categoryId, stationId, target.entries.length);
      target.entries.push(entry);
      return view(target, entry);
    },
    updateEntry: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const entry = menuEntry(target, params.entryId);
      const changes: PriceChange[] = [];
      for (const row of [...(body.stockLinks?.variants ?? []), ...(body.stockLinks?.options ?? [])]) {
        if (row.stockItemId !== null) stockItem(target, row.stockItemId);
      }
      const variants = entry.variants.map((stored) => {
        const { stockLink, ...rest } = stored;
        const link = linkAfter(
          stockLink,
          body.stockLinks?.variants?.find((row) => row.variantId === stored.id),
        );
        const variant = link === undefined ? rest : { ...rest, stockLink: link };
        const price = body.prices?.variants?.find((row) => row.variantId === variant.id);
        if (price === undefined || price.priceCents === variant.priceCents) return variant;
        changes.push({
          id: newId('priceChange'),
          menuEntryId: entry.id,
          target: { kind: 'variant', variantId: variant.id },
          beforeCents: variant.priceCents,
          afterCents: cents(price.priceCents),
          by: { kind: 'member', memberId: memberId('julia') },
          at: now(),
        });
        return { ...variant, priceCents: cents(price.priceCents) };
      });
      const optionGroups = entry.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((stored) => {
          const { stockLink, ...rest } = stored;
          const link = linkAfter(
            stockLink,
            body.stockLinks?.options?.find((row) => row.optionId === stored.id),
          );
          const option = link === undefined ? rest : { ...rest, stockLink: link };
          const price = body.prices?.options?.find((row) => row.optionId === option.id);
          const soldOut =
            body.soldOutOptionIds === undefined ? option.soldOut : body.soldOutOptionIds.includes(option.id);
          if (price !== undefined && price.priceDeltaCents !== option.priceDeltaCents) {
            changes.push({
              id: newId('priceChange'),
              menuEntryId: entry.id,
              target: { kind: 'option', optionId: option.id },
              beforeCents: option.priceDeltaCents,
              afterCents: cents(price.priceDeltaCents),
              by: { kind: 'member', memberId: memberId('julia') },
              at: now(),
            });
            return { ...option, priceDeltaCents: cents(price.priceDeltaCents), soldOut };
          }
          return { ...option, soldOut };
        }),
      }));
      const availability: MenuEntry['availability'] =
        body.availability === undefined
          ? entry.availability
          : body.availability.kind === 'soldOut'
            ? { kind: 'soldOut', cause: 'manual' }
            : body.availability.kind === 'limited'
              ? body.availability.remaining === 0
                ? { kind: 'soldOut', cause: 'stock' }
                : { kind: 'limited', remaining: body.availability.remaining }
              : body.availability;
      const stationId =
        body.stationId !== undefined && isId('station', body.stationId) ? body.stationId : entry.stationId;
      const categoryId =
        body.categoryId !== undefined && isId('category', body.categoryId) ? body.categoryId : entry.categoryId;
      // ADR 0013: the price label goes with the prices; `null` clears it.
      const { priceLabel: _label, ...unlabelled } = entry;
      const labelled =
        body.priceLabel === undefined
          ? entry
          : body.priceLabel === null
            ? unlabelled
            : { ...unlabelled, priceLabel: body.priceLabel.trim() };
      const next: MenuEntry = {
        ...labelled,
        variants,
        optionGroups,
        availability,
        stationId,
        categoryId,
        customerVisible: body.customerVisible ?? entry.customerVisible,
        sortOrder: body.sortOrder ?? entry.sortOrder,
        vatRate: body.vatRate === undefined ? entry.vatRate : vatRate(body.vatRate),
        alcohol: body.alcohol ?? entry.alcohol,
        allowNotes: body.allowNotes ?? entry.allowNotes,
        updatedAt: now(),
      };
      target.priceHistory.unshift(...changes);
      return view(target, replace(target.entries, next));
    },
    deleteEntry: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      target.entries = target.entries.filter((entry) => entry.id !== params.entryId);
    },
    listPriceHistory: async ({ params }) => {
      await wait(150);
      return { items: room(params.eventId).priceHistory.filter((change) => change.menuEntryId === params.entryId) };
    },
  },

  stock: {
    list: async ({ params }) => {
      await wait(120);
      return { items: byName(room(params.eventId).stockItems) };
    },
    create: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      checkStockName(target, body.name);
      const links = body.links === undefined ? undefined : linksOf(body.links);
      checkStockLinks(target, links);
      const item: StockItem = {
        id: newId('stockItem'),
        name: body.name,
        ...(body.remaining === undefined ? {} : { remaining: body.remaining, initial: body.remaining }),
        version: 1,
        updatedAt: now(),
      };
      target.stockItems.push(item);
      if (links !== undefined) setStockLinks(target, item.id, links);
      return item;
    },
    update: async ({ params, body }, call) => {
      await wait();
      const target = room(params.eventId);
      const item = stockItem(target, params.stockItemId);
      // Everything is checked before anything changes, as the API's one command: a refused PATCH changes nothing.
      const links = body.links === undefined ? undefined : linksOf(body.links);
      checkStockLinks(target, links);
      const name = body.name ?? item.name;
      const remaining = body.remaining === undefined ? item.remaining : (body.remaining ?? undefined);
      const counted = name !== item.name || remaining !== item.remaining;
      if (counted) {
        const version = typeof call.ifMatch === 'number' ? call.ifMatch : call.ifMatch.version;
        if (version !== item.version) {
          fail('versionConflict', 412, 'Somebody changed it first', { currentVersion: item.version });
        }
        if (name !== item.name) checkStockName(target, name, item.id);
      }
      if (links !== undefined) setStockLinks(target, item.id, links);
      if (!counted) return item;
      const { remaining: _remaining, ...rest } = item;
      const next: StockItem = {
        ...rest,
        name,
        ...(remaining === undefined ? {} : { remaining }),
        ...(item.initial === undefined && remaining !== undefined ? { initial: remaining } : {}),
        version: item.version + 1,
        updatedAt: now(),
      };
      return replace(target.stockItems, next);
    },
    adjust: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const item = stockItem(target, params.stockItemId);
      if (item.remaining === undefined) fail('conflict', 409, 'Not counted: set its count first');
      const remaining = adjustedCount(item.remaining, body.delta);
      if (remaining === item.remaining) return item;
      return replace(target.stockItems, { ...item, remaining, version: item.version + 1, updatedAt: now() });
    },
  },

  collaborators: {
    list: async ({ params }) => {
      await wait(120);
      return { items: collaboratorsByName(room(params.eventId).collaborators) };
    },
    create: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      checkCollaboratorName(target, body.name);
      const at = now();
      const created: Collaborator = {
        id: newId('collaborator'),
        name: body.name,
        kind: body.kind,
        ...(body.allowance === undefined ? {} : { allowance: body.allowance }),
        ...(body.note === undefined ? {} : { note: body.note }),
        used: 0,
        version: 1,
        createdAt: at,
        updatedAt: at,
      };
      target.collaborators.push(created);
      return created;
    },
    update: async ({ params, body }, call) => {
      await wait();
      const target = room(params.eventId);
      const current = collaborator(target, params.collaboratorId);
      const { allowance: _allowance, note: _note, ...rest } = current;
      const allowance = body.allowance === undefined ? current.allowance : (body.allowance ?? undefined);
      const note = body.note === undefined ? current.note : (body.note ?? undefined);
      const next: Collaborator = {
        ...rest,
        name: body.name ?? current.name,
        kind: body.kind ?? current.kind,
        ...(allowance === undefined ? {} : { allowance }),
        ...(note === undefined ? {} : { note }),
      };
      if (
        next.name === current.name &&
        next.kind === current.kind &&
        next.allowance === current.allowance &&
        next.note === current.note
      ) {
        return current;
      }
      const ifMatch = call?.ifMatch;
      const version = ifMatch === undefined ? undefined : typeof ifMatch === 'number' ? ifMatch : ifMatch.version;
      if (version !== undefined && version !== current.version) {
        fail('versionConflict', 412, 'Somebody changed it first', { currentVersion: current.version });
      }
      if (next.name !== current.name) checkCollaboratorName(target, next.name, current.id);
      return replace(target.collaborators, { ...next, version: current.version + 1, updatedAt: now() });
    },
    delete: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      const current = collaborator(target, params.collaboratorId);
      if (current.used > 0) fail('conflict', 409, 'This collaborator was given something');
      target.collaborators = target.collaborators.filter((other) => other.id !== current.id);
    },
  },

  stations: {
    list: async ({ params }) => {
      await wait(120);
      return { items: [...room(params.eventId).stations].sort((a, b) => a.sortOrder - b.sortOrder) };
    },
    create: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const boxId = newId('cashBox');
      const station: Station = {
        id: newId('station'),
        name: body.name,
        sortOrder: body.sortOrder ?? target.stations.length,
        prepares: body.prepares ?? true,
        cashBoxId: boxId,
        createdAt: now(),
      };
      target.stations.push(station);
      target.boxes.push(box(boxId, 'station', body.name, undefined, 0, 0, { stationId: station.id }));
      return station;
    },
    update: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const station = find(target.stations, params.stationId);
      return replace(target.stations, {
        ...station,
        name: body.name ?? station.name,
        sortOrder: body.sortOrder ?? station.sortOrder,
        prepares: body.prepares ?? station.prepares,
      });
    },
    delete: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      if (target.entries.some((entry) => entry.stationId === params.stationId)) {
        fail('conflict', 409, 'Menu entries go to this station');
      }
      target.stations = target.stations.filter((station) => station.id !== params.stationId);
    },
  },

  venue: {
    getMap: async ({ params }) => {
      await wait(150);
      const map = room(params.eventId).map;
      return { headers: { etag: `"${String(map.version)}"` }, body: map };
    },
    putMap: async ({ params, body }, options) => {
      await wait(350);
      const target = room(params.eventId);
      const expected = typeof options.ifMatch === 'number' ? options.ifMatch : options.ifMatch.version;
      if (expected !== target.map.version) {
        fail('versionConflict', 412, 'Changed since', { currentVersion: target.map.version });
      }
      target.map = { ...VenueMapInput.parse(body), version: target.map.version + 1 };
      const tableIds = new Set(body.tables.map((table) => table.id));
      target.assignments = target.assignments.map((row) => ({
        ...row,
        tableIds: row.tableIds.filter((id) => tableIds.has(id)),
      }));
      return { headers: { etag: `"${String(target.map.version)}"` }, body: target.map };
    },
    getAssignments: async ({ params }) => {
      await wait(120);
      const target = room(params.eventId);
      if (target.assignments.length === 0 && target.map.tables.length >= 24) {
        const who = ['laia', 'marc', 'pau', 'ona'];
        const byMember = new Map<MemberId, TableId[]>();
        target.map.tables.slice(0, 24).forEach((table, index) => {
          const row = Math.floor(index / 6);
          const key = who[(row < 2 ? 0 : 2) + (index % 6 < 3 ? 0 : 1)] ?? 'laia';
          const id = memberId(key);
          byMember.set(id, [...(byMember.get(id) ?? []), table.id]);
        });
        target.assignments = [...byMember].map(([id, tableIds]) => ({ memberId: id, tableIds }));
      }
      return { assignments: target.assignments };
    },
    putAssignment: async ({ params, body }) => {
      await wait(200);
      const target = room(params.eventId);
      const id = isId('member', body.memberId) ? body.memberId : notFound();
      const known = new Set<string>(target.map.tables.map((table) => table.id));
      const tableIds = body.tableIds.filter((tableId): tableId is TableId => isTableId(tableId) && known.has(tableId));
      if (tableIds.length !== body.tableIds.length) fail('unknownTable', 422, 'Unknown table');
      const taken = new Set(tableIds);
      target.assignments = [
        ...target.assignments
          .filter((row) => row.memberId !== id)
          .map((row) => ({ ...row, tableIds: row.tableIds.filter((tableId) => !taken.has(tableId)) })),
        ...(tableIds.length === 0 ? [] : [{ memberId: id, tableIds }]),
      ];
      return { assignments: target.assignments };
    },
  },

  customers: {
    list: async ({ params, query }) => {
      await wait(150);
      const list = room(params.eventId).customers.filter(
        (customer) => query.blocked === undefined || customer.blocked === query.blocked,
      );
      return paged(list, query);
    },
    block: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      const existing = target.customers.find((customer) => customer.id === params.customerId);
      const customer: Customer = existing ?? {
        id: isId('customer', params.customerId) ? params.customerId : notFound(),
        blocked: false,
        createdAt: now(),
        orderCount: 1,
      };
      return replace(target.customers, { ...customer, blocked: true });
    },
    unblock: async ({ params }) => {
      await wait();
      const target = room(params.eventId);
      return replace(target.customers, { ...find(target.customers, params.customerId), blocked: false });
    },
  },

  orders: {
    list: async ({ params, query }) => {
      await wait(150);
      const statuses = query.status === undefined ? undefined : [query.status].flat();
      const list = room(params.eventId).orders.filter(
        (order) => statuses === undefined || statuses.includes(order.status),
      );
      return paged(list, query);
    },
  },

  payments: {
    listUnmatched: async ({ params }) => {
      await wait(150);
      return { items: room(params.eventId).unmatched };
    },
    attachUnmatched: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const payment = find(target.unmatched, params.paymentId);
      const order = find(target.orders, body.orderId);
      if (payment.amountCents > order.money.balanceCents) fail('amountTooHigh', 422, 'More than it owes');
      target.unmatched = target.unmatched.filter((item) => item.id !== payment.id);
      const paidCents = cents(order.money.paidCents + payment.amountCents);
      const balanceCents = cents(order.money.balanceCents - payment.amountCents);
      const paymentState: Order['paymentState'] = balanceCents === 0 ? 'paid' : 'partlyPaid';
      return replace(target.orders, {
        ...order,
        paymentState,
        money: { ...order.money, paidCents, balanceCents },
        version: order.version + 1,
      });
    },
  },

  cash: {
    listBoxes: async ({ params }) => {
      await wait(150);
      return { items: room(params.eventId).boxes };
    },
    setFloat: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const item = find(target.boxes, params.boxId);
      const floatCents = cents(body.floatCents);
      return replace(target.boxes, {
        ...item,
        floatCents,
        expectedCents: cents(floatCents + item.paymentsCents - item.refundsCents),
      });
    },
    count: async ({ params, body }) => {
      await wait();
      const target = room(params.eventId);
      const item = find(target.boxes, params.boxId);
      const countedCents = cents(body.countedCents);
      return replace(target.boxes, {
        ...item,
        count: {
          countedCents,
          differenceCents: cents(countedCents - item.expectedCents),
          ...(body.note === undefined ? {} : { note: body.note }),
          countedBy: memberId('julia'),
          at: now(),
        },
      });
    },
  },

  reports: {
    getMetrics: async ({ params }) => {
      await wait(200);
      return metrics(room(params.eventId));
    },
    getReport: async ({ params }) => {
      await wait(300);
      return report(room(params.eventId));
    },
    getReportCsv: async ({ params }) => {
      await wait(300);
      const rows = report(room(params.eventId)).salesByEntry.map(
        (row) => `${row.name};${String(row.quantity)};${String(row.grossCents)}`,
      );
      return new File([['entrada;unitats;import_cents', ...rows].join('\n')], 'informe.csv', { type: 'text/csv' });
    },
    syncSheet: async ({ params }) => {
      await wait(500);
      return {
        sheetUrl: room(params.eventId).event.sheetUrl ?? 'https://docs.google.com/spreadsheets/d/exemple',
        syncedAt: now(),
      };
    },
  },

  members: {
    list: async (input) => {
      await wait(150);
      const status = input.query.status;
      return paged(
        state().members.filter((member) => status === undefined || member.status === status),
        input.query,
      );
    },
    create: async ({ body }) => {
      await wait();
      if (state().members.some((member) => member.email === body.email)) fail('conflict', 409, 'Already a member');
      const member: Member = {
        id: newId('member'),
        email: body.email,
        name: body.name,
        shortName: body.shortName,
        kind: 'barrakudes',
        admin: body.admin ?? false,
        status: 'active',
        hasPin: false,
        pinLocked: false,
        createdAt: now(),
      };
      state().members.push(member);
      return member;
    },
    get: async ({ params }) => {
      await wait(120);
      return find(state().members, params.memberId);
    },
    update: async ({ params, body }) => {
      await wait();
      const member = find(state().members, params.memberId);
      audited('member.manage', undefined, body.status === 'disabled' ? `${member.shortName} desactivat` : undefined);
      return replace(state().members, { ...member, ...body });
    },
  },

  invitations: {
    list: async (input) => {
      await wait(150);
      const eventId = input.query.eventId;
      return paged(
        state().invitations.filter(
          (invitation) =>
            eventId === undefined ||
            (invitation.access.kind === 'events' && invitation.access.eventIds.some((id) => id === eventId)),
        ),
        input.query,
      );
    },
    create: async ({ body }) => {
      await wait();
      const access: Invitation['access'] =
        body.access.kind === 'permanent'
          ? { kind: 'permanent' }
          : { kind: 'events', eventIds: body.access.eventIds.filter((id): id is EventId => isId('event', id)) };
      // As the API does: someone already known has nothing to accept.
      const known = state().members.find(
        (member) => member.status === 'active' && member.email.toLowerCase() === body.email.trim().toLowerCase(),
      );
      const invitation: Invitation = {
        id: newId('invitation'),
        email: body.email.trim().toLowerCase(),
        invitedBy: memberId('julia'),
        access,
        status: known === undefined ? 'pending' : 'accepted',
        createdAt: now(),
        ...(known === undefined ? {} : { acceptedAt: now(), memberId: known.id }),
      };
      state().invitations.unshift(invitation);
      return invitation;
    },
    revoke: async ({ params }) => {
      await wait();
      const invitation = find(state().invitations, params.invitationId);
      const revoked: Invitation = { ...invitation, status: 'revoked' };
      return replace(state().invitations, revoked);
    },
  },

  catalog: {
    listCategories: async () => {
      await wait(120);
      return { categories: [...state().categories].sort((a, b) => a.sortOrder - b.sortOrder) };
    },
    createCategory: async ({ body }) => {
      await wait();
      const category: Category = {
        id: newId('category'),
        name: body.name,
        sortOrder: body.sortOrder ?? state().categories.length,
        ...(body.tone === undefined ? {} : { tone: body.tone }),
        ...(body.iconKey === undefined
          ? {}
          : { icon: { url: `${ILLUSTRATIONS}${body.iconKey}`, mediaType: mediaTypeOf(body.iconKey) } }),
      };
      state().categories.push(category);
      return category;
    },
    updateCategory: async ({ params, body }) => {
      await wait();
      const category = find(state().categories, params.categoryId);
      const { tone: _tone, icon: _icon, ...rest } = category;
      return replace(state().categories, {
        ...rest,
        name: body.name,
        sortOrder: body.sortOrder ?? category.sortOrder,
        ...(body.tone === undefined ? {} : { tone: body.tone }),
        ...(body.iconKey === undefined
          ? category.icon === undefined
            ? {}
            : { icon: category.icon }
          : { icon: { url: `${ILLUSTRATIONS}${body.iconKey}`, mediaType: mediaTypeOf(body.iconKey) } }),
      });
    },
    deleteCategory: async ({ params }) => {
      await wait();
      if (state().products.some((product) => product.categoryId === params.categoryId)) {
        fail('conflict', 409, 'Not empty');
      }
      state().categories = state().categories.filter((category) => category.id !== params.categoryId);
    },
    listProducts: async (input) => {
      await wait(180);
      const query = input.query;
      const list = state().products.filter(
        (product) =>
          (query.archived === true ? product.archived : !product.archived) &&
          (query.categoryId === undefined || product.categoryId === query.categoryId),
      );
      return paged(list, { ...query, limit: query.limit ?? 100 });
    },
    createProduct: async ({ body }) => {
      await wait();
      const product = productFrom(body, undefined);
      state().products.push(product);
      return product;
    },
    getProduct: async ({ params }) => {
      await wait(120);
      return find(state().products, params.productId);
    },
    replaceProduct: async ({ params, body }) => {
      await wait();
      const previous = find(state().products, params.productId);
      const saved = replace(state().products, productFrom(body, previous));
      flowCatalogChoices(saved);
      return saved;
    },
    updateProduct: async ({ params, body }) => {
      await wait();
      const product = find(state().products, params.productId);
      const categoryId =
        body.categoryId !== undefined && isId('category', body.categoryId) ? body.categoryId : product.categoryId;
      return replace(state().products, {
        ...product,
        archived: body.archived ?? product.archived,
        categoryId,
        updatedAt: now(),
      });
    },
    listPurchasePrices: async ({ params }) => {
      await wait(120);
      return { items: state().purchasePrices.get(find(state().products, params.productId).id) ?? [] };
    },
    addPurchasePrice: async ({ params, body }) => {
      await wait();
      const product = find(state().products, params.productId);
      const entry: PurchasePrice = {
        id: newId('purchasePrice'),
        amountCents: cents(body.amountCents),
        from: body.from ?? now(),
        setBy: memberId('julia'),
      };
      state().purchasePrices.set(product.id, [entry, ...(state().purchasePrices.get(product.id) ?? [])]);
      replace(state().products, { ...product, purchasePriceCents: entry.amountCents });
      return entry;
    },
  },

  apiClients: {
    list: async () => {
      await wait(150);
      return { items: state().clients };
    },
    create: async ({ body }) => {
      await wait();
      const secretKey = newToken('secretKey', random);
      const client: ApiClient = {
        id: newId('apiClient'),
        name: body.name,
        publishableKey: newToken('publishableKey', random),
        secretKeyHint: secretKey.slice(-4),
        allowedOrigins: body.allowedOrigins,
        scopes: body.scopes.map((scope) =>
          scope.kind === 'orders'
            ? { kind: 'orders' as const }
            : {
                kind: 'menuEntries' as const,
                productIds: scope.productIds.filter((id): id is ProductId => isId('product', id)),
                fields: scope.fields,
              },
        ),
        createdAt: now(),
      };
      state().clients.push(client);
      return { client, secretKey };
    },
    get: async ({ params }) => {
      await wait(120);
      return find(state().clients, params.clientId);
    },
    update: async ({ params, body }) => {
      await wait();
      const client = find(state().clients, params.clientId);
      return replace(state().clients, {
        ...client,
        name: body.name ?? client.name,
        allowedOrigins: body.allowedOrigins ?? client.allowedOrigins,
        scopes:
          body.scopes === undefined
            ? client.scopes
            : body.scopes.map((scope) =>
                scope.kind === 'orders'
                  ? { kind: 'orders' as const }
                  : {
                      kind: 'menuEntries' as const,
                      productIds: scope.productIds.filter((id): id is ProductId => isId('product', id)),
                      fields: scope.fields,
                    },
              ),
      });
    },
    rotateKeys: async ({ params, body }) => {
      await wait();
      const client = find(state().clients, params.clientId);
      const secretKey = body.keys.includes('secret') ? newToken('secretKey', random) : undefined;
      const next = replace(state().clients, {
        ...client,
        ...(body.keys.includes('publishable') ? { publishableKey: newToken('publishableKey', random) } : {}),
        ...(secretKey === undefined ? {} : { secretKeyHint: secretKey.slice(-4) }),
        keysRotatedAt: now(),
      });
      return secretKey === undefined ? { client: next } : { client: next, secretKey };
    },
    listWebhookEndpoints: async ({ params }) => {
      await wait(120);
      return { items: state().endpoints.filter((endpoint) => endpoint.clientId === params.clientId) };
    },
    createWebhookEndpoint: async ({ params, body }) => {
      await wait();
      const clientId = find(state().clients, params.clientId).id;
      const endpoint: WebhookEndpoint = {
        id: newId('webhookEndpoint'),
        clientId,
        url: body.url,
        eventTypes: body.eventTypes,
        enabled: body.enabled ?? true,
        createdAt: now(),
      };
      state().endpoints.push(endpoint);
      return { endpoint, signingSecret: webhookSecret() };
    },
    updateWebhookEndpoint: async ({ params, body }) => {
      await wait();
      const endpoint = find(state().endpoints, params.endpointId);
      return replace(state().endpoints, { ...endpoint, ...body, enabled: body.enabled ?? endpoint.enabled });
    },
    deleteWebhookEndpoint: async ({ params }) => {
      await wait();
      state().endpoints = state().endpoints.filter((endpoint) => endpoint.id !== params.endpointId);
    },
    rotateWebhookSecret: async ({ params }) => {
      await wait();
      return { endpoint: find(state().endpoints, params.endpointId), signingSecret: webhookSecret() };
    },
    testWebhookEndpoint: async ({ params, body }) => {
      await wait(700);
      const endpointId: WebhookEndpointId = find(state().endpoints, params.endpointId).id;
      const delivery: WebhookDelivery = {
        id: newId('webhookDelivery'),
        messageId: newId('webhookMessage'),
        endpointId,
        type: 'order.placed',
        ...(isId('event', body.eventId) ? { eventId: body.eventId } : {}),
        attempt: 1,
        status: 'succeeded',
        responseStatus: 204,
        at: now(),
      };
      state().deliveries.unshift(delivery);
      return delivery;
    },
    listWebhookDeliveries: async ({ params, query }) => {
      await wait(150);
      return paged(
        state().deliveries.filter((delivery) => delivery.endpointId === params.endpointId),
        query,
      );
    },
  },

  audit: {
    list: async (input) => {
      await wait(200);
      const query = input.query;
      const list = state().audit.filter(
        (entry) =>
          (query.eventId === undefined || entry.eventId === query.eventId) &&
          (query.memberId === undefined ||
            (entry.actor.kind === 'member' && entry.actor.memberId === query.memberId)) &&
          (query.action === undefined || entry.action.startsWith(query.action)),
      );
      return paged(list, query);
    },
  },

  devices: {
    list: async (input) => {
      await wait(150);
      const eventId = input.query.eventId;
      const devices = [...state().rooms.values()].flatMap((item) => item.devices);
      return paged(
        devices.filter((device) => eventId === undefined || device.eventId === eventId),
        input.query,
      );
    },
    revoke: async ({ params }) => {
      await wait();
      for (const item of state().rooms.values()) {
        item.devices = item.devices.map((device: Device) =>
          device.id === params.deviceId ? { ...device, revokedAt: now() } : device,
        );
      }
    },
  },

  organization: {
    get: async () => {
      await wait(120);
      return state().organization ?? notFound();
    },
    update: async ({ body }) => {
      await wait();
      state().organization = { ...body };
      audited('organization.update');
      return state().organization ?? notFound();
    },
  },

  approvals: {
    create: async ({ body }) => {
      await wait(300);
      if (body.pin === '0000') fail('pinIncorrect', 403, 'Wrong PIN', { attemptsLeft: 3 });
      const approverId = isId('member', body.memberId) ? body.memberId : notFound();
      return {
        approval: newToken('approval', random),
        approverId,
        action: body.action,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  },
};
