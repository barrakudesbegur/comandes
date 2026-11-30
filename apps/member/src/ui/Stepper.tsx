import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useBump } from '@/motion';
import { t } from '@/strings';

import { IconButton } from './IconButton.tsx';
import { Text } from './Text.tsx';

export interface StepperProps {
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  /** What's being counted, for screen readers («Quantitat»). */
  readonly accessibilityLabel: string;
}

/**
 * − 2 +: a quantity, with 48 px round buttons (the product sheet's «Quantitat»). The number bumps on +.
 *
 * VoiceOver and TalkBack get one adjustable control, «Quantitat, 2», changed by swiping up or down (the buttons are
 * hidden from them, so nothing is read twice). The web gets a labelled group: two buttons that say what they change,
 * and the number, read out when it changes.
 */
export function Stepper({ value, onChange, min = 1, max = 99, accessibilityLabel }: StepperProps): ReactNode {
  const bump = useBump(value, 0.18);
  const step = (delta: number): void => {
    onChange(Math.min(max, Math.max(min, value + delta)));
  };
  const web = Platform.OS === 'web';
  // On native the buttons are inside the adjustable control; Android would still reach them, so they're hidden there.
  const hidden = web ? {} : { importantForAccessibility: 'no-hide-descendants' as const };
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}
      {...(web
        ? { role: 'group' as const, 'aria-label': accessibilityLabel }
        : {
            accessible: true,
            accessibilityRole: 'adjustable' as const,
            accessibilityLabel,
            // Without `text`, VoiceOver reads min/max/now as a percentage.
            accessibilityValue: { min, max, now: value, text: String(value) },
            accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
            onAccessibilityAction: (event: { readonly nativeEvent: { readonly actionName: string } }) => {
              if (event.nativeEvent.actionName === 'increment') step(1);
              if (event.nativeEvent.actionName === 'decrement') step(-1);
            },
          })}
    >
      <View {...hidden}>
        <IconButton
          glyph="minus"
          size={48}
          accessibilityLabel={t.stepper.less(accessibilityLabel)}
          disabled={value <= min}
          onPress={() => {
            step(-1);
          }}
        />
      </View>
      <Animated.View style={[{ minWidth: 28, alignItems: 'center' }, bump]}>
        <Text variant="amount" size={30} {...(web ? { accessibilityLiveRegion: 'polite' as const } : {})}>
          {String(value)}
        </Text>
      </Animated.View>
      <View {...hidden}>
        <IconButton
          glyph="plus"
          size={48}
          accessibilityLabel={t.stepper.more(accessibilityLabel)}
          disabled={value >= max}
          onPress={() => {
            step(1);
          }}
        />
      </View>
    </View>
  );
}
