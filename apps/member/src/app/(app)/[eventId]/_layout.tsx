import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { EventId } from '@comandes/contract';
import type { EventId as EventIdValue } from '@comandes/domain';

import { useLiveConnection } from '@/api';
import { EventProvider } from '@/shell/event-context';

/**
 * One event's screens. The id in the URL is checked (a bad link goes back to the picker); the event's live socket
 * stays open while any of its screens is.
 */
export default function EventLayout(): ReactNode {
  const params = useLocalSearchParams<{ eventId: string }>();
  const parsed = EventId.safeParse(params.eventId);
  if (!parsed.success) return <Redirect href={{ pathname: '/events', params: { pick: '1' } }} />;
  return (
    <EventProvider eventId={parsed.data}>
      <LiveEvent eventId={parsed.data} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="bar" options={{ animation: 'fade' }} />
        <Stack.Screen name="manage" />
        <Stack.Screen name="metrics" />
      </Stack>
    </EventProvider>
  );
}

function LiveEvent({ eventId }: { readonly eventId: EventIdValue }): null {
  useLiveConnection(eventId);
  return null;
}
