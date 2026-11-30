import { queryOptions } from '@tanstack/react-query';

import type { EventId } from '@comandes/domain';

import {
  keys,
  toApiError,
  type Category,
  type Collaborator,
  type Event,
  type MenuEntry,
  type Order,
  type StockItem,
} from '@/api';

import { backend } from './backend.ts';
import type {
  ApiClient,
  Assignments,
  AuditEntry,
  CashBox,
  Customer,
  Device,
  Invitation,
  KnownMember,
  Member,
  Metrics,
  Organization,
  PriceChange,
  Product,
  PurchasePrice,
  Report,
  RosterMember,
  Station,
  UnmatchedPayment,
  VenueMap,
  WebhookDelivery,
  WebhookEndpoint,
} from './types.ts';

/**
 * The queries of the manager tools, admin and metrics (W9). Everything of one event sits under `['event', id]`, and
 * the resources the live socket announces as `changed` use `keys.event.resource`, so they refetch by themselves.
 * Admin data spans events, so it sits under `['admin']` and `['catalog']`.
 */
export const w9Keys = {
  entries: (eventId: EventId) => ['event', eventId, 'menu-entries'] as const,
  priceHistory: (eventId: EventId, entryId: string) => ['event', eventId, 'menu-entries', entryId, 'prices'] as const,
  stockItems: (eventId: EventId) => keys.event.stockItems(eventId),
  collaborators: (eventId: EventId) => keys.event.collaborators(eventId),
  stations: (eventId: EventId) => keys.event.resource(eventId, 'stations'),
  venueMap: (eventId: EventId) => keys.event.resource(eventId, 'venueMap'),
  assignments: (eventId: EventId) => keys.event.resource(eventId, 'assignments'),
  cashBoxes: (eventId: EventId) => keys.event.resource(eventId, 'cashBoxes'),
  unmatched: (eventId: EventId) => keys.event.resource(eventId, 'unmatchedPayments'),
  devices: (eventId: EventId) => keys.event.resource(eventId, 'devices'),
  roster: (eventId: EventId) => keys.event.roster(eventId),
  knownMembers: (eventId: EventId) => ['event', eventId, 'known-members'] as const,
  customers: (eventId: EventId) => ['event', eventId, 'customers'] as const,
  metrics: (eventId: EventId) => ['event', eventId, 'metrics'] as const,
  report: (eventId: EventId) => ['event', eventId, 'report'] as const,
  /** Placed and ready orders, for closing the event and attaching card payments. */
  openOrders: (eventId: EventId) => ['event', eventId, 'orders', 'w9-open'] as const,
  events: () => ['admin', 'events'] as const,
  members: () => ['admin', 'members'] as const,
  invitations: (eventId?: EventId) => ['admin', 'invitations', eventId ?? 'all'] as const,
  categories: () => ['catalog', 'categories'] as const,
  products: (archived: boolean) => ['catalog', 'products', archived ? 'archived' : 'current'] as const,
  product: (productId: string) => ['catalog', 'product', productId] as const,
  purchasePrices: (productId: string) => ['catalog', 'product', productId, 'purchase-prices'] as const,
  apiClients: () => ['admin', 'api-clients'] as const,
  endpoints: (clientId: string) => ['admin', 'api-clients', clientId, 'endpoints'] as const,
  deliveries: (clientId: string, endpointId: string) =>
    ['admin', 'api-clients', clientId, 'endpoints', endpointId, 'deliveries'] as const,
  audit: (filters: AuditFilters) => ['admin', 'audit', filters] as const,
  allDevices: () => ['admin', 'devices'] as const,
  organization: () => ['organization'] as const,
} as const;

export interface AuditFilters {
  readonly eventId?: EventId;
  readonly memberId?: string;
  readonly action?: string;
}

/** Runs a call, its failures as `ApiError`s. `@/api` already checks every answer strictly against the contract. */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toApiError(error);
  }
}

/** Every page of a cursor-paginated list, concatenated (W9's lists are small: tens of members, a few hundred rows). */
async function pages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ readonly items: T[]; readonly nextCursor?: string }>,
  maxPages = 10,
): Promise<T[]> {
  return call(async () => {
    const all: T[] = [];
    let cursor: string | undefined;
    for (let index = 0; index < maxPages; index += 1) {
      const result = await fetchPage(cursor);
      all.push(...result.items);
      if (result.nextCursor === undefined) break;
      cursor = result.nextCursor;
    }
    return all;
  });
}

const cursorOf = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

// One event --------------------------------------------------------------------------------------------------------

/** The event with its settings and managers (the same key the live socket writes). */
export const eventSettingsQuery = (eventId: EventId) =>
  queryOptions<Event>({
    queryKey: keys.event.detail(eventId),
    queryFn: () => call(() => backend.events.getSettings({ params: { eventId } })),
  });

/** Every menu entry, hidden ones included, in display order: the menu editor. */
export const menuEntriesQuery = (eventId: EventId) =>
  queryOptions<MenuEntry[]>({
    queryKey: w9Keys.entries(eventId),
    queryFn: () => call(async () => (await backend.menu.listEntries({ params: { eventId } })).items),
    staleTime: 10_000,
  });

export const priceHistoryQuery = (eventId: EventId, entryId: MenuEntry['id']) =>
  queryOptions<PriceChange[]>({
    queryKey: w9Keys.priceHistory(eventId, entryId),
    queryFn: () => call(async () => (await backend.menu.listPriceHistory({ params: { eventId, entryId } })).items),
  });

/** The event's stock items, by name. The live socket keeps them (`stock_item.updated`), so this is the fallback. */
export const stockItemsQuery = (eventId: EventId) =>
  queryOptions<StockItem[]>({
    queryKey: w9Keys.stockItems(eventId),
    queryFn: () => call(async () => (await backend.stock.list({ params: { eventId } })).items),
    staleTime: 30_000,
  });

/**
 * The event's collaborators, by name, with what each was given. The live socket keeps them (`collaborator.updated`,
 * also when a give-away moves `used`), so this is the fallback.
 */
export const collaboratorsQuery = (eventId: EventId) =>
  queryOptions<Collaborator[]>({
    queryKey: w9Keys.collaborators(eventId),
    queryFn: () => call(async () => (await backend.collaborators.list({ params: { eventId } })).items),
    staleTime: 30_000,
  });

export const stationsQuery = (eventId: EventId) =>
  queryOptions<Station[]>({
    queryKey: w9Keys.stations(eventId),
    queryFn: () => call(async () => (await backend.stations.list({ params: { eventId } })).items),
    staleTime: 60_000,
  });

export const venueMapQuery = (eventId: EventId) =>
  queryOptions<VenueMap>({
    queryKey: w9Keys.venueMap(eventId),
    queryFn: () => call(async () => (await backend.venue.getMap({ params: { eventId } })).body),
    staleTime: 30_000,
  });

export const assignmentsQuery = (eventId: EventId) =>
  queryOptions<Assignments>({
    queryKey: w9Keys.assignments(eventId),
    queryFn: () => call(() => backend.venue.getAssignments({ params: { eventId } })),
  });

export const rosterQuery = (eventId: EventId) =>
  queryOptions<RosterMember[]>({
    queryKey: w9Keys.roster(eventId),
    queryFn: () => call(async () => (await backend.events.getRoster({ params: { eventId } })).members),
    staleTime: 60_000,
  });

/** Everyone comandes knows, for the member picker (managers and admins only). */
export const knownMembersQuery = (eventId: EventId) =>
  queryOptions<KnownMember[]>({
    queryKey: w9Keys.knownMembers(eventId),
    queryFn: () => call(async () => (await backend.events.listKnownMembers({ params: { eventId } })).members),
    staleTime: 60_000,
  });

export const customersQuery = (eventId: EventId) =>
  queryOptions<Customer[]>({
    queryKey: w9Keys.customers(eventId),
    queryFn: () =>
      pages((cursor) => backend.customers.list({ params: { eventId }, query: { limit: 200, ...cursorOf(cursor) } })),
  });

export const cashBoxesQuery = (eventId: EventId) =>
  queryOptions<CashBox[]>({
    queryKey: w9Keys.cashBoxes(eventId),
    queryFn: () => call(async () => (await backend.cash.listBoxes({ params: { eventId } })).items),
  });

export const unmatchedPaymentsQuery = (eventId: EventId) =>
  queryOptions<UnmatchedPayment[]>({
    queryKey: w9Keys.unmatched(eventId),
    queryFn: () => call(async () => (await backend.payments.listUnmatched({ params: { eventId } })).items),
  });

export const eventDevicesQuery = (eventId: EventId) =>
  queryOptions<Device[]>({
    queryKey: w9Keys.devices(eventId),
    queryFn: () => pages((cursor) => backend.devices.list({ query: { eventId, limit: 100, ...cursorOf(cursor) } })),
  });

export const openOrdersForManagerQuery = (eventId: EventId) =>
  queryOptions<Order[]>({
    queryKey: w9Keys.openOrders(eventId),
    queryFn: () =>
      pages((cursor) =>
        backend.orders.list({
          params: { eventId },
          query: { status: ['placed', 'ready'], limit: 200, ...cursorOf(cursor) },
        }),
      ),
  });

/** Live figures: refreshed every 20 s while the screen is open. */
export const metricsQuery = (eventId: EventId) =>
  queryOptions<Metrics>({
    queryKey: w9Keys.metrics(eventId),
    queryFn: () => call(() => backend.reports.getMetrics({ params: { eventId } })),
    refetchInterval: 20_000,
  });

export const reportQuery = (eventId: EventId) =>
  queryOptions<Report>({
    queryKey: w9Keys.report(eventId),
    queryFn: () => call(() => backend.reports.getReport({ params: { eventId } })),
  });

// Across events ----------------------------------------------------------------------------------------------------

export const eventsQuery = () =>
  queryOptions<Event[]>({
    queryKey: w9Keys.events(),
    queryFn: () => pages((cursor) => backend.events.list({ query: { limit: 100, ...cursorOf(cursor) } })),
  });

export const membersQuery = () =>
  queryOptions<Member[]>({
    queryKey: w9Keys.members(),
    queryFn: () => pages((cursor) => backend.members.list({ query: { limit: 200, ...cursorOf(cursor) } })),
  });

export const invitationsQuery = (eventId?: EventId) =>
  queryOptions<Invitation[]>({
    queryKey: w9Keys.invitations(eventId),
    queryFn: () =>
      pages((cursor) =>
        backend.invitations.list({
          query: { limit: 100, ...(eventId === undefined ? {} : { eventId }), ...cursorOf(cursor) },
        }),
      ),
  });

export const categoriesQuery = () =>
  queryOptions<Category[]>({
    queryKey: w9Keys.categories(),
    queryFn: () => call(async () => (await backend.catalog.listCategories()).categories),
    staleTime: 5 * 60_000,
  });

export const productsQuery = (archived = false) =>
  queryOptions<Product[]>({
    queryKey: w9Keys.products(archived),
    queryFn: () =>
      pages((cursor) => backend.catalog.listProducts({ query: { archived, limit: 200, ...cursorOf(cursor) } })),
    staleTime: 60_000,
  });

export const productQuery = (productId: Product['id']) =>
  queryOptions<Product>({
    queryKey: w9Keys.product(productId),
    queryFn: () => call(() => backend.catalog.getProduct({ params: { productId } })),
  });

export const purchasePricesQuery = (productId: Product['id']) =>
  queryOptions<PurchasePrice[]>({
    queryKey: w9Keys.purchasePrices(productId),
    queryFn: () => call(async () => (await backend.catalog.listPurchasePrices({ params: { productId } })).items),
  });

export const apiClientsQuery = () =>
  queryOptions<ApiClient[]>({
    queryKey: w9Keys.apiClients(),
    queryFn: () => call(async () => (await backend.apiClients.list()).items),
  });

export const webhookEndpointsQuery = (clientId: ApiClient['id']) =>
  queryOptions<WebhookEndpoint[]>({
    queryKey: w9Keys.endpoints(clientId),
    queryFn: () => call(async () => (await backend.apiClients.listWebhookEndpoints({ params: { clientId } })).items),
  });

export const webhookDeliveriesQuery = (clientId: ApiClient['id'], endpointId: WebhookEndpoint['id']) =>
  queryOptions<WebhookDelivery[]>({
    queryKey: w9Keys.deliveries(clientId, endpointId),
    queryFn: () =>
      call(
        async () =>
          (await backend.apiClients.listWebhookDeliveries({ params: { clientId, endpointId }, query: { limit: 30 } }))
            .items,
      ),
  });

export const auditQuery = (filters: AuditFilters) =>
  queryOptions<AuditEntry[]>({
    queryKey: w9Keys.audit(filters),
    queryFn: () =>
      pages(
        (cursor) =>
          backend.audit.list({
            query: {
              limit: 100,
              ...(filters.eventId === undefined ? {} : { eventId: filters.eventId }),
              ...(filters.memberId === undefined ? {} : { memberId: filters.memberId }),
              ...(filters.action === undefined || filters.action === '' ? {} : { action: filters.action }),
              ...cursorOf(cursor),
            },
          }),
        3,
      ),
  });

/** The organization (who sells). `notFound` until an admin fills it in: that reads as `null` here. */
export const organizationQuery = () =>
  queryOptions<Organization | null>({
    queryKey: w9Keys.organization(),
    queryFn: async () => {
      try {
        return await call(() => backend.organization.get());
      } catch (error) {
        const failure = toApiError(error);
        if (failure.is('notFound')) return null;
        throw failure;
      }
    },
  });
