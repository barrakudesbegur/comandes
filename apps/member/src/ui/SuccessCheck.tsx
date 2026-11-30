import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { boxShadow, type Colors } from '@comandes/theme';

import { springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** The tick's path length in its 24-unit box, for the draw-on. */
const CHECK_LENGTH = 20;

/** The confetti around it (`.pa-cf-*` in Main): position, size, turn and colour. */
const confetti: readonly {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly rotate: number;
  readonly color: keyof Colors;
}[] = [
  { left: 18, top: 10, width: 14, height: 14, rotate: 0, color: 'ageWarn' },
  { left: 164, top: 22, width: 22, height: 9, rotate: 28, color: 'count' },
  { left: 6, top: 134, width: 20, height: 8, rotate: -24, color: 'primary' },
  { left: 159, top: 139, width: 11, height: 11, rotate: 0, color: 'infoText' },
  { left: 96, top: 0, width: 8, height: 8, rotate: 0, color: 'okStrong' },
];

export interface SuccessCheckProps {
  /** The circle's diameter (116 in the mockup's "Fet!" screen). */
  readonly size?: number;
  readonly confetti?: boolean;
  /** Plays the success haptic when it appears. Default on. */
  readonly haptic?: boolean;
}

/**
 * The success mark (`.pa-done`): a green disc that springs in with a soft halo, its tick drawing on, and a few
 * confetti bits popping around it. With reduced motion it's simply there.
 */
export function SuccessCheck({
  size = 116,
  confetti: withConfetti = true,
  haptic = true,
}: SuccessCheckProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);
  const scale = size / 116;

  useEffect(() => {
    if (haptic) haptics.success();
    if (!reduced) progress.set(withDelay(120, withTiming(1, { duration: 260, reduceMotion: ReduceMotion.System })));
  }, [haptic, progress, reduced]);

  const tick = useAnimatedProps(() => ({ strokeDashoffset: CHECK_LENGTH * (1 - progress.get()) }));
  const pop = ZoomIn.springify()
    .duration(springs.bouncy.duration)
    .dampingRatio(springs.bouncy.dampingRatio)
    .reduceMotion(ReduceMotion.System);

  return (
    <View
      aria-hidden
      style={{ width: 200 * scale, height: 156 * scale, alignItems: 'center', justifyContent: 'center' }}
    >
      {withConfetti
        ? confetti.map((bit, index) => (
            <Animated.View
              key={`${bit.color}-${String(bit.left)}`}
              entering={pop.delay(160 + index * 40)}
              style={{
                position: 'absolute',
                left: bit.left * scale,
                top: bit.top * scale,
                width: bit.width * scale,
                height: bit.height * scale,
                borderRadius: 999,
                backgroundColor: colors[bit.color],
                transform: [{ rotate: `${String(bit.rotate)}deg` }],
              }}
            />
          ))
        : null}
      <Animated.View
        entering={pop}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.okStrong,
          boxShadow: `0px 0px 0px ${String(Math.round(12 * scale))}px ${colors.okBg}, ${boxShadow(theme.shadows.card)}`,
        }}
      >
        <Svg width={size * 0.53} height={size * 0.53} viewBox="0 0 24 24" fill="none">
          <AnimatedPath
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke={colors.onOkStrong}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={CHECK_LENGTH}
            animatedProps={tick}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}
