import {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutUp,
  LinearTransition,
  ReduceMotion,
  ZoomIn,
  type WithSpringConfig,
} from 'react-native-reanimated';

/**
 * The app's motion (CLAUDE.md › UI): quick springs, 150–300 ms, for things that mean something (an arrival, a state
 * change, success, the cart bump, a sheet). Every preset follows the system's reduced-motion setting: with it on,
 * animations jump to their end.
 *
 * Durations are Reanimated 4's perceptual durations; `dampingRatio` 1 settles without overshoot, lower bounces.
 */
export const springs = {
  /** A press: buttons, cards and chips scaling down under the finger. */
  press: { duration: 150, dampingRatio: 0.7, reduceMotion: ReduceMotion.System },
  /** A state change: a tab's dot, a segmented control's thumb, a chip turning grape. */
  snappy: { duration: 220, dampingRatio: 0.86, reduceMotion: ReduceMotion.System },
  /** Something that moves a long way: a sheet, a toast, a list reflowing. */
  gentle: { duration: 300, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** A celebration: the cart bump, the success check, a badge count going up. */
  bouncy: { duration: 280, dampingRatio: 0.5, reduceMotion: ReduceMotion.System },
} as const satisfies Record<string, WithSpringConfig>;

/** How much a pressed control shrinks. */
export const PRESS_SCALE = 0.97;

/**
 * Layout animations for list items, given to `Animated.View`'s `entering`, `exiting` and `layout`:
 *
 *     <Animated.View entering={listItem.entering} exiting={listItem.exiting} layout={listItem.layout}>
 */
export const listItem = {
  entering: FadeInDown.springify()
    .duration(springs.snappy.duration)
    .dampingRatio(springs.snappy.dampingRatio)
    .reduceMotion(ReduceMotion.System),
  exiting: FadeOutUp.duration(150).reduceMotion(ReduceMotion.System),
  layout: LinearTransition.springify()
    .duration(springs.gentle.duration)
    .dampingRatio(1)
    .reduceMotion(ReduceMotion.System),
};

/** A new thing arriving that people should notice: a ticket in the bar view, an order ready to take. */
export const arrival = {
  entering: ZoomIn.springify().duration(springs.bouncy.duration).dampingRatio(0.62).reduceMotion(ReduceMotion.System),
  exiting: FadeOut.duration(150).reduceMotion(ReduceMotion.System),
};

/** A plain fade, for content swapping in place (a loaded list replacing its skeleton). */
export const fade = {
  entering: FadeIn.duration(180).reduceMotion(ReduceMotion.System),
  exiting: FadeOut.duration(120).reduceMotion(ReduceMotion.System),
};
