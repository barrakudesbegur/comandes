import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';

import { formatEur, type Cents } from '@comandes/domain';

import { springs, useBump } from '@/motion';
import { Text } from '@/ui';

const roll = FadeInDown.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(springs.snappy.dampingRatio)
  .reduceMotion(ReduceMotion.System);

/**
 * An amount that rolls to its new value: the new figure slides in and the whole thing bumps when it goes up, so a
 * member sees the total change without reading it. With reduced motion it simply changes.
 */
export function AnimatedAmount({
  cents,
  size = 20,
  color,
}: {
  readonly cents: Cents;
  readonly size?: number;
  readonly color?: string;
}): ReactNode {
  const bump = useBump(cents, 0.12);
  const label = formatEur(cents);
  return (
    <Animated.View style={bump}>
      <View style={{ overflow: 'hidden' }}>
        <Animated.View key={label} entering={roll}>
          <Text variant="amount" size={size} {...(color === undefined ? {} : { color })} numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
