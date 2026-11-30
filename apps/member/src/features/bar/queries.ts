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

// These keys are shared with the manager tools and the orders screens, which keep the lists themselves (not the
// response objects), so the cache holds one shape whichever screen fetched it first.
export const stationsQuery = (eventId: EventId) =>
  queryOptions<readonly Station[]>({
    queryKey: keys.event.resource(eventId, 'stations'),
    queryFn: () => call(async () => (await api.stations.list({ params: { eventId } })).items),
    staleTime: 5 * 60_000,
  });

export const rosterQuery = (eventId: EventId) =>
  queryOptions<readonly RosterMember[]>({
    queryKey: keys.event.roster(eventId),
    queryFn: () => call(async () => (await api.events.getRoster({ params: { eventId } })).members),
    select: (members) =>
      [...members].sort((a, b) => a.shortName.localeCompare(b.shortName, 'ca', { sensitivity: 'base' })),
    staleTime: 60_000,
  });
