import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { useAuthStatus } from '@/auth/session';
import { useReducedMotion } from '@/motion';
import { usePushNotifications } from '@/platform/push';

/** Everything behind sign-in. It registers for push and routes notification taps. */
export default function SignedInLayout(): ReactNode {
  const status = useAuthStatus();
  usePushNotifications(status === 'signedIn');
  // Under reduced motion, screens cross-fade instead of sliding (react-native-screens doesn't follow the setting).
  const reduced = useReducedMotion();
  return (
    <Stack screenOptions={{ headerShown: false, ...(reduced ? { animation: 'fade' } : {}) }}>
      <Stack.Screen name="events" />
      <Stack.Screen name="pin" options={{ animation: reduced ? 'fade' : 'slide_from_bottom' }} />
      <Stack.Screen name="[eventId]" options={{ animation: 'fade' }} />
      <Stack.Screen name="admin" />
    </Stack>
  );
}
