import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { LocationStatus } from './intro.ts';

/**
 * The location permission Stripe's SDK needs for every card payment on iPhone, through the app's local Expo module
 * (apps/member/modules/tap-to-pay-education). Left to the SDK, iOS asked for it after the PIN of the first payment
 * (1 Dec, filming for Apple's review); Apple's guide wants system permissions explained first and asked "well in
 * advance of the checkout flow". So the Tap to Pay setup wizard asks for it (TapToPayIntro, also from the settings), after
 * a step saying why.
 *
 * Android asks through Stripe's own helper when it connects (TapToPayProvider.native.tsx), with its rationale.
 * Builds whose module predates these functions answer `undefined` and never ask.
 */
interface LocationModule {
  locationStatus?: () => Promise<unknown>;
  requestLocation?: () => Promise<unknown>;
}

const module = Platform.OS === 'ios' ? requireOptionalNativeModule<LocationModule>('TapToPayEducation') : null;

/** iOS's answer so far, without asking. Undefined where the app doesn't ask (Android, web, an older build). */
export async function locationStatus(): Promise<LocationStatus | undefined> {
  const read = module?.locationStatus;
  if (read === undefined) return undefined;
  try {
    return LocationStatus.catch('denied').parse(await read());
  } catch {
    return undefined;
  }
}

/** Asks iOS for location while in use, if it was never asked. Never throws: Stripe's SDK asks again if it must. */
export async function askLocationPermission(): Promise<void> {
  const request = module?.requestLocation;
  if (request === undefined) return;
  try {
    await request();
  } catch {
    // The member can still allow it in the phone's settings; a payment says so (tap-errors.ts › location).
  }
}
