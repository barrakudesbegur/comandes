import bricolageLatinExt from '@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-ext-wght-normal.woff2?url';
import bricolageLatin from '@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2?url';
import nunitoLatinExt from '@fontsource-variable/nunito/files/nunito-latin-ext-wght-normal.woff2?url';
import nunitoLatin from '@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2?url';

/**
 * The two fonts, self-hosted from @fontsource-variable and cut to the Latin subsets Catalan needs (Fontsource's own
 * CSS lists Cyrillic and Vietnamese too). Each subset is one variable file for every weight, and the browser only
 * downloads Latin Extended if a page uses one of its characters (·l is Latin-1; Ŀ isn't).
 */

const LATIN =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

interface Face {
  readonly family: string;
  readonly weight: string;
  readonly url: string;
  readonly range: string;
}

export const FACES: readonly Face[] = [
  { family: 'Nunito Variable', weight: '200 1000', url: nunitoLatin, range: LATIN },
  { family: 'Nunito Variable', weight: '200 1000', url: nunitoLatinExt, range: LATIN_EXT },
  { family: 'Bricolage Grotesque Variable', weight: '200 800', url: bricolageLatin, range: LATIN },
  { family: 'Bricolage Grotesque Variable', weight: '200 800', url: bricolageLatinExt, range: LATIN_EXT },
];

/** The @font-face rules, as CSS. */
export function fontFaceCss(): string {
  return FACES.map(
    (face) =>
      `@font-face{font-family:'${face.family}';font-style:normal;font-display:swap;font-weight:${face.weight};` +
      `src:url(${face.url}) format('woff2-variations');unicode-range:${face.range}}`,
  ).join('\n');
}

export function installFonts(): void {
  const style = document.createElement('style');
  style.textContent = fontFaceCss();
  document.head.append(style);
}

/** Nunito's Latin file as an absolute URL, for Stripe's card form (it runs in Stripe's own frame). */
export function bodyFontUrl(): string {
  return new URL(nunitoLatin, location.origin).href;
}
