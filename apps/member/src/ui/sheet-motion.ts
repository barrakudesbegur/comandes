/**
 * The rules behind a Sheet's drag, its release and its back (Sheet.tsx), kept pure for their tests
 * (test/sheet-motion.test.ts). The gesture functions are worklets: the Sheet calls them on the UI thread while the
 * finger moves, and vitest calls them as plain functions.
 *
 * Offsets are how far down the sheet sits, in points: 0 is fully open (its highest rest point, or all of its
 * content), and it grows as the sheet goes down.
 */

/** The tallest a sheet gets, as a fraction of the window. */
export const MAX_FRACTION = 0.92;
/** Dragged this far below its lowest rest point, it closes when let go (or less, for a short sheet). */
export const CLOSE_DISTANCE = 120;
/** Let go moving down at least this fast (points per second), and its fling carrying it past the close distance, it closes. */
export const CLOSE_VELOCITY = 900;
/** How far ahead a fling carries the sheet when picking where it rests (seconds of its release speed). */
export const PROJECTION = 0.12;
/** How much of a drag below its lowest rest point a sheet that can't close now follows: it stretches, then springs back. */
export const RUBBER_BAND = 0.3;
/** The scroll offset that still counts as «at the top» (sub-pixel scroll positions on Android). */
const AT_TOP = 0.5;

/** Where a sheet can rest, as offsets from fully open, the highest first (0). */
export function restOffsets(windowHeight: number, snapPoints: readonly number[] | undefined): readonly number[] {
  const maxHeight = windowHeight * MAX_FRACTION;
  const stops = (snapPoints ?? [])
    .map((fraction) => Math.min(maxHeight, windowHeight * fraction))
    .sort((a, b) => b - a);
  const top = stops[0];
  if (top === undefined) return [0];
  return [...new Set(stops.map((stop) => top - stop))];
}

/** Where the sheet is while the finger drags it: it follows, except below its lowest rest point when it can't close. */
export function followFinger(next: number, lowest: number, dismissible: boolean): number {
  'worklet';
  const past = next - lowest;
  return Math.max(0, dismissible || past <= 0 ? next : lowest + past * RUBBER_BAND);
}

export interface DragContext {
  /** The sheet's offset now. */
  readonly offset: number;
  /** How far the finger moved since the last update: down is positive. */
  readonly dy: number;
  /** The content's scroll offset (0 at its top). */
  readonly scrollY: number;
  /** Whether the finger went down on the scrolling content (not the header, the handle or the footer). */
  readonly inContent: boolean;
}

/**
 * Whether the sheet follows this bit of a drag, or leaves it to the content's scroll (iOS's sheets): outside the
 * content it always follows; on the content it follows going down only once the content is at its top, and going up
 * only while the sheet isn't fully open (scroll first, then the sheet).
 */
export function sheetTakesDrag({ offset, dy, scrollY, inContent }: DragContext): boolean {
  'worklet';
  if (!inContent) return true;
  if (offset > AT_TOP) return true;
  return dy > 0 && scrollY <= AT_TOP;
}

export interface Release {
  /** Where the sheet is when the finger lets go. */
  readonly offset: number;
  /** Its speed then, down positive (points per second). */
  readonly velocityY: number;
  readonly rests: readonly number[];
  readonly dismissible: boolean;
  /** The sheet's height when fully open, for a short sheet's close distance. */
  readonly height: number;
}

export type ReleaseOutcome = { readonly kind: 'close' } | { readonly kind: 'rest'; readonly offset: number };

/**
 * Where a released sheet goes: it closes when dragged well below its lowest rest point (a third of a short sheet is
 * enough), or flung down past it, and otherwise rests at the point nearest to where its fling would carry it (a fling
 * down from the top of a sheet with two heights goes to the lower one, as on iOS).
 */
export function releaseOutcome({ offset, velocityY, rests, dismissible, height }: Release): ReleaseOutcome {
  'worklet';
  let lowest = 0;
  for (const rest of rests) lowest = Math.max(lowest, rest);
  const distance = Math.min(CLOSE_DISTANCE, Math.max(48, height / 3));
  const projected = offset + velocityY * PROJECTION;
  const flung = velocityY > CLOSE_VELOCITY && projected - lowest > distance;
  if (dismissible && (flung || offset - lowest > distance)) return { kind: 'close' };
  let nearest = rests[0] ?? 0;
  for (const rest of rests) {
    if (Math.abs(rest - projected) < Math.abs(nearest - projected)) nearest = rest;
  }
  return { kind: 'rest', offset: nearest };
}

/** The strip along the sheet's leading edge where iOS's swipe back starts (points). */
export const EDGE_WIDTH = 28;
const EDGE_VELOCITY = 500;

/**
 * Whether a swipe from the leading edge goes one step back when let go (iOS's navigation): past about a third of the
 * sheet's width, or flung that way.
 */
export function edgeSwipeCommits(translationX: number, velocityX: number, width: number): boolean {
  'worklet';
  return translationX > width * 0.35 || (velocityX > EDGE_VELOCITY && translationX > 24);
}

export interface StepSnapshot {
  readonly key: string;
  readonly depth: number;
}

export type StepDirection = 'none' | 'forward' | 'back' | 'swap';

/** How the content moves when the step changes: deeper slides in from the trailing edge, shallower from the leading. */
export function stepDirection(previous: StepSnapshot | undefined, next: StepSnapshot | undefined): StepDirection {
  if (previous === undefined || next === undefined || previous.key === next.key) return 'none';
  if (next.depth > previous.depth) return 'forward';
  if (next.depth < previous.depth) return 'back';
  return 'swap';
}

export interface BackContext {
  /** The sheet is past its first step: it has a back. */
  readonly canGoBack: boolean;
  readonly dismissible: boolean;
  /** Android's keyboard is up (its back closes the keyboard; React Native also reports it to the Modal). */
  readonly keyboardUp: boolean;
}

export type BackAction = 'keyboard' | 'step' | 'close' | 'none';

/**
 * What Android's back, Esc on the web and VoiceOver's escape do: close the keyboard first (react/react-native#60121:
 * one back press with the keyboard up also closes the Modal), then go one step back, and only at the first step close
 * (or ask to). A sheet that can't close now keeps the back.
 */
export function backAction({ canGoBack, dismissible, keyboardUp }: BackContext): BackAction {
  if (keyboardUp) return 'keyboard';
  if (canGoBack) return 'step';
  return dismissible ? 'close' : 'none';
}
