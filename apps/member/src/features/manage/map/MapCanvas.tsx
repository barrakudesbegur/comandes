import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  PointerType,
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Svg, { Circle, Ellipse, G, Line, Path, Rect as SvgRect, Text as SvgText } from 'react-native-svg';

import { landmarkIcon, LANDMARK_ICONS, type LandmarkIcon } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { fontFamily, useTheme, withAlpha } from '@/theme';
import { drawing } from '@/ui';

import {
  GRID,
  LANDMARK_HEIGHT,
  hasRef,
  hitTest,
  landmarkWidth,
  rectFrom,
  toMap,
  zoomAt,
  type Draft,
  type ItemRef,
  type Point,
  type Rect,
  type View as MapView,
} from './geometry.ts';

/** The landmark icons' strokes (MapBuilder.dc.html › icons()), on a 24-unit grid. */
export const LANDMARK_PATHS: Readonly<Record<LandmarkIcon, string>> = {
  bar: 'M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 10h2a2 2 0 0 1 0 4h-2M8 4v2M11.5 4v2',
  stage: 'M9 18V6l10-2v12M9 18a2 2 0 1 1-4 0a2 2 0 1 1 4 0M19 16a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
  prizes:
    'M5 8h14a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM5.5 12v7a1 1 0 0 0 1 1h11a1 1 0 0 0 ' +
    '1-1v-7M12 8v12M12 8C10.5 5 7.5 4.2 7.5 6.2C7.5 7.4 9 8 12 8C15 8 16.5 7.4 16.5 6.2C16.5 4.2 13.5 5 12 8',
  entrance: 'M14 4h5v16h-5M3 12h11M10 8l4 4-4 4',
  wc: 'M12 3a2 2 0 1 1 0 4a2 2 0 1 1 0-4M9 21v-6H7l2-6h6l2 6h-2v6',
  pin: 'M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21zM12 8.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4',
};

export const LANDMARK_CHOICES: readonly LandmarkIcon[] = LANDMARK_ICONS;

/** A table's colour in the assign mode: its member's pair, with their initial. */
export interface TablePaint {
  readonly fill: string;
  readonly ink: string;
  readonly initial: string;
}

export interface MapCanvasProps {
  readonly draft: Draft;
  readonly mode: 'edit' | 'assign';
  /** Edit mode: what's selected. */
  readonly selection: readonly ItemRef[];
  /** Assign mode: the tables picked. */
  readonly picked: ReadonlySet<string>;
  readonly paint: (tableId: string) => TablePaint | undefined;
  readonly view: MapView;
  readonly onView: (view: MapView) => void;
  /** Dragging on empty map draws a selection box (on touch screens only while «Triar» is on; with a mouse always). */
  readonly marqueeTool: boolean;
  readonly onTap: (ref: ItemRef | undefined, additive: boolean) => void;
  readonly onMoveStart: () => void;
  /** The selection moved by (dx, dy) map units since the drag began. */
  readonly onMove: (dx: number, dy: number) => void;
  readonly onMoveEnd: () => void;
  readonly onMarquee: (rect: Rect, additive: boolean) => void;
  readonly onSize?: (size: { readonly width: number; readonly height: number }) => void;
  readonly accessibilityLabel: string;
}

type Drag =
  | { readonly kind: 'move'; readonly start: Point }
  | { readonly kind: 'marquee'; readonly start: Point; readonly additive: boolean }
  | { readonly kind: 'pan'; readonly start: MapView }
  | { readonly kind: 'none' };

/**
 * The map builder's canvas: the map on a grid, drawn with react-native-svg, moved with Gesture Handler.
 * - Drag a piece to move it (the whole selection moves); drag empty map to pan (touch) or to draw a selection box
 *   (mouse, or the «Triar» tool on touch). Pinch or ctrl-wheel to zoom; wheel or two fingers to pan.
 * - Taps select; with Shift held (web) they add to the selection.
 * Gestures run on the JS thread (`runOnJS`): the map has tens of pieces, and the screen owns its state.
 */
export function MapCanvas({
  draft,
  mode,
  selection,
  picked,
  paint,
  view,
  onView,
  marqueeTool,
  onTap,
  onMoveStart,
  onMove,
  onMoveEnd,
  onMarquee,
  onSize,
  accessibilityLabel,
}: MapCanvasProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [box, setBox] = useState<Rect | undefined>(undefined);
  const dragRef = useRef<Drag>({ kind: 'none' });
  const shiftRef = useShiftKey();
  const pinchRef = useRef<{ view: MapView; focal: Point } | undefined>(undefined);
  const containerRef = useRef<ComponentRef<typeof View>>(null);

  const current = {
    draft,
    mode,
    selection,
    view,
    marqueeTool,
    onTap,
    onMoveStart,
    onMove,
    onMoveEnd,
    onMarquee,
    onView,
  };

  useWheel(containerRef, (event) => {
    if (event.zoom) onView(zoomAt(view, Math.exp(-event.deltaY * 0.01), event.point));
    else onView({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
  });

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    maxPointers: 1,
    onActivate: (event) => {
      const start = { x: event.x - event.translationX, y: event.y - event.translationY };
      const at = toMap(current.view, start);
      const hit = hitTest(current.draft, at);
      const mouse = event.pointerType === PointerType.MOUSE;
      if (current.mode === 'edit' && hit !== undefined && hit.kind !== 'area') {
        if (!hasRef(current.selection, hit)) current.onTap(hit, shiftRef.current);
        dragRef.current = { kind: 'move', start: at };
        current.onMoveStart();
        return;
      }
      if (current.mode === 'edit' && hit?.kind === 'area' && hasRef(current.selection, hit)) {
        dragRef.current = { kind: 'move', start: at };
        current.onMoveStart();
        return;
      }
      if (mouse || current.marqueeTool || current.mode === 'assign') {
        dragRef.current = { kind: 'marquee', start, additive: shiftRef.current || current.mode === 'assign' };
        return;
      }
      dragRef.current = { kind: 'pan', start: current.view };
    },
    onUpdate: (event) => {
      const action = dragRef.current;
      if (action.kind === 'move') {
        current.onMove(event.translationX / current.view.scale, event.translationY / current.view.scale);
      } else if (action.kind === 'pan') {
        current.onView({
          ...action.start,
          x: action.start.x + event.translationX,
          y: action.start.y + event.translationY,
        });
      } else if (action.kind === 'marquee') {
        setBox(rectFrom(action.start, { x: event.x, y: event.y }));
      }
    },
    onDeactivate: (event) => {
      const action = dragRef.current;
      dragRef.current = { kind: 'none' };
      if (action.kind === 'move') current.onMoveEnd();
      if (action.kind === 'marquee') {
        setBox(undefined);
        const a = toMap(current.view, action.start);
        const b = toMap(current.view, { x: event.x, y: event.y });
        current.onMarquee(rectFrom(a, b), action.additive);
      }
    },
  });

  const tap = useTapGesture({
    runOnJS: true,
    maxDistance: 8,
    onDeactivate: (event) => {
      if (event.canceled) return;
      current.onTap(hitTest(current.draft, toMap(current.view, { x: event.x, y: event.y })), shiftRef.current);
    },
  });

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: (event) => {
      pinchRef.current = { view, focal: { x: event.focalX, y: event.focalY } };
    },
    onUpdate: (event) => {
      const start = pinchRef.current;
      if (start === undefined) return;
      const moved: MapView = {
        ...start.view,
        x: start.view.x + event.focalX - start.focal.x,
        y: start.view.y + event.focalY - start.focal.y,
      };
      onView(zoomAt(moved, event.scale, { x: event.focalX, y: event.focalY }));
    },
    onDeactivate: () => {
      pinchRef.current = undefined;
    },
  });

  const gesture = useSimultaneousGestures(pinch, useCompetingGestures(pan, tap));

  const stroke = 1 / view.scale;
  const display = fontFamily('display', 700);
  const body = fontFamily('body', 800);

  return (
    <View
      ref={containerRef}
      {...drawing(accessibilityLabel)}
      onLayout={(event) => {
        const next = { width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height };
        setSize(next);
        onSize?.(next);
      }}
      style={[
        styles.canvas,
        { backgroundColor: colors.surface2, borderRadius: theme.radii.card, boxShadow: boxShadow(theme.shadows.card) },
      ]}
    >
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} collapsable={false}>
          {size.width > 0 ? (
            <Svg width={size.width} height={size.height}>
              <G transform={`translate(${String(view.x)} ${String(view.y)}) scale(${String(view.scale)})`}>
                <SvgRect {...at(0, 0)} width={draft.width} height={draft.height} fill={colors.surface} rx={8} />
                <Grid width={draft.width} height={draft.height} color={colors.line} stroke={stroke} />
                {draft.areas.map((area, index) => {
                  const chosen = mode === 'edit' && hasRef(selection, { kind: 'area', id: area.id });
                  const tint =
                    [colors.catMix, colors.catDrink, colors.catFood, colors.catBeer, colors.catCard][index % 5] ??
                    colors.catMix;
                  return (
                    <G key={area.id}>
                      <SvgRect
                        {...at(area.x, area.y)}
                        width={area.width}
                        height={area.height}
                        rx={24}
                        fill={withAlpha(tint, 0.8)}
                        stroke={chosen ? colors.focus : colors.text3}
                        strokeOpacity={chosen ? 1 : 0.45}
                        strokeWidth={chosen ? 3 : 2}
                        {...(index === 0 ? {} : { strokeDasharray: '8 6' })}
                      />
                      <SvgText {...at(area.x + 16, area.y + 30)} fontFamily={display} fontSize={22} fill={colors.text}>
                        {area.label}
                      </SvgText>
                    </G>
                  );
                })}
                {draft.landmarks.map((landmark) => {
                  const chosen = mode === 'edit' && hasRef(selection, { kind: 'landmark', id: landmark.id });
                  const width = landmarkWidth(landmark.label);
                  const left = landmark.x - width / 2;
                  const top = landmark.y - LANDMARK_HEIGHT / 2;
                  return (
                    <G key={landmark.id}>
                      <SvgRect
                        {...at(left, top)}
                        width={width}
                        height={LANDMARK_HEIGHT}
                        rx={LANDMARK_HEIGHT / 2}
                        fill={chosen ? colors.primary : colors.surface}
                        stroke={chosen ? colors.focus : colors.line}
                        strokeWidth={chosen ? 3 : 2}
                      />
                      <Circle cx={left + 22} cy={landmark.y} r={18} fill={chosen ? colors.surface : colors.infoBg} />
                      <G
                        transform={`translate(${String(left + 12)} ${String(landmark.y - 10)}) scale(${String(20 / 24)})`}
                      >
                        <Path
                          d={LANDMARK_PATHS[landmarkIcon(landmark.icon)]}
                          stroke={colors.infoText}
                          strokeWidth={2.2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          fill="none"
                        />
                      </G>
                      <SvgText
                        {...at(left + 46, landmark.y + 5)}
                        fontFamily={body}
                        fontSize={15}
                        fill={chosen ? colors.onPrimary : colors.text}
                      >
                        {landmark.label}
                      </SvgText>
                    </G>
                  );
                })}
                {draft.tables.map((table) => {
                  const chosen = mode === 'edit' && hasRef(selection, { kind: 'table', id: table.id });
                  const member = mode === 'assign' ? paint(table.id) : undefined;
                  const isPicked = mode === 'assign' && picked.has(table.id);
                  const fill = chosen ? colors.primary : (member?.fill ?? colors.surface);
                  const ink = chosen ? colors.onPrimary : (member?.ink ?? colors.text);
                  const outline =
                    chosen || isPicked
                      ? colors.focus
                      : mode === 'assign' && member === undefined
                        ? colors.text3
                        : colors.line;
                  const shape =
                    table.shape === 'round' ? (
                      <Ellipse
                        cx={table.x}
                        cy={table.y}
                        rx={table.width / 2}
                        ry={table.height / 2}
                        fill={fill}
                        stroke={outline}
                        strokeWidth={chosen || isPicked ? 3 : 2}
                        {...(mode === 'assign' && member === undefined ? { strokeDasharray: '5 4' } : {})}
                      />
                    ) : (
                      <SvgRect
                        {...at(table.x - table.width / 2, table.y - table.height / 2)}
                        width={table.width}
                        height={table.height}
                        rx={14}
                        fill={fill}
                        stroke={outline}
                        strokeWidth={chosen || isPicked ? 3 : 2}
                        {...(mode === 'assign' && member === undefined ? { strokeDasharray: '5 4' } : {})}
                      />
                    );
                  return (
                    <G key={table.id}>
                      <G transform={`rotate(${String(table.rotation)} ${String(table.x)} ${String(table.y)})`}>
                        {shape}
                      </G>
                      {chosen || isPicked ? (
                        table.shape === 'round' ? (
                          <Ellipse
                            cx={table.x}
                            cy={table.y}
                            rx={table.width / 2 + 6}
                            ry={table.height / 2 + 6}
                            fill="none"
                            stroke={colors.focus}
                            strokeOpacity={0.5}
                            strokeWidth={2}
                          />
                        ) : null
                      ) : null}
                      <SvgText
                        {...at(table.x, table.y + 7)}
                        fontFamily={display}
                        fontSize={19}
                        textAnchor="middle"
                        fill={ink}
                      >
                        {table.label}
                      </SvgText>
                      {member === undefined ? null : (
                        <G>
                          <Circle
                            cx={table.x + table.width / 2 - 2}
                            cy={table.y - table.height / 2 + 2}
                            r={12}
                            fill={colors.surface}
                            stroke={colors.line}
                            strokeWidth={1}
                          />
                          <SvgText
                            {...at(table.x + table.width / 2 - 2, table.y - table.height / 2 + 6.5)}
                            fontFamily={body}
                            fontSize={12}
                            textAnchor="middle"
                            fill={colors.text}
                          >
                            {member.initial}
                          </SvgText>
                        </G>
                      )}
                      {isPicked ? (
                        <G>
                          <Circle
                            cx={table.x - table.width / 2 + 2}
                            cy={table.y + table.height / 2 - 2}
                            r={12}
                            fill={colors.primary}
                            stroke={colors.surface}
                            strokeWidth={2}
                          />
                          <Path
                            d={`M${String(table.x - table.width / 2 - 4)} ${String(table.y + table.height / 2 - 2)}l4 4 7-8`}
                            stroke={colors.onPrimary}
                            strokeWidth={2.6}
                            fill="none"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </G>
                      ) : null}
                    </G>
                  );
                })}
              </G>
              {box === undefined ? null : (
                <SvgRect
                  {...at(box.x, box.y)}
                  width={box.width}
                  height={box.height}
                  fill={withAlpha(colors.primary, 0.12)}
                  stroke={colors.primary}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                />
              )}
            </Svg>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
}

/** x and y as one spread: react-native-svg's types also offer a deprecated `x`/`y` translate on groups. */
function at(x: number, y: number): { readonly x: number; readonly y: number } {
  return { x, y };
}

function Grid({
  width,
  height,
  color,
  stroke,
}: {
  readonly width: number;
  readonly height: number;
  readonly color: string;
  readonly stroke: number;
}): ReactNode {
  const lines: ReactNode[] = [];
  for (let x = GRID; x < width; x += GRID) {
    lines.push(<Line key={`x${String(x)}`} x1={x} y1={0} x2={x} y2={height} stroke={color} strokeWidth={stroke} />);
  }
  for (let y = GRID; y < height; y += GRID) {
    lines.push(<Line key={`y${String(y)}`} x1={0} y1={y} x2={width} y2={y} stroke={color} strokeWidth={stroke} />);
  }
  return <G>{lines}</G>;
}

// The web's mouse and keyboard ------------------------------------------------------------------------------------

/** Whether Shift is held, on the web (taps don't carry modifier keys). Always false on native. */
function useShiftKey(): { readonly current: boolean } {
  const heldRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const down = (event: KeyboardEvent): void => {
      heldRef.current = event.shiftKey;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', down);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', down);
    };
  }, []);
  return heldRef;
}

interface WheelChange {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly zoom: boolean;
  readonly point: Point;
}

/**
 * The mouse wheel and the trackpad on the web: scrolling pans, ctrl/⌘ + wheel (and a trackpad's pinch, which
 * browsers send as ctrl + wheel) zooms about the pointer. React Native Web's View is a DOM element there.
 */
function useWheel(
  target: { readonly current: ComponentRef<typeof View> | null },
  onWheel: (change: WheelChange) => void,
): void {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node: unknown = target.current;
    if (!(typeof HTMLElement !== 'undefined' && node instanceof HTMLElement)) return;
    const listener = (event: WheelEvent): void => {
      event.preventDefault();
      const box = node.getBoundingClientRect();
      onWheel({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        zoom: event.ctrlKey || event.metaKey,
        point: { x: event.clientX - box.left, y: event.clientY - box.top },
      });
    };
    node.addEventListener('wheel', listener, { passive: false });
    return () => {
      node.removeEventListener('wheel', listener);
    };
  }, [target, onWheel]);
}

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    minHeight: 280,
    overflow: 'hidden',
  },
});
