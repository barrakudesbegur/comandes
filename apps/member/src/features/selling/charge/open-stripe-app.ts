import * as Device from 'expo-device';
import { Linking, Platform } from 'react-native';

import { stripeAppStoreUrls, type StripeAppPlatform } from './stripe-app.ts';

/**
 * Where Stripe's Terminal app can run (stripe-app.ts): an iPhone (the App Store lists it for iPhone only) or an
 * Android phone. Not the web, not an iPad or an Android tablet, the bar's shared screens.
 */
function stripeAppPlatform(): StripeAppPlatform | undefined {
  if (Platform.OS === 'ios') return Platform.isPad ? undefined : 'ios';
  if (Platform.OS === 'android') return Device.deviceType === Device.DeviceType.TABLET ? undefined : 'android';
  return undefined;
}

export const STRIPE_APP_PLATFORM = stripeAppPlatform();

/**
 * Opens the app's store page, which offers «Obre» when it's installed. Each URL in turn: the store app's own scheme,
 * then the web address. False when none opened (no store on the phone).
 */
export async function openStripeApp(): Promise<boolean> {
  if (STRIPE_APP_PLATFORM === undefined) return false;
  for (const url of stripeAppStoreUrls(STRIPE_APP_PLATFORM)) {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      // No app takes this URL: try the next one.
    }
  }
  return false;
}
