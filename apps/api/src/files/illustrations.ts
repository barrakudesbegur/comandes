import type { IllustrationMediaType } from '@comandes/domain';

/**
 * Illustrations and category icons live in R2 under `illustrations/<key>` (e.g. `product-cervesa.svg`) and are
 * served by the Worker at `/v1/illustrations/<key>`. D1 and the EventRoom keep only the key; the URL is built from
 * the Worker's own origin.
 */

export const ILLUSTRATION_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}\.(?:svg|png|webp)$/u;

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
