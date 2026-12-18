import { useEffect, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Glyph, stateProps, type GlyphName } from '@/ui';

import { s } from '../strings.ts';
import type { MenuLayout } from './menu-layout.ts';

const SEGMENT = 42;
const INSET = 3;

const SEGMENTS: readonly { readonly value: MenuLayout; readonly glyph: GlyphName; readonly label: string }[] = [
  { value: 'cards', glyph: 'layoutCards', label: s.menu.layoutCards },
  { value: 'board', glyph: 'layoutBoard', label: s.menu.layoutBoard },
  { value: 'drawings', glyph: 'layoutGrid', label: s.menu.layoutDrawings },
];

/**
 * The menu's layout toggle: three icons on a grey track, the picked one on a white thumb that
 * springs across. A tap on the other plays the selection tick and switches; the app never switches by itself.
 */
export function LayoutToggle({
  value,
  onChange,
  style,
}: {
  readonly value: MenuLayout;
  readonly onChange: (layout: MenuLayout) => void;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const index = Math.max(
    0,
    SEGMENTS.findIndex((segment) => segment.value === value),
  );
  const offset = useSharedValue(index * SEGMENT);
  useEffect(() => {
    offset.set(withSpring(index * SEGMENT, springs.snappy));
  }, [index, offset]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={s.menu.layout}
      style={[
        { flexDirection: 'row', padding: INSET, borderRadius: 999, backgroundColor: colors.surface2, flexShrink: 0 },
        style,
      ]}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            top: INSET,
            left: INSET,
            width: SEGMENT,
            height: SEGMENT,
            borderRadius: SEGMENT / 2,
            backgroundColor: colors.surface,
            boxShadow: boxShadow(theme.shadows.small),
          },
          thumb,
        ]}
      />
      {SEGMENTS.map((segment) => {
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
            style={{ width: SEGMENT, height: SEGMENT, alignItems: 'center', justifyContent: 'center' }}
          >
            <Glyph name={segment.glyph} color={selected ? colors.text : colors.text2} size={20} />
          </Pressable>
        );
      })}
    </View>
  );
}
