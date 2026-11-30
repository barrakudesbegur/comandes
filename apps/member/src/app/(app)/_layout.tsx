import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { useAuthStatus } from '@/auth/session';
import { usePushNotifications } from '@/platform/push';

/** Everything behind sign-in. It registers for push and routes notification taps. */
export default function SignedInLayout(): ReactNode {
  const status = useAuthStatus();
  usePushNotifications(status === 'signedIn');
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="events" />
      <Stack.Screen name="pin" options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="[eventId]" options={{ animation: 'fade' }} />
      <Stack.Screen name="admin" />
    </Stack>
  );
}
