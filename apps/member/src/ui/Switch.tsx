import { useEffect, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { stateProps } from './a11y-state.ts';
import { Text } from './Text.tsx';

const TRACK_WIDTH = 52;
const TRACK_HEIGHT = 32;
const KNOB = 22;
const INSET = 5;

/** The mockups' switch (`.sw`): a 52 × 32 track; off is outlined grey, on is grape with the knob to the right. */
export function SwitchTrack({ value }: { readonly value: boolean }): ReactNode {
  const { colors } = useTheme();
  const offset = useSharedValue(value ? TRACK_WIDTH - KNOB - INSET * 2 : 0);
  useEffect(() => {
    offset.set(withSpring(value ? TRACK_WIDTH - KNOB - INSET * 2 : 0, springs.snappy));
  }, [offset, value]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  return (
    <View
      aria-hidden
      style={{
        width: TRACK_WIDTH,
        height: TRACK_HEIGHT,
        borderRadius: 999,
        backgroundColor: value ? colors.primary : colors.surface2,
        borderWidth: value ? 0 : 2,
        borderColor: colors.text3,
        justifyContent: 'center',
        paddingHorizontal: value ? INSET : INSET - 2,
      }}
    >
      <Animated.View
        style={[
          {
            width: KNOB,
            height: KNOB,
            borderRadius: KNOB / 2,
            backgroundColor: value ? colors.onPrimary : colors.text3,
          },
          knob,
        ]}
      />
    </View>
  );
}

export interface SwitchRowProps {
  readonly label: string;
  readonly hint?: string;
  readonly value: boolean;
  /** Called with the new value. Screens that confirm first («Amagar Cervesa als clients?») ask inside it. */
  readonly onChange: (value: boolean) => void;
  /** «Sí» / «No» next to the track, as in the mockups. Off by default. */
  readonly showWord?: boolean;
  readonly leading?: ReactNode;
  readonly disabled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

/** A whole row that toggles (`.swrow`): the label and a hint on the left, the switch on the right. 60 px tall. */
export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  showWord = false,
  leading,
  disabled = false,
  style,
}: SwitchRowProps): ReactNode {
  return (
    <Pressable
      accessibilityRole="switch"
      {...stateProps('switch', { checked: value, disabled })}
      accessibilityLabel={label}
      {...(hint === undefined ? {} : { accessibilityHint: hint })}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onChange(!value);
      }}
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 6 },
        disabled ? { opacity: 0.45 } : null,
        style,
      ]}
    >
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text variant="bodyStrong">{label}</Text>
        {hint === undefined ? null : <Text variant="sub">{hint}</Text>}
      </View>
      {showWord ? (
        <Text variant="label" tone="secondary">
          {value ? t.common.yes : t.common.no}
        </Text>
      ) : null}
      <SwitchTrack value={value} />
    </Pressable>
  );
}
