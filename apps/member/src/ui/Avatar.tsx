import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { PixelRatio, View } from 'react-native';

import { boxShadow, type Colors } from '@comandes/theme';

import { useReducedMotion } from '@/motion';
import { useTheme } from '@/theme';

import { photoAt } from './avatar-photo.ts';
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

/** The photo's die-cut rim, as on the product stickers. */
const PHOTO_RIM = 3;
/** The photo's fade-in once it's loaded (or read from the cache). */
const PHOTO_FADE_MS = 200;

export interface AvatarProps {
  readonly name: string;
  /** What picks the colour: the member's id. Defaults to the name. */
  readonly seed?: string;
  /**
   * The member's Google profile photo (`avatarUrl`). The coloured initials show while it loads, if it fails, and
   * when there's none (members who sign in with an email code).
   */
  readonly photo?: string | undefined;
  readonly size?: number;
  /** Two letters for long names in big tiles. */
  readonly letters?: 1 | 2;
  /** The ring that separates the initials from what they sit on. A photo always has its sticker rim. */
  readonly ring?: boolean;
  /**
   * Colours that mean something else, used instead of the member's pair: the map's assignment colours, so a member's
   * avatar matches their tables. A photo then gets its rim in `fill`.
   */
  readonly tint?: { readonly fill: string; readonly ink: string };
}

/**
 * A member's avatar, as on the acting member chip and the name picker: their Google profile photo as a round sticker
 * (a light die-cut rim and the sticker shadow, in both themes), over their coloured initial.
 */
export function Avatar({ name, seed, photo, size = 40, letters = 1, ring = true, tint }: AvatarProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const reducedMotion = useReducedMotion();
  // The URL that failed: a new URL (the member signed in again with another photo) gets its own try.
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const [background, foreground] = avatarPair(seed ?? name);
  const showPhoto = photo !== undefined && photo !== failed;
  const rim = showPhoto ? PHOTO_RIM : ring ? 3 : 0;
  const inner = size - rim * 2;
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tint?.fill ?? colors[background],
        borderWidth: rim,
        borderColor: showPhoto ? (tint?.fill ?? colors.tagBg) : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: showPhoto ? boxShadow(theme.shadows.sticker) : undefined,
      }}
    >
      <Text
        variant="h"
        size={Math.round(size * 0.44)}
        color={tint?.ink ?? colors[foreground]}
        // Decorative (the name is always next to it), and it must fit its circle.
        maxFontSizeMultiplier={1}
        style={{ lineHeight: Math.round(size * 0.5) }}
      >
        {initials(name, letters)}
      </Text>
      {showPhoto ? (
        <Image
          source={{ uri: photoAt(photo, Math.ceil(inner * PixelRatio.get())) }}
          recyclingKey={photo}
          cachePolicy="memory-disk"
          contentFit="cover"
          transition={reducedMotion ? 0 : { duration: PHOTO_FADE_MS, effect: 'cross-dissolve', timing: 'ease-out' }}
          accessible={false}
          onError={() => {
            setFailed(photo);
          }}
          style={{ position: 'absolute', top: 0, left: 0, width: inner, height: inner, borderRadius: inner / 2 }}
        />
      ) : null}
    </View>
  );
}
