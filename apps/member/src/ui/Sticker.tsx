import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Platform, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import { dropShadow } from '@comandes/theme';

import type { IllustrationKey } from '@/art/illustrations';
import { opaque, useTheme } from '@/theme';

import { imageSource, PLACEHOLDER, stickerSource, type StickerSource } from './illustration.ts';

export interface StickerProps {
  /** A bundled key, a resolved source (`entrySticker(…)`), a catalog illustration (`{ url }`), or an imported asset. */
  readonly source: IllustrationKey | StickerSource | { readonly url: string } | number | undefined;
  readonly size: number;
  /** The soft drop shadow under the die-cut rim. On by default; tiny list thumbnails can turn it off. */
  readonly shadow?: boolean;
  /** Sold out or struck through: faded. */
  readonly dimmed?: boolean;
  /** Degrees, for the playful tilts of empty states. */
  readonly tilt?: number;
  /** What it shows, for screen readers. Leave it out when the text next to it already says so. */
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
}

function toSource(source: StickerProps['source']): StickerSource {
  if (source === undefined) return stickerSource(undefined);
  if (typeof source === 'string') return { kind: 'bundled', key: source };
  if (typeof source === 'number') return { kind: 'asset', asset: source };
  if ('kind' in source) return source;
  return stickerSource(source);
}

/**
 * A product illustration: a sticker SVG with its white die-cut rim, never a plate behind it
 * (design/illustrations/README.md). The drop shadow is drawn by the app, never in the file:
 * - on the web, a CSS `drop-shadow` filter, which follows the silhouette;
 * - on iOS and Android, a second copy of the drawing tinted to the shadow colour, blurred and offset under it
 *   (expo-image's `tintColor` floods every opaque pixel, so the copy is exactly the silhouette).
 *
 * expo-image rasterizes each SVG once and caches it, so a grid of stickers costs one native view each, not one per
 * path as react-native-svg components would.
 */
export function Sticker({
  source,
  size,
  shadow = true,
  dimmed = false,
  tilt,
  accessibilityLabel,
  style,
}: StickerProps): ReactNode {
  const theme = useTheme();
  const picked = toSource(source);
  const resolved = imageSource(picked);
  // A drawing from the server (a hashed key) that this phone hasn't cached yet, offline: the placeholder, not a hole.
  const fallback =
    picked.kind === 'remote'
      ? { placeholder: imageSource(PLACEHOLDER), placeholderContentFit: 'contain' as const }
      : {};
  const sticker = theme.shadows.sticker;
  const box: ViewStyle = {
    width: size,
    height: size,
    ...(tilt === undefined ? {} : { transform: [{ rotate: `${String(tilt)}deg` }] }),
  };
  const fade: ImageStyle = dimmed ? { opacity: 0.4, ...(Platform.OS === 'web' ? { filter: 'grayscale(1)' } : {}) } : {};
  const webShadow: ViewStyle = Platform.OS === 'web' && shadow ? { filter: dropShadow(sticker) } : {};
  return (
    <View
      style={[box, webShadow, style]}
      {...(accessibilityLabel === undefined
        ? { 'aria-hidden': true }
        : { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel })}
    >
      {shadow && Platform.OS !== 'web' ? (
        <Image
          source={resolved}
          tintColor={opaque(sticker.color)}
          blurRadius={sticker.blur / 2}
          contentFit="contain"
          style={{
            position: 'absolute',
            width: size,
            height: size,
            left: sticker.x,
            top: sticker.y,
            opacity: sticker.color.a * (dimmed ? 0.4 : 1),
          }}
          cachePolicy="memory-disk"
        />
      ) : null}
      <Image
        source={resolved}
        {...fallback}
        contentFit="contain"
        style={[{ width: size, height: size }, fade]}
        cachePolicy="memory-disk"
        transition={0}
      />
    </View>
  );
}
