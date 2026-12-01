import { Platform } from 'react-native';

import { tapToPayName } from './naming.ts';

/** What this platform calls Tap to Pay: «Tap to Pay a l’iPhone» on iPhone, «Tap to Pay» on Android (naming.ts). */
export const TAP_TO_PAY_NAME = tapToPayName(Platform.OS);
