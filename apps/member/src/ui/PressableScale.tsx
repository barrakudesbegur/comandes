import { useState, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressScale } from '@/motion';
import { haptics, type HapticKind } from '@/platform/haptics';
import { useTheme } from '@/theme';

import { stateProps } from './a11y-state.ts';

export interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  /** The look: background, radius, padding. It scales under the finger. */
  readonly style?: StyleProp<ViewStyle>;
  /** Layout around it: flex, margins, alignment. It doesn't scale. */
  readonly containerStyle?: StyleProp<ViewStyle>;
  /** The haptic on press. `false` for none (the screen plays its own, e.g. success once the action is done). */
  readonly haptic?: HapticKind | false;
  readonly scaleTo?: number;
  readonly children: ReactNode;
}

/**
 * The base of every tappable surface: a Pressable whose content springs down while pressed, plays a haptic, and on
 * the web shows the focus ring for keyboard users. Disabled presses do nothing and play nothing.
 */
export function PressableScale({
  style,
  containerStyle,
  haptic = 'selection',
  scaleTo,
  onPress,
  onPressIn,
  onPressOut,
  onFocus,
  onBlur,
  disabled,
  accessibilityState,
  children,
  ...rest
}: PressableScaleProps): ReactNode {
  const theme = useTheme();
  const press = usePressScale(scaleTo);
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled === true;
  const role = rest.accessibilityRole ?? rest.role ?? 'button';
  return (
    <Pressable
      accessibilityRole="button"
      {...rest}
      disabled={isDisabled}
      {...stateProps(role, { ...accessibilityState, disabled: isDisabled })}
      // One ring: the browser's own (a blue box on the web) never shows; ours does, for keyboard users (below).
      style={[containerStyle, { outlineStyle: 'solid', outlineWidth: 0 }]}
      onPressIn={(event: GestureResponderEvent) => {
        press.onPressIn();
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        press.onPressOut();
        onPressOut?.(event);
      }}
      onPress={(event: GestureResponderEvent) => {
        if (haptic !== false) haptics.play(haptic);
        onPress?.(event);
      }}
      onFocus={(event) => {
        // The ring is for keyboard users: the browser's :focus-visible says whether this focus came from a key.
        const target: unknown = event.target;
        if (Platform.OS === 'web' && target instanceof Element) setFocused(target.matches(':focus-visible'));
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
    >
      <Animated.View
        style={[
          style,
          press.style,
          focused
            ? { outlineColor: theme.colors.focus, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 3 }
            : null,
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}
