import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';

import { stateProps } from './a11y-state.ts';
import { Text } from './Text.tsx';

export interface Segment<V extends string> {
  readonly value: V;
  readonly label: string;
}

export interface SegmentedControlProps<V extends string> {
  readonly segments: readonly Segment<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly accessibilityLabel: string;
}

/** Two to four exclusive options on a grey track, with a white thumb that springs to the picked one. */
export function SegmentedControl<V extends string>({
  segments,
  value,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps<V>): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    segments.findIndex((segment) => segment.value === value),
  );
  const segmentWidth = segments.length === 0 ? 0 : (width - 8) / segments.length;
  const offset = useSharedValue(0);

  useEffect(() => {
    offset.set(withSpring(index * segmentWidth, springs.snappy));
  }, [index, segmentWidth, offset]);

  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      style={{ flexDirection: 'row', padding: 4, borderRadius: 999, backgroundColor: colors.surface2, minHeight: 52 }}
    >
      {width > 0 ? (
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 4,
              bottom: 4,
              left: 4,
              width: segmentWidth,
              borderRadius: 999,
              backgroundColor: colors.surface,
              boxShadow: boxShadow(theme.shadows.small),
            },
            thumb,
          ]}
        />
      ) : null}
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <Pressable
            key={segment.value}
            accessibilityRole="radio"
            {...stateProps('radio', { checked: selected })}
            accessibilityLabel={segment.label}
            onPress={() => {
              if (selected) return;
              haptics.selection();
              onChange(segment.value);
            }}
            style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 }}
          >
            <Text variant="bodyStrong" color={selected ? colors.text : colors.text2} align="center" numberOfLines={2}>
              {segment.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
