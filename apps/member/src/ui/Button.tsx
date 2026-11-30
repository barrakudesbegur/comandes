import type { ReactNode } from 'react';
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';

import { boxShadow } from '@comandes/theme';

import type { HapticKind } from '@/platform/haptics';
import { makeStyles, useTheme, type AppTheme } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { PressableScale } from './PressableScale.tsx';
import { Text } from './Text.tsx';

/**
 * Pills (design/theme/README.md › Shape): grape `primary` for each screen's main action, green `ok` for finishing
 * ones ("Llest", "Lliurat", "Cobrat"), white `plain` for the rest, `soft` for secondary, `tint` for an inline action
 * like "Desfer", and `danger` for "Cancel·lar".
 */
export type ButtonVariant = 'primary' | 'ok' | 'plain' | 'soft' | 'tint' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  readonly label: string;
  readonly onPress?: () => void;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly icon?: GlyphName;
  /** Shown after the label, e.g. the amount on "Cobrar 7,50 €". */
  readonly trailing?: ReactNode;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  /** Default `selection`. Money and handover buttons play `success` when the action is done, not here. */
  readonly haptic?: HapticKind | false;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  /** Layout only (flex, width, margins). */
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

interface Palette {
  readonly background: string;
  readonly foreground: string;
  readonly shadow: string | undefined;
}

function palette(theme: AppTheme, variant: ButtonVariant): Palette {
  const { colors, shadows } = theme;
  switch (variant) {
    case 'primary':
      return { background: colors.primary, foreground: colors.onPrimary, shadow: boxShadow(shadows.card) };
    case 'ok':
      return { background: colors.okStrong, foreground: colors.onOkStrong, shadow: boxShadow(shadows.card) };
    case 'plain':
      return { background: colors.surface, foreground: colors.text, shadow: boxShadow(shadows.small) };
    case 'soft':
      return { background: colors.surface2, foreground: colors.text, shadow: undefined };
    case 'tint':
      return { background: colors.primarySoft, foreground: colors.primary, shadow: undefined };
    case 'danger':
      return { background: colors.badBg, foreground: colors.badText, shadow: undefined };
  }
}

const sizes: Readonly<
  Record<
    ButtonSize,
    { readonly height: number; readonly padding: number; readonly font: number; readonly icon: number }
  >
> = {
  sm: { height: 44, padding: 16, font: 15, icon: 18 },
  md: { height: 56, padding: 20, font: 17, icon: 20 },
  lg: { height: 64, padding: 24, font: 19, icon: 24 },
};

export function Button({
  label,
  onPress,
  variant = 'plain',
  size = 'md',
  icon,
  trailing,
  loading = false,
  disabled = false,
  haptic = 'selection',
  accessibilityLabel,
  accessibilityHint,
  style,
  testID,
}: ButtonProps): ReactNode {
  const theme = useTheme();
  const styles = useStyles();
  const colors = palette(theme, variant);
  const metrics = sizes[size];
  const inactive = disabled || loading;
  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      haptic={haptic}
      accessibilityLabel={accessibilityLabel ?? label}
      {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
      accessibilityState={{ busy: loading }}
      containerStyle={style}
      {...(testID === undefined ? {} : { testID })}
      style={[
        styles.button,
        {
          minHeight: metrics.height,
          paddingHorizontal: metrics.padding,
          backgroundColor: colors.background,
          boxShadow: disabled ? undefined : colors.shadow,
        },
        disabled ? styles.disabled : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.foreground} size="small" />
      ) : icon === undefined ? null : (
        <Glyph name={icon} color={colors.foreground} size={metrics.icon} />
      )}
      <Text variant="lead" color={colors.foreground} size={metrics.font} align="center" numberOfLines={2}>
        {label}
      </Text>
      {trailing === undefined ? null : <View style={styles.trailing}>{trailing}</View>}
    </PressableScale>
  );
}

const useStyles = makeStyles((theme) => ({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.sm,
    borderRadius: theme.radii.pill,
  },
  disabled: {
    opacity: 0.45,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
}));
