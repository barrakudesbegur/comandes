import { useEffect, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { boxShadow } from '@comandes/theme';

import { springs, usePressScale } from '@/motion';
import { haptics } from '@/platform/haptics';
import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { useTheme } from '@/theme';

import { stateProps } from './a11y-state.ts';
import { Glyph, type GlyphName } from './Glyph.tsx';
import { Badge } from './Pill.tsx';
import { Text } from './Text.tsx';

/**
 * Tab bar "B" (design/theme/README.md › Navigation): a floating rounded white bar with three tabs, «Comandes», a
 * raised grape "+" in the middle for «Nova», and «Per portar», with count badges in `--count`. The profile isn't a
 * tab: it's the avatar at the top right of each tab's header. The tabs layout passes it the navigator's state; this
 * file only draws.
 */
export interface TabItem {
  readonly key: string;
  readonly label: string;
  readonly glyph: GlyphName;
  readonly focused: boolean;
  readonly badge?: number;
  /** The raised "+" in the middle. */
  readonly primary?: boolean;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly onLongPress?: () => void;
}

/** The bar's height above the safe area, and how much of the screen it covers: screens pad their content by this. */
export const TAB_BAR_HEIGHT = 64;
export const TAB_BAR_CLEARANCE = 112;

function Tab({ item }: { readonly item: TabItem }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const dot = useSharedValue(item.focused ? 1 : 0);
  const press = usePressScale(item.primary === true ? 0.92 : 0.94);
  useEffect(() => {
    dot.set(withSpring(item.focused ? 1 : 0, springs.snappy));
  }, [item.focused, dot]);
  const dotStyle = useAnimatedStyle(() => ({ transform: [{ scale: dot.get() }], opacity: dot.get() }));
  const color = item.focused ? colors.primary : colors.text3;
  return (
    <Pressable
      accessibilityRole="tab"
      {...stateProps('tab', { selected: item.focused })}
      accessibilityLabel={item.accessibilityLabel}
      // The label is capped at 1.3×; with the largest text sizes, a long press shows it big (iOS).
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={item.label}
      onPress={() => {
        haptics.selection();
        item.onPress();
      }}
      {...(item.onLongPress === undefined ? {} : { onLongPress: item.onLongPress })}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      // The raised "+" is drawn 24 px above the bar: taps there count too.
      {...(item.primary === true ? { hitSlop: { top: 24 } } : {})}
      style={{ flex: 1, height: TAB_BAR_HEIGHT, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 10 }}
    >
      {item.primary === true ? (
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: -24,
              width: 70,
              height: 70,
              borderRadius: 35,
              borderWidth: 6,
              borderColor: colors.surface,
              backgroundColor: colors.primary,
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: boxShadow(theme.shadows.card),
            },
            press.style,
          ]}
        >
          <Glyph name={item.glyph} color={colors.onPrimary} size={28} />
        </Animated.View>
      ) : (
        <Animated.View style={[{ width: 24, height: 24, marginBottom: 3 }, press.style]}>
          <Glyph name={item.glyph} color={color} size={24} />
          {item.badge === undefined ? null : (
            <Badge count={item.badge} style={{ position: 'absolute', top: -7, left: 14 }} />
          )}
        </Animated.View>
      )}
      <Text
        variant={item.focused ? 'label' : 'caption'}
        size={12}
        color={color}
        maxFontSizeMultiplier={1.3}
        style={{ lineHeight: 15 }}
        numberOfLines={1}
      >
        {item.label}
      </Text>
      <Animated.View
        style={[
          { position: 'absolute', bottom: 3, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.primary },
          dotStyle,
        ]}
      />
    </Pressable>
  );
}

export function TabBar({ items }: { readonly items: readonly TabItem[] }): ReactNode {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingBottom: Math.max(12, insets.bottom),
        alignItems: 'center',
      }}
    >
      <View
        // iOS calls a bar of tabs a tab bar (VoiceOver then says «tab 2 of 5»); Android and the web, a tab list.
        accessibilityRole={Platform.OS === 'ios' ? 'tabbar' : 'tablist'}
        style={{
          width: '100%',
          maxWidth: PHONE_CONTENT_MAX_WIDTH,
          paddingHorizontal: 12,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            height: TAB_BAR_HEIGHT,
            borderRadius: theme.radii.card,
            backgroundColor: theme.colors.surface,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          {items.map((item) => (
            <Tab key={item.key} item={item} />
          ))}
        </View>
      </View>
    </View>
  );
}
