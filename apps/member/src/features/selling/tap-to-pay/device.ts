import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { z } from 'zod';

import { iphoneCanTapToPay } from './naming.ts';

const BuildSwitch = z.union([z.boolean(), z.object({ ios: z.boolean(), android: z.boolean() })]).catch(false);

/**
 * Whether this is an iPhone build with Tap to Pay on iPhone (app.config.ts › extra.tapToPay) on a model that can take
 * it (1.1). Then the Tap to Pay setup asks for notifications after its pre-alert, so sign-in doesn't (platform/push.ts).
 */
export function iphoneOffersTapToPay(): boolean {
  if (Platform.OS !== 'ios') return false;
  const flag = BuildSwitch.parse(Constants.expoConfig?.extra?.['tapToPay']);
  const inBuild = typeof flag === 'boolean' ? flag : flag.ios;
  return inBuild && iphoneCanTapToPay(Device.modelId) !== false;
}
