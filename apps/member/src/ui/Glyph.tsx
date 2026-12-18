import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/**
 * The UI's line symbols (plus, close, back, the tab icons, the payment methods…), drawn as in the mockups' inline
 * SVGs: a 24-unit grid, round caps and joins, stroked in the text colour. They're tiny, so they're vectors
 * (react-native-svg) rather than images. For the hand-drawn drink-token icons, use `<Icon>`.
 */
type Shape =
  | { readonly kind: 'path'; readonly d: string }
  | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number }
  | {
      readonly kind: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx: number;
    };

interface GlyphDefinition {
  readonly strokeWidth: number;
  readonly shapes: readonly Shape[];
}

const path = (d: string): Shape => ({ kind: 'path', d });
const circle = (cx: number, cy: number, r: number): Shape => ({ kind: 'circle', cx, cy, r });
const rect = (x: number, y: number, width: number, height: number, rx: number): Shape => ({
  kind: 'rect',
  x,
  y,
  width,
  height,
  rx,
});

const glyphs = {
  plus: { strokeWidth: 2.6, shapes: [path('M12 5v14M5 12h14')] },
  plusBold: { strokeWidth: 3, shapes: [path('M12 5.5v13M5.5 12h13')] },
  minus: { strokeWidth: 2.8, shapes: [path('M5 12h14')] },
  close: { strokeWidth: 2.6, shapes: [path('M6 6l12 12M18 6L6 18')] },
  /** A search box's «Esborrar el text»: a ✕ in a ring, so it doesn't read as closing anything. */
  clear: { strokeWidth: 2.2, shapes: [circle(12, 12, 9), path('M9 9l6 6M15 9l-6 6')] },
  /** «Ordena i agrupa»: arrows up and down. */
  sort: { strokeWidth: 2.4, shapes: [path('M8 19V5M4.5 8.5 8 5l3.5 3.5'), path('M16 5v14M12.5 15.5 16 19l3.5-3.5')] },
  back: { strokeWidth: 2.6, shapes: [path('M15 5.5L8.5 12l6.5 6.5')] },
  chevronRight: { strokeWidth: 2.6, shapes: [path('M9 6l6 6-6 6')] },
  chevronDown: { strokeWidth: 2.6, shapes: [path('M6 9l6 6 6-6')] },
  chevronUp: { strokeWidth: 2.6, shapes: [path('M6 15l6-6 6 6')] },
  arrowRight: { strokeWidth: 2.6, shapes: [path('M5 12h13M13 6.5l5.5 5.5-5.5 5.5')] },
  check: { strokeWidth: 3, shapes: [path('M5 12.5l4.5 4.5L19 7.5')] },
  orders: {
    strokeWidth: 2,
    shapes: [path('M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z'), path('M9 8h6M9 12h6M9 16h3.5')],
  },
  deliver: {
    strokeWidth: 2,
    shapes: [path('M4.5 16.5a7.5 7.5 0 0 1 15 0'), path('M2.5 16.5h19M5 19.5h14M12 9V7M10.5 6.5h3')],
  },
  me: { strokeWidth: 2, shapes: [circle(12, 8, 3.6), path('M5 20a7 7 0 0 1 14 0')] },
  more: { strokeWidth: 2.6, shapes: [circle(5, 12, 1.3), circle(12, 12, 1.3), circle(19, 12, 1.3)] },
  pin: {
    strokeWidth: 2.4,
    shapes: [path('M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z'), circle(12, 9.5, 2.5)],
  },
  pickup: { strokeWidth: 2.4, shapes: [path('M5 8h14l-1.2 12H6.2L5 8z'), path('M9 8V6.5a3 3 0 0 1 6 0V8')] },
  onTheSpot: { strokeWidth: 2.4, shapes: [path('M13 3L5 13.5h6L10 21l8-10.5h-6L13 3z')] },
  table: { strokeWidth: 2.4, shapes: [path('M3 9h18M6 9v10M18 9v10M9 14h6')] },
  /** A box: stock («Estoc»). */
  stock: { strokeWidth: 2.2, shapes: [path('M4 7.5L12 3.5l8 4v9l-8 4-8-4z'), path('M4 7.5l8 4 8-4M12 11.5v9')] },
  take: { strokeWidth: 2.4, shapes: [path('M4 10h16l-1.6 9.5H5.6L4 10z'), path('M8.5 10L12 4.5l3.5 5.5')] },
  /**
   * Contactless waves, for card payments on the phone. On iPhone it's Apple's SF Symbol `wave.3.right.circle` instead
   * (see `Glyph`): Apple's review guide (5.5) allows only that symbol on a Tap to Pay on iPhone button, and no custom
   * icon may depict Tap to Pay on iPhone anywhere in the app.
   */
  tapToPay: {
    strokeWidth: 2.2,
    shapes: [path('M8.5 7.5a6 6 0 0 1 0 9M12 5a9.5 9.5 0 0 1 0 14M15.5 2.5a13 13 0 0 1 0 19'), circle(4.5, 12, 1.6)],
  },
  /** A bank card: paying online, on the customer's phone («Pagaments en línia»), and a refund to it. */
  card: { strokeWidth: 2.2, shapes: [rect(2.5, 5, 19, 14, 2.5), path('M2.5 10h19M6.5 15h4')] },
  cash: { strokeWidth: 2.2, shapes: [rect(2.5, 6, 19, 12, 2.5), circle(12, 12, 2.6), path('M6 9.5v5M18 9.5v5')] },
  terminal: {
    strokeWidth: 2.2,
    shapes: [
      rect(5, 2.5, 14, 19, 3),
      path('M8.5 7h7'),
      path('M9 12h.01M12 12h.01M15 12h.01M9 15.5h.01M12 15.5h.01M15 15.5h.01'),
    ],
  },
  qr: {
    strokeWidth: 2.2,
    shapes: [
      rect(3.5, 3.5, 6.5, 6.5, 1.2),
      rect(14, 3.5, 6.5, 6.5, 1.2),
      rect(3.5, 14, 6.5, 6.5, 1.2),
      path('M14 14h2.5v2.5H14zM18 18h2.5v2.5H18z'),
    ],
  },
  gift: {
    strokeWidth: 2.2,
    shapes: [
      rect(3.5, 9, 17, 11.5, 2),
      path('M3.5 13h17M12 9v11.5'),
      path('M12 9c-1.5-3.5-5.5-4-5.5-1.5S10 9 12 9zM12 9c1.5-3.5 5.5-4 5.5-1.5S14 9 12 9z'),
    ],
  },
  backspace: {
    strokeWidth: 2.2,
    shapes: [path('M9 5.5h10.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9L3 12l6-6.5z'), path('M12.5 9.5l5 5M17.5 9.5l-5 5')],
  },
  bell: {
    strokeWidth: 2.4,
    shapes: [path('M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z'), path('M10 20.5a2 2 0 0 0 4 0')],
  },
  lock: { strokeWidth: 2.4, shapes: [rect(5, 11, 14, 10, 2), path('M8 11V8a4 4 0 0 1 8 0v3')] },
  /** Hidden from customers: members only (ADR 0019). An eye, struck through. */
  eyeOff: {
    strokeWidth: 2.4,
    shapes: [
      path('M2.5 12C4.6 7.9 8 5.8 12 5.8s7.4 2.1 9.5 6.2c-2.1 4.1-5.5 6.2-9.5 6.2S4.6 16.1 2.5 12z'),
      circle(12, 12, 2.8),
      path('M4 4l16 16'),
    ],
  },
  undo: { strokeWidth: 2.6, shapes: [path('M9 14L4 9l5-5'), path('M4 9h10a6 6 0 0 1 0 12h-3')] },
  redo: { strokeWidth: 2.6, shapes: [path('M15 14l5-5-5-5'), path('M20 9H10a6 6 0 0 0 0 12h3')] },
  idCard: {
    strokeWidth: 2,
    shapes: [
      rect(2.5, 5, 19, 14, 2.5),
      circle(8.5, 11, 2.2),
      path('M5.2 16.2c.8-1.4 1.9-2 3.3-2s2.5.6 3.3 2M14.5 10h4M14.5 13.5h3'),
    ],
  },
  clock: { strokeWidth: 2.4, shapes: [circle(12, 12, 9), path('M12 7v5l3 2')] },
  info: { strokeWidth: 2.6, shapes: [circle(12, 12, 9), path('M12 11v5M12 7.5v.5')] },
  warning: { strokeWidth: 2.6, shapes: [path('M12 3l10 18H2L12 3z'), path('M12 10v4M12 17.5v.5')] },
  search: { strokeWidth: 2.6, shapes: [circle(11, 11, 6.5), path('M16 16l4.5 4.5')] },
  shield: { strokeWidth: 2.4, shapes: [path('M12 3l8 3v6c0 4.5-3.4 8-8 9c-4.6-1-8-4.5-8-9V6l8-3z')] },
  offline: {
    strokeWidth: 2.4,
    shapes: [
      path('M2.5 8.8a14 14 0 0 1 19 0M5.8 12.3a9.3 9.3 0 0 1 12.4 0M9.2 15.8a4.6 4.6 0 0 1 5.6 0'),
      path('M12 19.5h.01M3.5 3.5l17 17'),
    ],
  },
  /** Connected: the offline glyph's arcs, without the stroke through them. */
  wifi: {
    strokeWidth: 2.4,
    shapes: [
      path('M2.5 8.8a14 14 0 0 1 19 0M5.8 12.3a9.3 9.3 0 0 1 12.4 0M9.2 15.8a4.6 4.6 0 0 1 5.6 0'),
      path('M12 19.5h.01'),
    ],
  },
  mail: { strokeWidth: 2.2, shapes: [rect(3, 5, 18, 14, 2.5), path('M4 7.5l8 5.8 8-5.8')] },
  key: { strokeWidth: 2.4, shapes: [circle(8, 15, 4), path('M11 12l8.5-8.5M16 7l2.5 2.5M14 9l2 2')] },
  calendar: {
    strokeWidth: 2.4,
    shapes: [
      path('M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z'),
      path('M3 10h18M8 3v4M16 3v4'),
    ],
  },
  logout: {
    strokeWidth: 2.4,
    shapes: [path('M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4'), path('M10 16l-4-4 4-4M6 12h10')],
  },
  chart: { strokeWidth: 2.4, shapes: [path('M4 20V10M10 20V4M16 20v-7M21 20H3')] },
  // W9: the manager tools and admin.
  external: {
    strokeWidth: 2.4,
    shapes: [path('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5')],
  },
  download: { strokeWidth: 2.4, shapes: [path('M12 4v11M7 10l5 5 5-5M5 20h14')] },
  upload: { strokeWidth: 2.4, shapes: [path('M12 15V4M7 9l5-5 5 5M5 20h14')] },
  trash: { strokeWidth: 2.2, shapes: [path('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13')] },
  copy: { strokeWidth: 2.2, shapes: [rect(8, 8, 12, 12, 3), path('M16 4H7a3 3 0 0 0-3 3v9')] },
  edit: { strokeWidth: 2.2, shapes: [path('M4 20h4L19 9l-4-4L4 16v4z'), path('M13.5 6.5l4 4')] },
  refresh: {
    strokeWidth: 2.2,
    shapes: [path('M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5')],
  },
  rotateLeft: { strokeWidth: 2.4, shapes: [path('M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4')] },
  rotateRight: { strokeWidth: 2.4, shapes: [path('M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4')] },
  users: {
    strokeWidth: 2.2,
    shapes: [
      circle(9, 8, 3.4),
      path('M3 20a6 6 0 0 1 12 0'),
      path('M16 4.6a3.4 3.4 0 0 1 0 6.8M18 14.2a6 6 0 0 1 3 5.8'),
    ],
  },
  map: {
    strokeWidth: 2.2,
    shapes: [path('M9 4L3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5L9 4z'), path('M9 4v13.5M15 6.5V20')],
  },
  // A tablet on its side: the bar's shared device.
  tablet: { strokeWidth: 2.2, shapes: [rect(2.5, 5, 19, 14, 2.5), path('M10 15.5h4')] },
  station: {
    strokeWidth: 2.2,
    shapes: [path('M3 10h18M5 10v10M19 10v10M3 20h18'), path('M7 10V6.5a5 5 0 0 1 10 0V10')],
  },
  menu: { strokeWidth: 2.4, shapes: [path('M5 6h14M5 12h14M5 18h9')] },
  /** Nova's menu as cards: two tall cards, each with its name line. */
  layoutCards: {
    strokeWidth: 2.2,
    shapes: [rect(3, 3.5, 8, 17, 2.5), rect(13, 3.5, 8, 17, 2.5), path('M5.8 16.5h2.4M15.8 16.5h2.4')],
  },
  /** Nova's menu as the board: tiles with their names under them. */
  layoutBoard: {
    strokeWidth: 2.2,
    shapes: [
      rect(3.5, 3.5, 7, 6, 1.8),
      rect(13.5, 3.5, 7, 6, 1.8),
      rect(3.5, 13, 7, 6, 1.8),
      rect(13.5, 13, 7, 6, 1.8),
      path('M5 11.4h4M15 11.4h4M5 21h4M15 21h4'),
    ],
  },
  /** Nova's menu as the board without names: a grid of small tiles. */
  layoutGrid: {
    strokeWidth: 2,
    shapes: [
      rect(3, 3, 5, 5, 1.4),
      rect(9.5, 3, 5, 5, 1.4),
      rect(16, 3, 5, 5, 1.4),
      rect(3, 9.5, 5, 5, 1.4),
      rect(9.5, 9.5, 5, 5, 1.4),
      rect(16, 9.5, 5, 5, 1.4),
      rect(3, 16, 5, 5, 1.4),
      rect(9.5, 16, 5, 5, 1.4),
      rect(16, 16, 5, 5, 1.4),
    ],
  },
  settings: {
    strokeWidth: 2.2,
    shapes: [
      circle(12, 12, 3),
      path(
        'M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
      ),
    ],
  },
} as const satisfies Record<string, GlyphDefinition>;

/** A rounded rectangle as a path (the mockups' `<rect rx>`). */
function roundedRect(shape: Extract<Shape, { kind: 'rect' }>): string {
  const { x, y, width, height, rx } = shape;
  return [
    `M${String(x + rx)} ${String(y)}`,
    `h${String(width - 2 * rx)}`,
    `a${String(rx)} ${String(rx)} 0 0 1 ${String(rx)} ${String(rx)}`,
    `v${String(height - 2 * rx)}`,
    `a${String(rx)} ${String(rx)} 0 0 1 ${String(-rx)} ${String(rx)}`,
    `h${String(-(width - 2 * rx))}`,
    `a${String(rx)} ${String(rx)} 0 0 1 ${String(-rx)} ${String(-rx)}`,
    `v${String(-(height - 2 * rx))}`,
    `a${String(rx)} ${String(rx)} 0 0 1 ${String(rx)} ${String(-rx)}`,
    'z',
  ].join('');
}

export type GlyphName = keyof typeof glyphs;
function isGlyphName(name: string): name is GlyphName {
  return Object.hasOwn(glyphs, name);
}

export const GLYPH_NAMES: readonly GlyphName[] = Object.keys(glyphs).filter(isGlyphName);

export interface GlyphProps {
  readonly name: GlyphName;
  /** A colour from the theme. */
  readonly color: string;
  readonly size?: number;
  /** Overrides the glyph's own stroke weight. */
  readonly strokeWidth?: number;
}

/** Apple's symbol for Tap to Pay on iPhone, the only icon its buttons may carry (expo-symbols, iOS only). */
const TAP_TO_PAY_SYMBOL = 'wave.3.right.circle';

/** A decorative symbol: it's hidden from screen readers, so the control it sits in carries the label. */
export function Glyph({ name, color, size = 24, strokeWidth }: GlyphProps): ReactNode {
  if (name === 'tapToPay' && Platform.OS === 'ios') {
    return <SymbolView name={TAP_TO_PAY_SYMBOL} tintColor={color} size={size} weight="semibold" aria-hidden />;
  }
  const definition: GlyphDefinition = glyphs[name];
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth ?? definition.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {definition.shapes.map((shape) => {
        switch (shape.kind) {
          case 'path':
            return <Path key={shape.d} d={shape.d} />;
          case 'circle':
            return (
              <Circle
                key={`c${String(shape.cx)},${String(shape.cy)},${String(shape.r)}`}
                cx={shape.cx}
                cy={shape.cy}
                r={shape.r}
              />
            );
          case 'rect': {
            const d = roundedRect(shape);
            return <Path key={d} d={d} />;
          }
        }
      })}
    </Svg>
  );
}
