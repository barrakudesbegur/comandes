import { describe, expect, it } from 'vitest';

import { ILLUSTRATION_KEY_PATTERN } from '@comandes/domain';

import { categoryIconKey, iconNameOf, illustrationKey, keyOfUrl } from '../src/features/admin/format.ts';

/** The SHA-256 of a file, as the upload computes it. */
async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
}

describe('illustration keys in admin', () => {
  it('names an upload by its parts and its file’s hash, so a new drawing is a new key', async () => {
    const drawing = await sha256('<svg/>');
    const key = illustrationKey(['Cervesa', 'Canya'], 'La meva canya.SVG', drawing);
    // SHA-256 of `<svg/>` starts d4dc56669143.
    expect(key).toBe('cervesa-canya.d4dc56669143.svg');
    expect(ILLUSTRATION_KEY_PATTERN.test(key ?? '')).toBe(true);
    // The same file again is the same key; another file, another one.
    expect(illustrationKey(['Cervesa', 'Canya'], 'canya.svg', drawing)).toBe(key);
    expect(illustrationKey(['Cervesa', 'Canya'], 'canya.svg', await sha256('<svg><g/></svg>'))).not.toBe(key);
    expect(illustrationKey([], 'x.png', drawing)).toBe('dibuix.d4dc56669143.png');
    expect(illustrationKey(['Cervesa'], 'canya.gif', drawing)).toBeUndefined();
  });

  it('reads the key from a drawing’s URL, hashed or legacy', () => {
    const base = 'https://comandes.barrakudesbegur.org/v1/illustrations';
    expect(keyOfUrl(`${base}/product-xarrup.3f9a1c0b7d22.svg`)).toBe('product-xarrup.3f9a1c0b7d22.svg');
    expect(keyOfUrl(`${base}/product-xarrup.svg`)).toBe('product-xarrup.svg');
    expect(keyOfUrl(`${base}/product-xarrup.svg?v=1#x`)).toBe('product-xarrup.svg');
    expect(keyOfUrl(`${base}/`)).toBeUndefined();
    expect(keyOfUrl('https://example.org/logo.gif')).toBeUndefined();
  });

  it('keeps a category’s hashed icon when its icon stays the same', () => {
    expect(iconNameOf('icon-copa.3f9a1c0b7d22.svg')).toBe('icon-copa');
    expect(iconNameOf('icon-copa.svg')).toBe('icon-copa');
    expect(iconNameOf('icon-copa.png')).toBeUndefined();
    expect(iconNameOf(undefined)).toBeUndefined();
    expect(categoryIconKey('icon-copa', 'icon-copa.3f9a1c0b7d22.svg')).toBe('icon-copa.3f9a1c0b7d22.svg');
    expect(categoryIconKey('icon-copa', 'icon-copa.svg')).toBe('icon-copa.svg');
    // Another icon: its file name (the server keeps that one current).
    expect(categoryIconKey('icon-plat', 'icon-copa.3f9a1c0b7d22.svg')).toBe('icon-plat.svg');
    expect(categoryIconKey('icon-plat', undefined)).toBe('icon-plat.svg');
  });
});
