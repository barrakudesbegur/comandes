import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

/**
 * One clock for the whole bar view: the age timers and the «Nova» tags read it, so a queue of thirty tickets wakes
 * React once per tick, not thirty times. It ticks every 10 s (an age is shown in whole minutes, so it's never more
 * than 10 s late) and at once when the app comes back to the foreground.
 */
const TICK_MS = 10_000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function tick(): void {
  now = Date.now();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === undefined) {
    tick();
    timer = setInterval(tick, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const read = (): number => now;

/** The current time, as of the last tick. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, read, read);
}

/** Ticks as soon as the app is back in the foreground, so timers don't show the time it went to sleep. */
export function useClockOnForeground(): void {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      subscription.remove();
    };
  }, []);
}
