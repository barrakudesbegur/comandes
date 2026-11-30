import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { boxShadow } from '@comandes/theme';

import type { IconKey } from '@/art/icons';
import type { HapticKind } from '@/platform/haptics';
import { cardColor, useTheme, type CardTone } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { Icon } from './Icon.tsx';
import type { StickerSource } from './illustration.ts';
import { PressableScale } from './PressableScale.tsx';
import { Sticker } from './Sticker.tsx';
import { Text } from './Text.tsx';

export interface ChipProps {
  readonly label: string;
  readonly onPress?: () => void;
  /** The picked one turns grape, like the main action. */
  readonly selected?: boolean;
  /** `soft`: grey, flat (picks inside a sheet). `plain`: white, raised (filters, categories). */
  readonly variant?: 'plain' | 'soft';
  /** A category's token icon in a coloured disc (the menu's category chips). */
  readonly icon?: { readonly name: IconKey | { readonly url: string }; readonly tone?: CardTone };
  /** A small sticker before the label (variant and option picks at the counter). */
  readonly sticker?: StickerSource;
  readonly glyph?: GlyphName;
  /** `text`: Nunito, wraps (a long line name to pick). Default: Bricolage, one line. */
  readonly font?: 'display' | 'text';
  readonly size?: 'md' | 'lg';
  readonly disabled?: boolean;
  readonly haptic?: HapticKind | false;
  readonly accessibilityLabel?: string;
  /**
   * What it is to screen readers. `button` (default): announced as selected when picked. `radio`: one of a group's
   * exclusive options (inside a `role="radiogroup"` with a label), announced as checked. `tab`: a tab in a tab list.
   */
  readonly role?: 'button' | 'radio' | 'tab';
  readonly style?: StyleProp<ViewStyle>;
}

/** A pill to pick or filter with (`.pa-chip`). Its pressed state is announced as selected (or checked, as a radio). */
export function Chip({
  label,
  onPress,
  selected = false,
  variant = 'plain',
  icon,
  sticker,
  glyph,
  font = 'display',
  size = 'md',
  disabled = false,
  haptic = 'selection',
  accessibilityLabel,
  role = 'button',
  style,
}: ChipProps): ReactNode {
  const theme = useTheme();
  const { colors, shadows } = theme;
  const background = selected ? colors.primary : variant === 'soft' ? colors.surface2 : colors.surface;
  const foreground = selected ? colors.onPrimary : colors.text;
  const shadow = selected ? boxShadow(shadows.card) : variant === 'soft' ? undefined : boxShadow(shadows.small);
  const hasLead = icon !== undefined || sticker !== undefined;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      haptic={haptic}
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={role === 'radio' ? { checked: selected } : { selected }}
      containerStyle={style}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.space.sm,
        minHeight: size === 'lg' ? 48 : theme.sizes.touchTarget,
        minWidth: theme.sizes.touchTarget,
        paddingLeft: hasLead ? 7 : font === 'text' ? 16 : 18,
        paddingRight: font === 'text' ? 16 : 18,
        paddingVertical: font === 'text' ? 8 : 0,
        borderRadius: theme.radii.pill,
        backgroundColor: background,
        boxShadow: shadow,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {icon === undefined ? null : (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: icon.tone === undefined ? 'transparent' : cardColor(colors, icon.tone),
          }}
        >
          <Icon name={icon.name} size={21} />
        </View>
      )}
      {sticker === undefined ? null : <Sticker source={sticker} size={28} shadow={false} />}
      {glyph === undefined ? null : <Glyph name={glyph} color={foreground} size={18} />}
      <Text
        variant={font === 'text' ? 'bodyStrong' : 'name'}
        size={font === 'text' ? 15 : size === 'lg' ? 16 : 15}
        color={foreground}
        // Two lines before it's cut, so «Recollida» survives the largest text sizes.
        numberOfLines={font === 'text' ? 3 : 2}
      >
        {label}
      </Text>
    </PressableScale>
  );
}
