import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { EventId } from '@comandes/contract';
import type { EventId as EventIdValue } from '@comandes/domain';

import { useLiveConnection } from '@/api';
import { TapToPayIntro } from '@/features/selling/tap-to-pay/TapToPayIntro';
// W6: Stripe Terminal for the whole event (warm-up at launch; the charge sheet is on several screens).
import { TapToPayProvider } from '@/features/selling/tap-to-pay/TapToPayProvider';
import { useReducedMotion } from '@/motion';
import { useStaleNotices } from '@/platform/notices';
import { useRestoredActingMember } from '@/shell/acting-member';
import { EventProvider } from '@/shell/event-context';

/**
 * One event's screens. The id in the URL is checked (a bad link goes back to the picker); the event's live socket
 * stays open while any of its screens is, a shared device's picked member is put back into the API client, and
 * notices about orders that need nothing more clear themselves.
 */
export default function EventLayout(): ReactNode {
  const params = useLocalSearchParams<{ eventId: string }>();
  // Under reduced motion, screens cross-fade instead of sliding (react-native-screens doesn't follow the setting).
  const reduced = useReducedMotion();
  const parsed = EventId.safeParse(params.eventId);
  if (!parsed.success) return <Redirect href={{ pathname: '/events', params: { pick: '1' } }} />;
  return (
    <EventProvider eventId={parsed.data}>
      <LiveEvent eventId={parsed.data} />
      <TapToPayProvider eventId={parsed.data}>
        <Stack screenOptions={{ headerShown: false, ...(reduced ? { animation: 'fade' } : {}) }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="bar" options={{ animation: 'fade' }} />
          {/* Pushed over the tabs: each has a back button, the iOS edge swipe, and Android's back (screens.md › Going back). */}
          <Stack.Screen name="profile" />
          <Stack.Screen name="manage" />
          <Stack.Screen name="metrics" />
          <Stack.Screen name="tap-to-pay" />
          <Stack.Screen name="bar/enrol" />
          {/* «Cercar comandes» over the bar view, and an order's detail over either (plan-order-finder.md). */}
          <Stack.Screen name="cercar" />
          {/* An order's detail over the bar view, so a tablet can charge, remove a line, reject or cancel (ADR 0010). */}
          <Stack.Screen name="order/[orderId]" />
        </Stack>
        {/* Tap to Pay on iPhone's announcement, once per device (Apple's review guide, 3.3). */}
        <TapToPayIntro />
      </TapToPayProvider>
    </EventProvider>
  );
}

function LiveEvent({ eventId }: { readonly eventId: EventIdValue }): null {
  useLiveConnection(eventId);
  useRestoredActingMember(eventId);
  useStaleNotices(eventId);
  return null;
}
