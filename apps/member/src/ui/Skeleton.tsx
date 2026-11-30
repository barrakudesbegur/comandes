import { useEffect, type ReactNode } from 'react';
import { View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/theme';

export interface SkeletonProps {
  readonly width?: DimensionValue;
  readonly height: number;
  readonly radius?: number;
  readonly style?: StyleProp<ViewStyle>;
}

/** A placeholder shape while something loads. It breathes slowly; with reduced motion it stays still. */
export function Skeleton({ width = '100%', height, radius = 14, style }: SkeletonProps): ReactNode {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    opacity.set(withRepeat(withTiming(0.45, { duration: 800, reduceMotion: ReduceMotion.System }), -1, true));
  }, [opacity, reduced]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      aria-hidden
      style={[{ width, height, borderRadius: radius, backgroundColor: colors.surface2 }, animated, style]}
    />
  );
}

/** A card-shaped skeleton with a few text lines, for lists of orders or menu cards. */
export function SkeletonCard({ lines = 2, height }: { readonly lines?: number; readonly height?: number }): ReactNode {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel={undefined}
      style={{
        padding: 16,
        gap: 10,
        borderRadius: theme.radii.card,
        backgroundColor: theme.colors.surface,
        minHeight: height,
      }}
    >
      <Skeleton height={22} width="45%" />
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} height={14} width={index === lines - 1 ? '60%' : '90%'} />
      ))}
    </View>
  );
}
