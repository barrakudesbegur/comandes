import type { ReactNode } from 'react';
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { LandmarkIcon } from '@comandes/domain';

import {
  LANDMARK_ICON_OPACITY,
  LANDMARK_PATHS,
  LANDMARK_STROKE,
  landmarkLayout,
  type LandmarkMetrics,
  type LandmarkShape,
} from './landmark.ts';

/**
 * A landmark inside a map drawn with react-native-svg (the map builder, the delivery map): a band of its size, or a
 * pill around its label, with its icon at both ends, quieter than the label (ui/landmark.ts).
 */
export function SvgLandmark({
  landmark,
  metrics,
  fill,
  stroke,
  strokeWidth = 0,
  ink,
  fontFamily,
}: {
  readonly landmark: LandmarkShape;
  readonly metrics: LandmarkMetrics;
  readonly fill: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  /** The label's colour; the icons are a quieter share of it. */
  readonly ink: string;
  readonly fontFamily: string;
}): ReactNode {
  const layout = landmarkLayout(landmark, metrics);
  const scale = layout.iconSize / 24;
  return (
    <G>
      <Rect
        {...at(layout.box.x, layout.box.y)}
        width={layout.box.width}
        height={layout.box.height}
        rx={layout.radius}
        fill={fill}
        {...(stroke === undefined ? {} : { stroke, strokeWidth })}
      />
      {layout.icons.map((corner) => (
        <G key={corner.x} transform={`translate(${String(corner.x)} ${String(corner.y)}) scale(${String(scale)})`}>
          <Path
            d={LANDMARK_PATHS[layout.icon]}
            stroke={ink}
            strokeOpacity={LANDMARK_ICON_OPACITY}
            strokeWidth={LANDMARK_STROKE}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </G>
      ))}
      <SvgText
        {...at(layout.label.x, layout.label.y + metrics.fontSize * 0.35)}
        textAnchor="middle"
        fontFamily={fontFamily}
        fontSize={metrics.fontSize}
        fill={ink}
      >
        {landmark.label}
      </SvgText>
    </G>
  );
}

/** A landmark's icon on its own, outside a map's SVG: beside a label in a view, or in the map builder's panel. */
export function LandmarkGlyph({
  icon,
  size,
  color,
  opacity = LANDMARK_ICON_OPACITY,
}: {
  readonly icon: LandmarkIcon;
  readonly size: number;
  readonly color: string;
  readonly opacity?: number;
}): ReactNode {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeOpacity={opacity}
      strokeWidth={LANDMARK_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <Path d={LANDMARK_PATHS[icon]} />
    </Svg>
  );
}

/** x and y as one spread: react-native-svg's types also offer a deprecated `x`/`y` translate on some elements. */
function at(x: number, y: number): { readonly x: number; readonly y: number } {
  return { x, y };
}
