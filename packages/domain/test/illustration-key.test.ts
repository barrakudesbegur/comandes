import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  hashedIllustrationKey,
  ILLUSTRATION_KEY_PATTERN,
  illustrationFileName,
  isHashedIllustrationKey,
  parseIllustrationKey,
} from '../src/index.ts';

/** SHA-256 of the empty file, as a digest. */
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function bytes(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
}

describe('illustration keys', () => {
  it('reads legacy and hashed keys, and nothing else', () => {
    expect(parseIllustrationKey('product-xarrup.svg')).toEqual({ name: 'product-xarrup', extension: 'svg' });
    expect(parseIllustrationKey('product-xarrup.3f9a1c0b7d22.svg')).toEqual({
      name: 'product-xarrup',
      hash: '3f9a1c0b7d22',
      extension: 'svg',
    });
    expect(parseIllustrationKey('icon-copa.0123456789ab.webp')?.extension).toBe('webp');
    const bad = [
      'Product.svg',
      'product.gif',
      '-product.svg',
      'product.3F9A1C0B7D22.svg',
      'product.3f9a1c0b7d2.svg',
      'product.3f9a1c0b7d22a.svg',
      'product.3f9a1c0b7d22.3f9a1c0b7d22.svg',
      'product..svg',
      `${'a'.repeat(64)}.svg`,
      'dir/product.svg',
    ];
    expect(bad.filter((key) => parseIllustrationKey(key) !== undefined)).toEqual([]);
    expect(bad.filter((key) => ILLUSTRATION_KEY_PATTERN.test(key))).toEqual([]);
  });

  it('tells hashed keys apart and gives the file a key names', () => {
    expect(isHashedIllustrationKey('product-xarrup.3f9a1c0b7d22.svg')).toBe(true);
    expect(isHashedIllustrationKey('product-xarrup.svg')).toBe(false);
    expect(isHashedIllustrationKey('not a key')).toBe(false);
    expect(illustrationFileName('product-xarrup.3f9a1c0b7d22.svg')).toBe('product-xarrup.svg');
    expect(illustrationFileName('product-xarrup.svg')).toBe('product-xarrup.svg');
    expect(illustrationFileName('nope')).toBeUndefined();
  });

  it('names a file by the first 12 hex characters of its SHA-256', () => {
    const digest = bytes(EMPTY_SHA256);
    expect(hashedIllustrationKey('product-xarrup.svg', digest)).toBe('product-xarrup.e3b0c44298fc.svg');
    expect(hashedIllustrationKey('product-xarrup.svg', digest.buffer)).toBe('product-xarrup.e3b0c44298fc.svg');
    // A key of the file gets the new hash in place of its own.
    expect(hashedIllustrationKey('icon-copa.3f9a1c0b7d22.png', digest)).toBe('icon-copa.e3b0c44298fc.png');
    expect(hashedIllustrationKey('not a key.svg', digest)).toBeUndefined();
    expect(hashedIllustrationKey('product.svg', digest.subarray(0, 20))).toBeUndefined();
  });

  it('makes keys the pattern takes, that name the same file back', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,62}$/u),
        fc.constantFrom('svg', 'png', 'webp'),
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        (name, extension, digest) => {
          const key = hashedIllustrationKey(`${name}.${extension}`, digest);
          expect(key).toBeDefined();
          expect(ILLUSTRATION_KEY_PATTERN.test(key ?? '')).toBe(true);
          expect(isHashedIllustrationKey(key ?? '')).toBe(true);
          expect(illustrationFileName(key ?? '')).toBe(`${name}.${extension}`);
        },
      ),
    );
  });
});
