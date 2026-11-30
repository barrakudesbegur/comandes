import { describe, expect, it } from 'vitest';

import { photoAt } from '../src/ui/avatar-photo.ts';

const PHOTO = 'https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s96-c';

describe('a member’s Google photo at the avatar’s size', () => {
  it('asks Google for the next size step up, so one member’s avatars share a few cached files', () => {
    expect(photoAt(PHOTO, 40)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s64-c');
    expect(photoAt(PHOTO, 64)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s64-c');
    expect(photoAt(PHOTO, 65)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s128-c');
    expect(photoAt(PHOTO, 150)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s256-c');
    expect(photoAt(PHOTO, 306)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s512-c');
    expect(photoAt(PHOTO, 2000)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s512-c');
  });

  it('reads a size without the crop flag too', () => {
    expect(photoAt('https://lh3.googleusercontent.com/a/abc=s96', 100)).toBe(
      'https://lh3.googleusercontent.com/a/abc=s128-c',
    );
  });

  it('leaves a URL without a size as it is', () => {
    const plain = 'https://lh5.googleusercontent.com/-abc/AAAA/photo.jpg';
    expect(photoAt(plain, 200)).toBe(plain);
  });
});
