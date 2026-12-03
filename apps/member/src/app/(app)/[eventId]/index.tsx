import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { useMe } from '@/auth/session';
import { useEventId } from '@/shell/event-context';

/**
 * Where an event opens: a station's shared device goes to its bar view, whatever its size (a spare phone can stand in
 * for a dead tablet: the bar view fits a phone, and it's where the name picker is); everyone else to «Nova». Anyone
 * can open the bar view on their own phone or tablet from the profile.
 */
export default function EventIndex(): ReactNode {
  const eventId = useEventId();
  const { me } = useMe();
  const shared = me?.device.kind === 'shared';
  return shared ? (
    <Redirect href={{ pathname: '/[eventId]/bar', params: { eventId } }} />
  ) : (
    <Redirect href={{ pathname: '/[eventId]/nova', params: { eventId } }} />
  );
}
