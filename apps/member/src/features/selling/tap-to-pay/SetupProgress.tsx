import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { springs } from '@/motion';
import { useTheme } from '@/theme';
import { Text } from '@/ui';

import { s } from '../strings.ts';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

/**
 * Apple's review guide, 3.9.1: while the phone is being set up for Tap to Pay, say it isn't ready yet, with the
 * SDK's configuration progress as a bar when it's known (a spinner until then). Used at first setup (the
 * announcement, the settings) and whenever a payment waits for it (the charge sheet, 5.7).
 */
export function SetupProgress({
  percent,
  align = 'center',
  label: showLabel = true,
  heading = true,
}: {
  /** 0–100, or undefined while the SDK hasn't said. */
  readonly percent: number | undefined;
  readonly align?: 'center' | 'left';
  /** The «Configurant el mòbil… 45 %» line under the bar. Off where a button already says it (the setup wizard). */
  readonly label?: boolean;
  /** The «… encara no està a punt» line over the bar. Off where a title already says it (the charge sheet's 5.7). */
  readonly heading?: boolean;
}): ReactNode {
  const { colors } = useTheme();
  const fill = useSharedValue(percent ?? 0);
  useEffect(() => {
    fill.value = withSpring(percent ?? 0, springs.gentle);
  }, [fill, percent]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${String(fill.value)}%` }));
  const label = percent === undefined ? s.tap.notReadyHint : s.tap.configuring(percent);
  return (
    <View style={{ gap: 8, alignSelf: 'stretch', alignItems: align === 'center' ? 'center' : 'flex-start' }}>
      {heading ? (
        <Text variant="bodyStrong" align={align}>
          {s.tap.notReady(TAP_TO_PAY_NAME)}
        </Text>
      ) : null}
      {percent === undefined ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={s.tap.notReady(TAP_TO_PAY_NAME)}
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          style={{ alignSelf: 'stretch', height: 10, borderRadius: 999, backgroundColor: colors.surface2 }}
        >
          <Animated.View style={[{ height: 10, borderRadius: 999, backgroundColor: colors.primary }, fillStyle]} />
        </View>
      )}
      {showLabel ? (
        <Text variant="sub" align={align} accessibilityLiveRegion="polite">
          {label}
        </Text>
      ) : null}
    </View>
  );
}
