import type { ComponentRef, ReactNode, Ref } from 'react';
import { Text as NativeText, type StyleProp, type TextProps as NativeTextProps, type TextStyle } from 'react-native';

import type { Colors } from '@comandes/theme';

import { useTheme } from '@/theme';

import { textStyle, type TextVariant } from './typography.ts';

/** Text colours by meaning. `inverse` is the ground colour, for text on a `text`-coloured surface (the toast). */
export type TextTone =
  'default' | 'secondary' | 'tertiary' | 'primary' | 'onPrimary' | 'ok' | 'warn' | 'bad' | 'info' | 'inverse';

const toneColor: Readonly<Record<TextTone, keyof Colors>> = {
  default: 'text',
  secondary: 'text2',
  tertiary: 'text3',
  primary: 'primary',
  onPrimary: 'onPrimary',
  ok: 'okText',
  warn: 'warnText',
  bad: 'badText',
  info: 'infoText',
  inverse: 'bg',
};

/** The tone a variant has unless told otherwise: secondary roles are grey by default, as in the mockups. */
const defaultTone: Partial<Record<TextVariant, TextTone>> = {
  sub: 'secondary',
  label: 'secondary',
  caption: 'tertiary',
};

export interface TextProps extends Omit<NativeTextProps, 'style'> {
  readonly variant?: TextVariant;
  readonly tone?: TextTone;
  /** A colour from the theme, for text on a coloured surface. Wins over `tone`. */
  readonly color?: string;
  /** A size for this text, for amounts and numbers that the mockups draw bigger. */
  readonly size?: number;
  readonly align?: TextStyle['textAlign'];
  /** Struck through, like a line ticked off at the bar or a sold-out price. */
  readonly strike?: boolean;
  readonly style?: StyleProp<TextStyle>;
  readonly children?: ReactNode;
  /** For moving the screen reader's focus here (a sheet's title when it opens). */
  readonly ref?: Ref<ComponentRef<typeof NativeText>>;
}

/**
 * Text in one of the type scale's variants. It scales with the system's text size; very large settings are capped at
 * 1.6× for the tight variants so labels never overflow their pills.
 */
export function Text({
  variant = 'body',
  tone,
  color,
  size,
  align,
  strike = false,
  style,
  maxFontSizeMultiplier,
  ...rest
}: TextProps): ReactNode {
  const theme = useTheme();
  const resolvedTone = tone ?? defaultTone[variant] ?? 'default';
  const tight = variant === 'caption' || variant === 'label' || variant === 'number';
  return (
    <NativeText
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (tight ? 1.6 : 2)}
      style={[
        textStyle(variant, size),
        { color: color ?? theme.colors[toneColor[resolvedTone]] },
        align === undefined ? undefined : { textAlign: align },
        strike ? { textDecorationLine: 'line-through' } : undefined,
        style,
      ]}
      {...rest}
    />
  );
}
