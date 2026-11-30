import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { useMe } from '@/auth/session';
import { useDeviceLayout } from '@/platform/layout';
import { useEventId } from '@/shell/event-context';

/**
 * Where an event opens: a station's shared tablet goes to its bar view; everyone else to «Nova». A personal tablet
 * gets the phone layout, centred, and can open the bar view from «Més».
 */
export default function EventIndex(): ReactNode {
  const eventId = useEventId();
  const layout = useDeviceLayout();
  const { me } = useMe();
  const shared = me?.device.kind === 'shared';
  return shared && layout === 'tablet' ? (
    <Redirect href={{ pathname: '/[eventId]/bar', params: { eventId } }} />
  ) : (
    <Redirect href={{ pathname: '/[eventId]/nova', params: { eventId } }} />
  );
}
