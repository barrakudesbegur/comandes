/**
 * Members' Google profile photos (`avatarUrl` on the member, the roster and `GET /me`). Plain TypeScript, so the
 * tests run it without React Native.
 *
 * Google serves a photo at the size its URL asks for: `…=s96-c` is 96 px, cropped square. The ID token's URL asks
 * for 96 px, which is blurry in a 108 pt avatar on a 2× tablet, so the avatar asks for its own size, rounded up to a
 * few steps so that every avatar of one member shares a handful of cached files.
 */

const SIZE_STEPS = [64, 128, 256] as const;
const LARGEST = 512;
const GOOGLE_SIZE = /=s\d+(?:-c)?$/u;

/** The photo at `pixels` (the avatar's size times the screen's pixel ratio), when the URL can say so. */
export function photoAt(url: string, pixels: number): string {
  if (!GOOGLE_SIZE.test(url)) return url;
  const step = SIZE_STEPS.find((size) => size >= pixels) ?? LARGEST;
  return url.replace(GOOGLE_SIZE, `=s${String(step)}-c`);
}
