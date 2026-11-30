import type { ReactNode } from 'react';
import { View } from 'react-native';

import type { Colors } from '@comandes/theme';

import { useTheme } from '@/theme';

import { Text } from './Text.tsx';

/** The eight colour pairs members get (BarView › members()): the category pastels, then the strong ones. */
const pairs: readonly (readonly [keyof Colors, keyof Colors])[] = [
  ['catFood', 'text'],
  ['catDrink', 'text'],
  ['catBeer', 'text'],
  ['catCard', 'text'],
  ['catMix', 'text'],
  ['count', 'onCount'],
  ['okStrong', 'onOkStrong'],
  ['primary', 'onPrimary'],
];

/** A stable pick from a member's id, so the same member has the same colour on every device. */
export function avatarPair(seed: string): readonly [keyof Colors, keyof Colors] {
  // FNV-1a: spreads similar ids (mem_01…a, mem_01…b) across the eight pairs.
  let hash = 0x811c9dc5;
  for (const char of seed) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  // FNV-1a's low bits depend only on the characters' low bits, so ids that differ in a pair of digits can share
  // them; the pick comes from the well-mixed high bits instead.
  return pairs[(hash >>> 16) % pairs.length] ?? ['surface2', 'text'];
}

/** `Laia` → `L`; `Pau Ferrer` → `PF`; an emoji or anything else → its first character. */
export function initials(name: string, max = 1): string {
  const words = name
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== '');
  return words
    .slice(0, max)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? '')
    .join('');
}

export interface AvatarProps {
  readonly name: string;
  /** What picks the colour: the member's id. Defaults to the name. */
  readonly seed?: string;
  readonly size?: number;
  /** Two letters for long names in big tiles. */
  readonly letters?: 1 | 2;
  /** The white ring that separates it from what it sits on. */
  readonly ring?: boolean;
}

/** A member's coloured initial, as on the acting member chip and the name picker. */
export function Avatar({ name, seed, size = 40, letters = 1, ring = true }: AvatarProps): ReactNode {
  const { colors } = useTheme();
  const [background, foreground] = avatarPair(seed ?? name);
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors[background],
        borderWidth: ring ? 3 : 0,
        borderColor: colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        variant="h"
        size={Math.round(size * 0.44)}
        color={colors[foreground]}
        // Decorative (the name is always next to it), and it must fit its circle.
        maxFontSizeMultiplier={1}
        style={{ lineHeight: Math.round(size * 0.5) }}
      >
        {initials(name, letters)}
      </Text>
    </View>
  );
}
