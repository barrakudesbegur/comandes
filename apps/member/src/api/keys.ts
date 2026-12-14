import type { LIVE_RESOURCES } from '@comandes/contract';
import type { EventId, OrderId } from '@comandes/domain';

/**
 * Query keys, one factory per resource. Everything about one event sits under `['event', eventId]`, so leaving an
 * event (or signing out) can drop it in one call: `queryClient.removeQueries({ queryKey: keys.event.all(id) })`.
 *
 * Add a resource here before querying it; never write a key inline.
 */
export type LiveResource = (typeof LIVE_RESOURCES)[number];

export interface OrderListFilters {
  readonly mine?: boolean;
  readonly tableId?: string;
  readonly stationId?: string;
}

export const keys = {
  authConfig: () => ['auth', 'config'] as const,
  me: () => ['me'] as const,
  event: {
    all: (eventId: EventId) => ['event', eventId] as const,
    /** The event as members see it (settings, managers, status). */
    detail: (eventId: EventId) => ['event', eventId, 'detail'] as const,
    menu: (eventId: EventId) => ['event', eventId, 'menu'] as const,
    tables: (eventId: EventId) => ['event', eventId, 'tables'] as const,
    roster: (eventId: EventId) => ['event', eventId, 'roster'] as const,
    /** The event's stock items (the Nestea cans), kept live by the socket (`stock_item.updated`). */
    stockItems: (eventId: EventId) => ['event', eventId, 'stock-items'] as const,
    /** The event's collaborators (the DJ, the band), with what they were given, kept live by the socket. */
    collaborators: (eventId: EventId) => ['event', eventId, 'collaborators'] as const,
    /** Where the live socket got to: the last `seq` applied to this cache. Persisted with it, so they agree. */
    liveCursor: (eventId: EventId) => ['event', eventId, 'live-cursor'] as const,
    /** «Fet al teu nom»: what was done in my name on shared devices at this event (`GET /me/activity`). */
    activity: (eventId: EventId) => ['event', eventId, 'activity'] as const,
    /** The manager tools' menu entries (`GET …/menu/entries`), patched by the socket's `menu.entry_*`. */
    menuEntries: (eventId: EventId) => ['event', eventId, 'menu-entries'] as const,
    /** The event's customers, for blocking one (`GET …/customers`), refetched on the socket's `changed`. */
    customers: (eventId: EventId) => ['event', eventId, 'customers'] as const,
    /** Live metrics: refetched a moment after orders change (live-apply.ts › `refreshSoon`). */
    metrics: (eventId: EventId) => ['event', eventId, 'metrics'] as const,
    /** A resource the socket only says changed (`changed`), refetched on demand. */
    resource: (eventId: EventId, resource: LiveResource) => ['event', eventId, 'resource', resource] as const,
  },
  orders: {
    all: (eventId: EventId) => ['event', eventId, 'orders'] as const,
    /** The open orders (placed and ready), kept live by the socket. Lists filter it on the device. */
    open: (eventId: EventId) => ['event', eventId, 'orders', 'open'] as const,
    detail: (eventId: EventId, orderId: OrderId) => ['event', eventId, 'orders', 'detail', orderId] as const,
    /** Orders handed over that still owe money: they stay on Comandes until someone charges them. */
    owing: (eventId: EventId) => ['event', eventId, 'orders', 'owing'] as const,
    /** The managers' placed and ready orders (closing, attaching card payments): refetched as orders change. */
    forManagers: (eventId: EventId) => ['event', eventId, 'orders', 'w9-open'] as const,
    /**
     * A list the server filters. With no filters, every order of the event («Tancades», «Cobrades», «Cercar»): kept
     * live by the socket, and caught up by what changed since `listSync` (every-order.ts).
     */
    list: (eventId: EventId, filters: OrderListFilters) => ['event', eventId, 'orders', 'list', filters] as const,
    /**
     * How far the every-order list's fetches got (every-order.ts › ListSync). Under the list's own key, so a mutation's
     * snapshot of the list (`takeSnapshot` matches by prefix) holds it too, and a rollback puts both back together.
     */
    listSync: (eventId: EventId) => ['event', eventId, 'orders', 'list', {}, 'sync'] as const,
  },
} as const;
