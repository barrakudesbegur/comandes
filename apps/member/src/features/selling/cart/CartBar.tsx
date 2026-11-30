import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, SlideInDown, SlideOutDown } from 'react-native-reanimated';

import { formatEur, type Cents } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { springs, useBump } from '@/motion';
import { useTheme } from '@/theme';
import { Glyph, PressableScale, Text } from '@/ui';

import { AnimatedAmount } from '../parts/AnimatedAmount.tsx';
import { s } from '../strings.ts';

const enter = SlideInDown.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(0.8)
  .reduceMotion(ReduceMotion.System);
const leave = SlideOutDown.duration(160).reduceMotion(ReduceMotion.System);

export interface CartBarProps {
  readonly count: number;
  readonly totalCents: Cents;
  readonly onPress: () => void;
  /** Default «Continuar». */
  readonly label?: string;
  /** Where it floats: the caller positions it (absolute, above the tab bar on a phone). */
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * The cart bar (`.pa-cartbar`): a grape pill with the count, «Continuar», the total and a round arrow. It slides up
 * when the first product goes in, bumps on every add, and its total rolls to the new amount.
 */
export function CartBar({ count, totalCents, onPress, label = s.cart.continue, style }: CartBarProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const bump = useBump(count, 0.06);
  return (
    <Animated.View entering={enter} exiting={leave} style={style}>
      <Animated.View style={bump}>
        <PressableScale
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={s.cart.label(count, formatEur(totalCents))}
          style={{
            // It grows and wraps with large text rather than cutting it off.
            minHeight: 58,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            paddingVertical: 10,
            paddingLeft: 22,
            paddingRight: 10,
            borderRadius: theme.radii.pill,
            backgroundColor: colors.primary,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          <Text variant="name" size={16} color={colors.onPrimary} numberOfLines={2} style={{ flexShrink: 1 }}>
            {s.cart.count(count)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
            <Text variant="name" size={16} color={colors.onPrimary}>
              {label}
            </Text>
            <AnimatedAmount cents={totalCents} size={20} color={colors.onPrimary} />
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.onPrimary,
              }}
            >
              <Glyph name="arrowRight" color={colors.primary} size={20} />
            </View>
          </View>
        </PressableScale>
      </Animated.View>
    </Animated.View>
  );
}
