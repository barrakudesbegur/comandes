import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { useAuthStatus } from '@/auth/session';
import { iphoneOffersTapToPay } from '@/features/selling/tap-to-pay/device';
import { useReducedMotion } from '@/motion';
import { usePushNotifications } from '@/platform/push';
import { asksForPushAtSignIn } from '@/platform/push-ask';

/** Everything behind sign-in. It registers for push and routes notification taps. */
/** On a Tap to Pay iPhone the Tap to Pay setup asks for notifications, after its pre-alert; sign-in doesn't. */
const ASK_PUSH_AT_SIGN_IN = asksForPushAtSignIn(Platform.OS, iphoneOffersTapToPay());

export default function SignedInLayout(): ReactNode {
  const status = useAuthStatus();
  usePushNotifications(status === 'signedIn', ASK_PUSH_AT_SIGN_IN);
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
