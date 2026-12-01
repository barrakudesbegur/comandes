/**
 * Apple's «Hero» in-app tile from the Tap to Pay on iPhone Marketing Toolkit (Catalan), the splash Apple asks for
 * (review guide 3.2, 6.2). Two crops: 9:16 for a phone held upright and 1:1 for wider boxes. Each has a placeholder
 * pill reading «[Your CTA]», which partners may replace with one of Apple's calls to action; the image must stay
 * otherwise unaltered (no cropping, no other text over it). So the app draws the whole image, fitted, and covers
 * that pill exactly with its own (TapToPayIntro.tsx). Pure, so the layout is unit tested.
 *
 * The images are bundle resources, not in git (plugins/with-apple-tap-to-pay-assets.ts).
 */
export type HeroAsset = 'tall' | 'square';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const HERO_ASSETS: Readonly<
  Record<HeroAsset, { readonly file: string; readonly aspect: number; readonly cta: Box }>
> = {
  // 2160 × 3840. The pill's box, as fractions of the image's width and height.
  tall: { file: 'hero-9x16.jpg', aspect: 9 / 16, cta: { left: 0.0995, top: 0.8195, width: 0.2676, height: 0.0576 } },
  // 2160 × 2160.
  square: { file: 'hero-1x1.jpg', aspect: 1, cta: { left: 0.0718, top: 0.769, width: 0.2676, height: 0.1023 } },
};

/** The pill's outline in the toolkit: about 4 px of the 2160 px width. */
const OUTLINE = 4 / 2160;
/** The smallest tap target. */
const TARGET = 44;

export interface HeroLayout {
  readonly asset: HeroAsset;
  readonly file: string;
  /** The image's size in points, fitted inside the box. */
  readonly width: number;
  readonly height: number;
  /** The pill to cover, in points from the image's top left. */
  readonly cta: Box;
  readonly outline: number;
  /** Extra touch area above and below the pill, so it's at least 44 pt tall. */
  readonly slop: number;
  readonly fontSize: number;
}

/** The crop that suits a box (the tall one unless the box is nearly square or wider), fitted inside it. */
export function heroLayout(boxWidth: number, boxHeight: number): HeroLayout {
  const asset: HeroAsset = boxHeight > 0 && boxWidth / boxHeight >= 0.8 ? 'square' : 'tall';
  const { file, aspect, cta } = HERO_ASSETS[asset];
  const width = Math.max(0, Math.min(boxWidth, boxHeight * aspect));
  const height = width / aspect;
  const pill = {
    left: cta.left * width,
    top: cta.top * height,
    width: cta.width * width,
    height: cta.height * height,
  };
  return {
    asset,
    file,
    width,
    height,
    cta: pill,
    outline: Math.max(1, OUTLINE * width),
    slop: Math.max(0, (TARGET - pill.height) / 2),
    fontSize: Math.max(11, Math.round(pill.height * 0.36)),
  };
}
