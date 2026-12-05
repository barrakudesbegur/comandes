/**
 * Illustration keys: how a drawing is named in the illustration store, and so in its URL
 * (`/v1/illustrations/<key>`).
 *
 * - **Hashed**, as every upload is named now: `product-xarrup.3f9a1c0b7d22.svg`. That's a name, the first 12 hex
 *   characters of the SHA-256 of the file's bytes, and the extension. A new drawing gets a new key, so a URL always
 *   shows the same file and can be cached for good. A product, variant, option, combination or category takes it
 *   when it's saved naming the new key, and that save reaches every menu that isn't closed.
 * - **Legacy**, from before hashes: `product-xarrup.svg`. Still read and accepted, since member app builds already
 *   out there upload them, but the file behind one can change, so it's served as mutable.
 *
 * This package has no platform APIs, so the caller computes the digest (`crypto.subtle.digest('SHA-256', bytes)`)
 * and `hashedIllustrationKey` takes it.
 */

export const ILLUSTRATION_EXTENSIONS = ['svg', 'png', 'webp'] as const;
export type IllustrationExtension = (typeof ILLUSTRATION_EXTENSIONS)[number];

/** How many hex characters of the file's SHA-256 a hashed key carries. */
export const ILLUSTRATION_HASH_LENGTH = 12;

/** A key, legacy or hashed: a name of 1 to 63 of `a-z`, `0-9` and `-`, maybe the hash, and the extension. */
export const ILLUSTRATION_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}(?:\.[0-9a-f]{12})?\.(?:svg|png|webp)$/u;

const KEY_PARTS = /^(?<name>[a-z0-9][a-z0-9-]{0,62})(?:\.(?<hash>[0-9a-f]{12}))?\.(?<extension>svg|png|webp)$/u;

export interface IllustrationKeyParts {
  readonly name: string;
  /** Hashed keys only. */
  readonly hash?: string;
  readonly extension: IllustrationExtension;
}

function isExtension(value: string): value is IllustrationExtension {
  return ILLUSTRATION_EXTENSIONS.some((extension) => extension === value);
}

/** A key's parts, or undefined when it isn't a key. */
export function parseIllustrationKey(key: string): IllustrationKeyParts | undefined {
  const groups = KEY_PARTS.exec(key)?.groups;
  const name = groups?.['name'];
  const hash = groups?.['hash'];
  const extension = groups?.['extension'];
  if (name === undefined || extension === undefined || !isExtension(extension)) return undefined;
  return hash === undefined ? { name, extension } : { name, hash, extension };
}

/** Whether a key carries its file's hash (and so names one file for good). */
export function isHashedIllustrationKey(key: string): boolean {
  return parseIllustrationKey(key)?.hash !== undefined;
}

/**
 * The file a key names, without its hash: `product-xarrup.3f9a1c0b7d22.svg` → `product-xarrup.svg`. A legacy key is
 * its own file name.
 */
export function illustrationFileName(key: string): string | undefined {
  const parts = parseIllustrationKey(key);
  return parts === undefined ? undefined : `${parts.name}.${parts.extension}`;
}

const SHA256_BYTES = 32;

/**
 * The hashed key for a file: its file name (`product-xarrup.svg`, or a key of it, whose hash is replaced) and the
 * SHA-256 digest of its bytes. Undefined when the name isn't a key's, or the digest isn't a SHA-256 one.
 */
export function hashedIllustrationKey(fileName: string, sha256: ArrayBuffer | Uint8Array): string | undefined {
  const parts = parseIllustrationKey(fileName);
  const bytes = sha256 instanceof Uint8Array ? sha256 : new Uint8Array(sha256);
  if (parts === undefined || bytes.length !== SHA256_BYTES) return undefined;
  const hash = Array.from(bytes.subarray(0, ILLUSTRATION_HASH_LENGTH / 2), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `${parts.name}.${hash}.${parts.extension}`;
}
