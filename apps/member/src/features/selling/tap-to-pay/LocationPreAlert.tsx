import type { ReactNode } from 'react';
import { View } from 'react-native';

import { WizardStepContent } from '@/ui';

import locationArt from '../../../../assets/setup/location.svg';
import { s } from '../strings.ts';

/**
 * The setup wizard's location step (TapToPayIntro.tsx), in the charge sheet: for a member who skipped the setup, the
 * Tap to Pay press says why first, then iOS asks (Apple's review guide, Onboarding: permissions explained with a
 * pre-alert screen). The sheet's footer carries its one button, «Continuar», and nothing else leads away (Apple's
 * HIG › Privacy).
 */
export function LocationPreAlert(): ReactNode {
  return (
    <View style={{ gap: 12, paddingTop: 8 }}>
      <WizardStepContent
        step={{ art: locationArt, title: s.setup.location.title, body: s.setup.location.body }}
        artSize={150}
      />
    </View>
  );
}
