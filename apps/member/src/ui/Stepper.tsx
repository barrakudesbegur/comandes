import type { ReactNode } from 'react';
import { View } from 'react-native';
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

/** − 2 +: a quantity, with 48 px round buttons (the product sheet's «Quantitat»). The number bumps on +. */
export function Stepper({ value, onChange, min = 1, max = 99, accessibilityLabel }: StepperProps): ReactNode {
  const bump = useBump(value, 0.18);
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min, max, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment') onChange(Math.min(max, value + 1));
        if (event.nativeEvent.actionName === 'decrement') onChange(Math.max(min, value - 1));
      }}
    >
      <IconButton
        glyph="minus"
        size={48}
        accessibilityLabel={t.common.less}
        disabled={value <= min}
        onPress={() => {
          onChange(Math.max(min, value - 1));
        }}
      />
      <Animated.View style={[{ minWidth: 28, alignItems: 'center' }, bump]}>
        <Text variant="amount" size={30}>
          {String(value)}
        </Text>
      </Animated.View>
      <IconButton
        glyph="plus"
        size={48}
        accessibilityLabel={t.common.more}
        disabled={value >= max}
        onPress={() => {
          onChange(Math.min(max, value + 1));
        }}
      />
    </View>
  );
}
