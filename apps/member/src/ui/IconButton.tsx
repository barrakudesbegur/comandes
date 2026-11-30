import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import { boxShadow } from '@comandes/theme';

import type { HapticKind } from '@/platform/haptics';
import { useTheme } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { PressableScale } from './PressableScale.tsx';

export type IconButtonVariant = 'soft' | 'plain' | 'primary' | 'tint' | 'ghost';

export interface IconButtonProps {
  readonly glyph: GlyphName;
  /** Required: an icon alone says nothing to a screen reader. */
  readonly accessibilityLabel: string;
  readonly onPress?: () => void;
  readonly variant?: IconButtonVariant;
  /** The circle's diameter. 44 is the smallest tap target. */
  readonly size?: 44 | 48 | 56;
  /** For a glyph drawn on a dark surface (the toast's close button). */
  readonly color?: string;
  readonly disabled?: boolean;
  readonly haptic?: HapticKind | false;
  readonly style?: StyleProp<ViewStyle>;
}

/** A round button with one glyph: close, back, the stepper's − and +. */
export function IconButton({
  glyph,
  accessibilityLabel,
  onPress,
  variant = 'soft',
  size = 44,
  color,
  disabled = false,
  haptic = 'selection',
  style,
}: IconButtonProps): ReactNode {
  const { colors, shadows } = useTheme();
  const look = {
    soft: { background: colors.surface2, foreground: colors.text, shadow: undefined },
    plain: { background: colors.surface, foreground: colors.text, shadow: boxShadow(shadows.small) },
    primary: { background: colors.primary, foreground: colors.onPrimary, shadow: boxShadow(shadows.card) },
    tint: { background: colors.primarySoft, foreground: colors.primary, shadow: undefined },
    ghost: { background: 'transparent', foreground: colors.text, shadow: undefined },
  }[variant];
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      haptic={haptic}
      accessibilityLabel={accessibilityLabel}
      hitSlop={size < 48 ? 4 : 0}
      containerStyle={style}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: look.background,
        boxShadow: look.shadow,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Glyph name={glyph} color={color ?? look.foreground} size={Math.round(size * 0.42)} />
    </PressableScale>
  );
}
