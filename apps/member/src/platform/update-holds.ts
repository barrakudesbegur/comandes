import { useEffect } from 'react';

/**
 * Holds keep a downloaded update from applying while a reload would hurt (updates.ts, update-rules.ts): a payment
 * being taken, a sheet or dialog open, edits not saved yet. Free of React Native, so it's unit tested.
 *
 *     useHoldUpdates(open);                  // while a component shows something half done
 *     const release = holdUpdates();         // around an async step: release it in a `finally`
 *
 * A hold only delays an update; the «Actualitza» banner says one is waiting.
 */
let held = 0;

/** Holds updates until the returned function is called. Calling it again does nothing. */
export function holdUpdates(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
  };
}

/** How many holds there are now. */
export function heldUpdates(): number {
  return held;
}

/** Holds updates while `active` is true and the calling component is mounted. */
export function useHoldUpdates(active: boolean): void {
  useEffect(() => (active ? holdUpdates() : undefined), [active]);
}
