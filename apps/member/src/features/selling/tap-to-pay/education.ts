import { requireOptionalNativeModule } from 'expo';
import { z } from 'zod';

/**
 * Apple's «How to Tap» screens (ProximityReaderDiscovery, iOS 18+), through the app's local Expo module
 * (apps/member/modules/tap-to-pay-education). Apple requires them before review and from the settings later. The
 * module is iOS only; elsewhere, or on older iOS, the app shows its own steps (TapToPaySettings › Steps).
 */
interface EducationModule {
  isAvailable: () => boolean;
  presentHowToTap: () => Promise<boolean>;
}

const module = requireOptionalNativeModule<EducationModule>('TapToPayEducation');

export function canShowAppleEducation(): boolean {
  try {
    return module?.isAvailable() === true;
  } catch {
    return false;
  }
}

/** Shows Apple's screens. False when they can't show here. */
export async function showAppleEducation(): Promise<boolean> {
  if (module === null || !canShowAppleEducation()) return false;
  try {
    return z
      .boolean()
      .catch(false)
      .parse(await module.presentHowToTap());
  } catch {
    return false;
  }
}
