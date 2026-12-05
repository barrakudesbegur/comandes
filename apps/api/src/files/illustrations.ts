import { hashedIllustrationKey, type IllustrationMediaType, isHashedIllustrationKey } from '@comandes/domain';

/**
 * Illustrations and category icons live in R2 under `illustrations/<key>` and are served by the Worker at
 * `/v1/illustrations/<key>`. D1 and the EventRoom keep only the key; the URL is built from the Worker's own origin.
 *
 * Keys carry their file's hash (`product-xarrup.3f9a1c0b7d22.svg`, @comandes/domain › illustration-key.ts): a new
 * drawing is a new key, so a URL always shows one file and phones cache it for good. Replacing a drawing is
 * uploading it (under its new key) and saving what shows it naming that key: the save is a catalog change, which
 * reaches every menu that isn't closed as `menu.entry_updated` (features/menu/catalog-to-events.ts). Legacy keys,
 * without the hash (`product-xarrup.svg`), are still read and taken, and served as mutable.
 */

export const ILLUSTRATION_PREFIX = 'illustrations/';

export function mediaTypeOf(key: string): IllustrationMediaType | undefined {
  if (key.endsWith('.svg')) return 'image/svg+xml';
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return undefined;
}

export function illustrationUrl(origin: string, key: string): string {
  return `${origin}/v1/illustrations/${key}`;
}

export function illustrationFor(
  origin: string,
  key: string | undefined,
): { readonly url: string; readonly mediaType: IllustrationMediaType } | undefined {
  if (key === undefined) return undefined;
  const mediaType = mediaTypeOf(key);
  return mediaType === undefined ? undefined : { url: illustrationUrl(origin, key), mediaType };
}

/**
 * The hashed key a file goes under: its file name (`product-xarrup.svg`, or a key of it) with the SHA-256 of its
 * bytes. Undefined when the name isn't a key's.
 */
export async function hashedKeyFor(fileName: string, bytes: ArrayBuffer | Uint8Array): Promise<string | undefined> {
  return hashedIllustrationKey(fileName, await crypto.subtle.digest('SHA-256', bytes));
}

/** A hashed key names one file for good; a legacy one may be uploaded over, so it's checked every time. */
export function cacheControlFor(key: string): string {
  return isHashedIllustrationKey(key) ? 'public, max-age=31536000, immutable' : 'no-cache';
}
