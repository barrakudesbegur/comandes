import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';

import { useTheme } from '@/theme';
import { Glyph, Text } from '@/ui';

import { s } from '../strings.ts';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

const IPHONE = Platform.OS === 'ios';

/**
 * Our own «How to Tap», where Apple's screens can't show (Android, and iOS before 18): choosing it at checkout, the
 * card or the phone at the top of the member's phone, the PIN and its accessibility options. On iPhone it's Apple's
 * approved copy from the Marketing Toolkit, with its legal notes, and no artwork: no custom illustration may depict Tap
 * to Pay on iPhone.
 */
export function EducationSteps(): ReactNode {
  const { colors } = useTheme();
  const steps = IPHONE ? s.tapSettings.stepsIphone : s.tapSettings.steps(TAP_TO_PAY_NAME);
  return (
    <View style={{ gap: 14 }}>
      {IPHONE ? null : (
        <View
          style={{
            alignSelf: 'center',
            width: 120,
            height: 120,
            borderRadius: 60,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primarySoft,
          }}
        >
          <Glyph name="tapToPay" size={72} color={colors.primary} />
        </View>
      )}
      {steps.map((step, index) => (
        <View key={step} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primary,
            }}
          >
            <Text variant="bodyStrong" color={colors.onPrimary}>
              {String(index + 1)}
            </Text>
          </View>
          <Text variant="lead" style={{ flex: 1 }}>
            {step}
          </Text>
        </View>
      ))}
      {IPHONE
        ? s.tapSettings.legalIphone.map((note) => (
            <Text key={note} variant="sub">
              {note}
            </Text>
          ))
        : null}
    </View>
  );
}
