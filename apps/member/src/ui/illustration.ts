import { resolveIllustration, type IllustrationPick } from '@comandes/domain';

import { illustrations, type IllustrationKey } from '@/art/illustrations';

/**
 * Which drawing a sticker shows, and where it comes from.
 *
 * The catalog gives illustrations as URLs (`{ url, mediaType }`). The starter set (design/illustrations) is also
 * bundled in the app, so when a URL names one of those files (`…/product-cervesa.svg`) the bundled copy is used:
 * no download, and it works offline from the first launch. Anything an admin uploaded loads from its URL, and
 * expo-image keeps it in its disk cache.
 */
export type StickerSource =
  | { readonly kind: 'bundled'; readonly key: IllustrationKey }
  | { readonly kind: 'remote'; readonly uri: string }
  /** A drawing the app imports itself (an `import … from '….svg'`), such as the Tap to Pay setup's. */
  | { readonly kind: 'asset'; readonly asset: number };

export const PLACEHOLDER: StickerSource = { kind: 'bundled', key: 'placeholder' };

function isIllustrationKey(value: string): value is IllustrationKey {
  return Object.hasOwn(illustrations, value);
}

/** The bundled key a URL names, if it's one of the starter files: `…/variant-refresc-nestea.svg` → that key. */
export function bundledKeyFor(url: string): IllustrationKey | undefined {
  const match = /([a-z0-9-]+)\.svg(?:[?#].*)?$/u.exec(url);
  const name = match?.[1];
  return name !== undefined && isIllustrationKey(name) ? name : undefined;
}

export function stickerSource(illustration: { readonly url: string } | undefined): StickerSource {
  if (illustration === undefined) return PLACEHOLDER;
  const key = bundledKeyFor(illustration.url);
  return key === undefined ? { kind: 'remote', uri: illustration.url } : { kind: 'bundled', key };
}

/** The source expo-image takes. */
export function imageSource(source: StickerSource): number | { readonly uri: string } {
  switch (source.kind) {
    case 'bundled':
      return illustrations[source.key];
    case 'asset':
      return source.asset;
    case 'remote':
      return { uri: source.uri };
  }
}

type Illustrated = Parameters<typeof resolveIllustration<{ readonly url: string }>>[0];

/**
 * The sticker for what was picked on a menu entry, by the domain's rule (domain.md › Catalog): a combination, then an
 * option, then the variant, then the product, then the placeholder. The product sheet calls it on every pick.
 */
export function entrySticker(entry: Illustrated, pick: IllustrationPick = { optionIds: [] }): StickerSource {
  const resolved = resolveIllustration(entry, pick);
  return resolved.level === 'placeholder' ? PLACEHOLDER : stickerSource(resolved.illustration);
}
