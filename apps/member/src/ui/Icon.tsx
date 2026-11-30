import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { icons, type IconKey } from '@/art/icons';
import { useTheme } from '@/theme';

export interface IconProps {
  /** A token icon (`icon-cervesa`), or a category icon's URL from the catalog. */
  readonly name: IconKey | { readonly url: string };
  readonly size?: number;
  /** A colour from the theme. Defaults to the text colour: ink in light, white in dark (theme.iconTint). */
  readonly color?: string;
  readonly accessibilityLabel?: string;
}

function isIconKey(value: string): value is IconKey {
  return Object.hasOwn(icons, value);
}

function source(name: IconProps['name']): number | { readonly uri: string } {
  if (typeof name === 'string') return icons[name];
  const file = /([a-z0-9-]+)\.svg(?:[?#].*)?$/u.exec(name.url)?.[1];
  return file !== undefined && isIconKey(file) ? icons[file] : { uri: name.url };
}

/**
 * The hand-drawn drink-token icons (design/icons), for categories. They're single-colour strokes, so they're tinted
 * like text: dark ink in light, white in dark (screens.md › "Category icons switch to a light stroke").
 * Use them at 21 px or more; they're drawn for 24.
 */
export function Icon({ name, size = 24, color, accessibilityLabel }: IconProps): ReactNode {
  const theme = useTheme();
  const tint = color ?? theme.iconTint ?? theme.colors.text;
  return (
    <View
      style={{ width: size, height: size }}
      {...(accessibilityLabel === undefined
        ? { 'aria-hidden': true }
        : { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel })}
    >
      <Image source={source(name)} tintColor={tint} contentFit="contain" style={{ width: size, height: size }} />
    </View>
  );
}
