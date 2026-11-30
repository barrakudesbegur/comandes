import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';

import type {
  ActivityEntry as ActivityEntrySchema,
  Assignments as AssignmentsSchema,
  CashBox as CashBoxSchema,
  RosterMember as RosterMemberSchema,
  VenueMap as VenueMapSchema,
} from '@comandes/contract';
import type { EventId } from '@comandes/domain';

import { api, keys, toApiError, type Order } from '@/api';

/**
 * The orders feature's queries (ARCHITECTURE.md › Data), beside the shared ones in @/api (`openOrdersQuery`,
 * `orderQuery`). The ones the live socket only says changed (assigned tables, the venue map, cash boxes) use
 * `keys.event.resource`, so a `changed` message refetches them.
 */
export type RosterMember = z.output<typeof RosterMemberSchema>;
export type Assignments = z.output<typeof AssignmentsSchema>;
export type VenueMap = z.output<typeof VenueMapSchema>;
export type CashBox = z.output<typeof CashBoxSchema>;
export type ActivityEntry = z.output<typeof ActivityEntrySchema>;

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toApiError(error);
  }
}

/** Who can work at the event: names for «Feta per Laia», «La porta Pau», and the managers who can approve. */
export const rosterQuery = (eventId: EventId) =>
  queryOptions<readonly RosterMember[]>({
    queryKey: keys.event.roster(eventId),
    queryFn: () => call(async () => (await api.events.getRoster({ params: { eventId } })).members),
    staleTime: 5 * 60_000,
  });

export const assignmentsQuery = (eventId: EventId) =>
  queryOptions<Assignments>({
    queryKey: keys.event.resource(eventId, 'assignments'),
    queryFn: () => call(() => api.venue.getAssignments({ params: { eventId } })),
    staleTime: 60_000,
  });

export const venueMapQuery = (eventId: EventId) =>
  queryOptions<VenueMap>({
    queryKey: keys.event.resource(eventId, 'venueMap'),
    queryFn: () => call(async () => (await api.venue.getMap({ params: { eventId } })).body),
    staleTime: 10 * 60_000,
  });

/** My cash box (a manager sees every box; the list is filtered on the device). */
export const cashBoxesQuery = (eventId: EventId) =>
  queryOptions<readonly CashBox[]>({
    queryKey: keys.event.resource(eventId, 'cashBoxes'),
    queryFn: () => call(async () => (await api.cash.listBoxes({ params: { eventId } })).items),
  });

/** «Fet al teu nom»: the latest actions done in my name on shared devices at this event. */
export const activityQuery = (eventId: EventId) =>
  queryOptions<readonly ActivityEntry[]>({
    queryKey: keys.event.activity(eventId),
    queryFn: () => call(async () => (await api.me.listActivity({ query: { eventId, limit: 50 } })).items),
  });

/**
 * Orders handed over that still owe money. Not in the socket's open list (it holds placed and ready only), so this
 * list is fetched, and the Comandes screen keeps it up to date from the socket's `order.upserted`.
 */
export const owingOrdersQuery = (eventId: EventId) =>
  queryOptions<readonly Order[]>({
    queryKey: keys.orders.owing(eventId),
    queryFn: () =>
      call(
        async () =>
          (
            await api.orders.list({
              params: { eventId },
              query: { status: 'handedOver', paymentState: ['unpaid', 'partlyPaid'], limit: 200 },
            })
          ).items,
      ),
  });
