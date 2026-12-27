import { useEffect } from 'react';

import type { EventId } from '@comandes/domain';

import { keys, queryClient } from '@/api';
import { useMe } from '@/auth/session';
import { useActingIdle } from '@/features/bar/idle-watch';
import { restoreActingMember } from '@/features/bar/stores';

/**
 * A shared device acts in the picked member's name on every request, reads included (`Comandes-Acting-Member`). The
 * pick is stored on the device; this puts it back into the API client for any screen of the event, not only the bar
 * view: a manager tool or an order opened straight by its URL reads in that member's name too. Whatever failed before
 * it was back (a read a shared device can't make without a member) is fetched again.
 */
export function useRestoredActingMember(eventId: EventId): void {
  const { me } = useMe();
  const kind = me?.device.kind;
  useActingIdle(eventId, kind === 'shared');
  useEffect(() => {
    if (kind === undefined) return;
    const acting = restoreActingMember(eventId, kind === 'shared');
    if (acting === undefined) return;
    void queryClient.invalidateQueries({
      queryKey: keys.event.all(eventId),
      predicate: (query) => query.state.status === 'error',
    });
  }, [eventId, kind]);
}
