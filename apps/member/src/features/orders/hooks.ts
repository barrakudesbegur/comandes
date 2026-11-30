import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { MemberId, OrderId } from '@comandes/domain';

import { getActingMember, openOrdersQuery, orderQuery, type Order } from '@/api';
import { useMe } from '@/auth/session';
import { useCurrentEvent, useEventId } from '@/shell/event-context';

import type { Viewer } from './model.ts';
import { assignmentsQuery, rosterQuery, type RosterMember } from './queries.ts';

/** Who is looking: the member acting (the picked one on a shared device), whether a manager, whether shared. */
export function useViewer(): Viewer {
  const { me } = useMe();
  const event = useCurrentEvent();
  const shared = me?.device.kind === 'shared';
  return {
    memberId: shared ? getActingMember() : me?.member.id,
    manager: event.manager,
    shared,
  };
}

/** Members by id, for «Feta per Laia», «La porta Pau». */
export function useRoster(): {
  readonly members: readonly RosterMember[];
  readonly name: (memberId: MemberId | undefined) => string | undefined;
} {
  const eventId = useEventId();
  const members = useQuery(rosterQuery(eventId)).data ?? [];
  return {
    members,
    name: (memberId) =>
      memberId === undefined ? undefined : members.find((member) => member.id === memberId)?.shortName,
  };
}

export function useAssignments() {
  const eventId = useEventId();
  return useQuery(assignmentsQuery(eventId)).data?.assignments ?? [];
}

/** The open orders (placed and ready), live from the member socket. */
export function useOpenOrders(): {
  readonly orders: readonly Order[];
  readonly loading: boolean;
  readonly failed: boolean;
} {
  const eventId = useEventId();
  const query = useQuery(openOrdersQuery(eventId));
  return { orders: query.data ?? [], loading: query.isPending, failed: query.isError && query.data === undefined };
}

/**
 * One order, live: its detail (with history), shown at once from the open list while the detail loads. It stays after
 * the order closes (a handover moves it out of the open list, not out of its detail).
 */
export function useOrder(orderId: OrderId) {
  const eventId = useEventId();
  const open = useQuery(openOrdersQuery(eventId)).data;
  const fallback = open?.find((order) => order.id === orderId);
  const query = useQuery({
    ...orderQuery(eventId, orderId),
    ...(fallback === undefined ? {} : { placeholderData: fallback }),
  });
  return { order: query.data, loading: query.isPending && fallback === undefined, error: query.error };
}

/** A clock for «llesta fa 3 min», ticking every half minute. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}
