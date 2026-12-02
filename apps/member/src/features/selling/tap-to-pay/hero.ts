/**
 * Apple's «Hero» in-app tile from the Tap to Pay on iPhone Marketing Toolkit (Catalan), the splash Apple asks for
 * (review guide 3.2, 6.2), and the first step of the setup wizard (TapToPayIntro.tsx). Two crops: 9:16 for a phone
 * held upright and 1:1 for wider boxes. Each has a placeholder pill reading «[Your CTA]», which partners replace with
 * one of Apple's calls to action; the image must stay otherwise unaltered (no cropping, no other text over it), and
 * Apple's templates allow "light customization options, including inserting brand colors, custom fonts". So the app
 * draws the whole image, fitted, and the wizard's button, in the app's own style, covers that pill: as wide as the
 * blank band around the pill allows (the whole width on the tall crop, the text column on the square one, where
 * Apple's photo reaches that height), never over Apple's copy above or the legal line below. Every step of the
 * wizard puts its button there, so the layout is the same throughout. Pure, so the layout is unit tested.
 *
 * The images are bundle resources, not in git (plugins/with-apple-tap-to-pay-assets.ts).
 */
export type HeroAsset = 'tall' | 'square';

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The blank band around the pill, as fractions of the image: under Apple's copy, above its legal line, left of its photo. */
interface Band {
  readonly top: number;
  readonly bottom: number;
  readonly right: number;
}

export const HERO_ASSETS: Readonly<
  Record<HeroAsset, { readonly file: string; readonly aspect: number; readonly cta: Box; readonly band: Band }>
> = {
  // 2160 × 3840. The pill's box, as fractions of the image's width and height. Nothing but white beside the pill.
  tall: {
    file: 'hero-9x16.jpg',
    aspect: 9 / 16,
    cta: { left: 0.0995, top: 0.8195, width: 0.2676, height: 0.0576 },
    band: { top: 0.79, bottom: 0.95, right: 1 },
  },
  // 2160 × 2160. The card and the hand come down to the pill's height from 0.56 of the width.
  square: {
    file: 'hero-1x1.jpg',
    aspect: 1,
    cta: { left: 0.0718, top: 0.769, width: 0.2676, height: 0.1023 },
    band: { top: 0.72, bottom: 0.925, right: 0.555 },
  },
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
  /** The blank band around the pill, in points from the image's top left. */
  readonly band: { readonly top: number; readonly bottom: number; readonly right: number };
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
    band: {
      top: HERO_ASSETS[asset].band.top * height,
      bottom: HERO_ASSETS[asset].band.bottom * height,
      right: HERO_ASSETS[asset].band.right * width,
    },
  };
}

/**
 * Where the wizard's button goes on a stage `stageWidth` wide with the image at its top, centred: over the pill,
 * centred on it and `height` tall (less if the band is shorter), `margin` from the stage's sides and at most
 * `maxWidth` wide, but never past the band's right edge and always covering the whole pill.
 */
export function heroButton(
  layout: HeroLayout,
  stageWidth: number,
  { height, margin, maxWidth }: { readonly height: number; readonly margin: number; readonly maxWidth: number },
): Box {
  const x = (stageWidth - layout.width) / 2;
  const pill = { left: x + layout.cta.left, right: x + layout.cta.left + layout.cta.width };
  const centre = layout.cta.top + layout.cta.height / 2;
  const room = 2 * Math.min(centre - layout.band.top, layout.band.bottom - centre);
  const tall = Math.max(layout.cta.height + 2 * layout.outline, Math.min(height, room));
  const width = Math.min(stageWidth - 2 * margin, maxWidth);
  const wide = layout.band.right >= layout.width;
  const left = Math.min(pill.left - layout.outline, wide ? (stageWidth - width) / 2 : pill.left - layout.outline);
  const right = Math.max(pill.right + layout.outline, wide ? (stageWidth + width) / 2 : x + layout.band.right);
  return { left, top: centre - tall / 2, width: right - left, height: tall };
}
