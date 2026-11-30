import { useQuery } from '@tanstack/react-query';
import { createContext, use, type ReactNode } from 'react';

import type { EventId } from '@comandes/domain';

import { eventQuery, meQuery, type Event, type MeEvent } from '@/api';
import { t } from '@/strings';

/**
 * The event a screen belongs to. The `[eventId]` layout provides it, so any screen or component inside can read the
 * id without threading it through props, and the header can say which event it is.
 */
interface EventScope {
  readonly eventId: EventId;
}

const EventContext = createContext<EventScope | null>(null);

export function EventProvider({
  eventId,
  children,
}: {
  readonly eventId: EventId;
  readonly children: ReactNode;
}): ReactNode {
  return <EventContext value={{ eventId }}>{children}</EventContext>;
}

/** The current event's id, or undefined outside an event (sign-in, the event picker, admin). */
export function useOptionalEventId(): EventId | undefined {
  return use(EventContext)?.eventId;
}

export function useEventId(): EventId {
  const scope = use(EventContext);
  if (scope === null) throw new Error('useEventId needs to be inside an event: (app)/[eventId]');
  return scope.eventId;
}

export interface CurrentEvent {
  readonly id: EventId;
  readonly name: string | undefined;
  readonly status: MeEvent['status'] | undefined;
  /** Whether I'm a manager of this event (or an admin). */
  readonly manager: boolean;
  readonly detail: Event | undefined;
}

/**
 * What's known about the current event: its name and status from `GET /me` (cached, so it's there at once), its
 * settings from the live socket's snapshot, and whether I manage it.
 */
export function useCurrentEvent(): CurrentEvent {
  const eventId = useEventId();
  const me = useQuery(meQuery());
  const detail = useQuery(eventQuery(eventId));
  const mine = me.data?.events.find((event) => event.id === eventId);
  return {
    id: eventId,
    name: detail.data?.name ?? mine?.name,
    status: detail.data?.status ?? mine?.status,
    manager: mine?.manager === true || me.data?.member.admin === true,
    detail: detail.data,
  };
}

/** The line above a screen's title inside an event: «Quina Musical 2026 · Oberta». */
export function useEventEyebrow(): string | undefined {
  const event = useCurrentEvent();
  if (event.name === undefined) return undefined;
  return event.status === undefined ? event.name : t.events.eyebrow(event.name, t.events.status[event.status]);
}
