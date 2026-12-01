import { landmarkIcon, type LandmarkIcon } from '@comandes/domain';

/**
 * How a landmark is drawn on every map of the member app (the table picker, the delivery map, the map builder), free
 * of React Native so it's unit tested (test/landmark-layout.test.ts).
 *
 * - With a `width` and a `height`, a landmark is a band of that size centred on its `x`, `y` (the stage along one
 *   side). Without them, it's a pill around its label, centred on its point.
 * - Its icon is drawn at both ends of the band, or on both sides of the label, quieter than the words
 *   (`LANDMARK_ICON_OPACITY` of the label's colour). The label stands alone in the middle.
 * - A band too narrow for both icons and its label shows the label alone.
 */

/** The landmark icons' strokes (MapBuilder.dc.html › icons()), on a 24-unit grid, round caps and joins. */
export const LANDMARK_PATHS: Readonly<Record<LandmarkIcon, string>> = {
  /** A glass with a handle. */
  bar: 'M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 10h2a2 2 0 0 1 0 4h-2M8 4v2M11.5 4v2',
  /** Two beamed eighth notes, as quina draws its music: never a microphone. */
  stage: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M20 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  /** A gift: the UI's `gift` glyph (Glyph.tsx) as one path. */
  prizes:
    'M5.5 9h13a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2zM3.5 13h17M12 9v11.5' +
    'M12 9c-1.5-3.5-5.5-4-5.5-1.5S10 9 12 9zM12 9c1.5-3.5 5.5-4 5.5-1.5S14 9 12 9z',
  entrance: 'M14 4h5v16h-5M3 12h11M10 8l4 4-4 4',
  wc: 'M12 3a2 2 0 1 1 0 4a2 2 0 1 1 0-4M9 21v-6H7l2-6h6l2 6h-2v6',
  pin: 'M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21zM12 8.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4',
};

/** The icons' stroke on their 24-unit grid. */
export const LANDMARK_STROKE = 2.2;

/** The icons are this much of the label's colour: there to recognise, quieter than the words. */
export const LANDMARK_ICON_OPACITY = 0.45;

/** Sizes, in whatever unit the map is drawn in (map units in the builder, map units per pixel on a fitted map). */
export interface LandmarkMetrics {
  readonly fontSize: number;
  /** The pill's height, for a landmark without a size. */
  readonly height: number;
  readonly iconSize: number;
  /** Between an icon and the label. */
  readonly gap: number;
  /** Between the edge and an icon. */
  readonly padding: number;
}

export interface LandmarkBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LandmarkLayout {
  readonly kind: 'band' | 'label';
  /** The band, or the pill around the label, from its top-left corner. */
  readonly box: LandmarkBox;
  readonly radius: number;
  readonly icon: LandmarkIcon;
  readonly iconSize: number;
  /** Each icon's top-left corner: one at each end, or none when they don't fit beside the label. */
  readonly icons: readonly { readonly x: number; readonly y: number }[];
  /** The label's centre. */
  readonly label: { readonly x: number; readonly y: number };
}

export interface LandmarkShape {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly icon?: string;
}

/** About how wide a label is in the app's bold body font: by characters, so an emoji counts as one. */
export function labelWidth(label: string, fontSize: number): number {
  return Array.from(label).length * fontSize * 0.58;
}

export function landmarkLayout(landmark: LandmarkShape, metrics: LandmarkMetrics): LandmarkLayout {
  const icon = landmarkIcon(landmark.icon);
  const text = labelWidth(landmark.label, metrics.fontSize);
  const label = { x: landmark.x, y: landmark.y };
  if (landmark.width !== undefined && landmark.height !== undefined) {
    const { width, height } = landmark;
    const box = { x: landmark.x - width / 2, y: landmark.y - height / 2, width, height };
    const iconSize = Math.min(metrics.iconSize, height * 0.6);
    const padding = Math.min(metrics.padding, height / 2);
    const fits = width >= 2 * (padding + iconSize + metrics.gap) + text;
    const top = landmark.y - iconSize / 2;
    return {
      kind: 'band',
      box,
      radius: Math.min(height / 2, metrics.height / 2),
      icon,
      iconSize,
      icons: fits
        ? [
            { x: box.x + padding, y: top },
            { x: box.x + width - padding - iconSize, y: top },
          ]
        : [],
      label,
    };
  }
  const width = 2 * (metrics.padding + metrics.iconSize + metrics.gap) + text;
  const box = { x: landmark.x - width / 2, y: landmark.y - metrics.height / 2, width, height: metrics.height };
  const top = landmark.y - metrics.iconSize / 2;
  return {
    kind: 'label',
    box,
    radius: metrics.height / 2,
    icon,
    iconSize: metrics.iconSize,
    icons: [
      { x: box.x + metrics.padding, y: top },
      { x: box.x + width - metrics.padding - metrics.iconSize, y: top },
    ],
    label,
  };
}

/** Every size of a metrics set times `factor`: a fitted map's on-screen sizes in its own units. */
export function scaleMetrics(metrics: LandmarkMetrics, factor: number): LandmarkMetrics {
  return {
    fontSize: metrics.fontSize * factor,
    height: metrics.height * factor,
    iconSize: metrics.iconSize * factor,
    gap: metrics.gap * factor,
    padding: metrics.padding * factor,
  };
}
