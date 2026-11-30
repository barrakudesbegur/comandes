import { queryOptions } from '@tanstack/react-query';

import type { EventId } from '@comandes/domain';

import { api, keys, toApiError } from '@/api';

import type { RosterMember, Station } from './types.ts';

/**
 * The bar view's reads beyond the shared ones in `@/api` (the open orders, the event, the menu, `GET /me`). Each
 * keeps the API's response shape in the cache, so another screen reading the same key gets the same data:
 * - the stations, under the key the live socket refreshes on `changed: stations`;
 * - the roster, for the name picker and the PIN pad's managers.
 */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toApiError(error);
  }
}

export const stationsQuery = (eventId: EventId) =>
  queryOptions<{ readonly items: readonly Station[] }, Error, readonly Station[]>({
    queryKey: keys.event.resource(eventId, 'stations'),
    queryFn: () => call(() => api.stations.list({ params: { eventId } })),
    select: (data) => data.items,
    staleTime: 5 * 60_000,
  });

export const rosterQuery = (eventId: EventId) =>
  queryOptions<{ readonly members: readonly RosterMember[] }, Error, readonly RosterMember[]>({
    queryKey: keys.event.roster(eventId),
    queryFn: () => call(() => api.events.getRoster({ params: { eventId } })),
    select: (data) =>
      [...data.members].sort((a, b) => a.shortName.localeCompare(b.shortName, 'ca', { sensitivity: 'base' })),
    staleTime: 60_000,
  });
