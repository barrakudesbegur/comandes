import { describe, expect, it } from 'vitest';

import {
  ACTING_IDLE_MS,
  ACTIVE_PERSIST_MS,
  idleTick,
  shouldPersistActive,
  startActiveAt,
} from '../src/features/bar/idle.ts';

/**
 * A shared tablet goes back to «Ningú» after five minutes untouched (screens.md › Who is acting), never mid-flow, and
 * judged by timestamps, so sleeping through the timer still clears it on waking.
 */
const T = Date.parse('2026-12-27T22:00:00.000Z');
const minutes = (n: number): number => n * 60_000;

describe('a shared tablet left alone', () => {
  it('keeps its acting member for five minutes after the last touch, then clears', () => {
    expect(ACTING_IDLE_MS).toBe(minutes(5));
    const lastTouchAt = T;
    expect(idleTick(T, { now: T + minutes(4), busy: false, lastTouchAt })).toEqual({ lastActiveAt: T, clear: false });
    expect(idleTick(T, { now: T + minutes(5), busy: false, lastTouchAt }).clear).toBe(true);
  });

  it('counts a touch as activity: the five minutes start again', () => {
    const touched = T + minutes(4);
    const tick = idleTick(T, { now: T + minutes(6), busy: false, lastTouchAt: touched });
    expect(tick).toEqual({ lastActiveAt: touched, clear: false });
    expect(idleTick(tick.lastActiveAt, { now: touched + minutes(5), busy: false, lastTouchAt: touched }).clear).toBe(
      true,
    );
  });

  it('never clears mid-flow, and counts from when the last flow closed', () => {
    // «Venda» open for twenty minutes without a touch: still Pau's.
    let active = T;
    for (const at of [minutes(5), minutes(10), minutes(20)]) {
      const tick = idleTick(active, { now: T + at, busy: true, lastTouchAt: T });
      expect(tick.clear).toBe(false);
      active = tick.lastActiveAt;
    }
    expect(active).toBe(T + minutes(20));
    // It closed: five minutes from then, not from the last touch.
    expect(idleTick(active, { now: T + minutes(24), busy: false, lastTouchAt: T }).clear).toBe(false);
    expect(idleTick(active, { now: T + minutes(25), busy: false, lastTouchAt: T }).clear).toBe(true);
  });

  it('clears at once on waking after more than five minutes asleep, with no timer having fired', () => {
    // The last look was just before sleeping; the next one is on waking, an hour later.
    expect(idleTick(T, { now: T + minutes(60), busy: false, lastTouchAt: T - 1000 }).clear).toBe(true);
    // Asleep with a payment open: the flow wins.
    expect(idleTick(T, { now: T + minutes(60), busy: true, lastTouchAt: T - 1000 }).clear).toBe(false);
  });

  it('works with no touch yet since the app started', () => {
    expect(idleTick(T, { now: T + minutes(1), busy: false, lastTouchAt: undefined })).toEqual({
      lastActiveAt: T,
      clear: false,
    });
  });
});

describe('a cold start', () => {
  it('starts the count from when the stored pick was last active, so a tablet left for hours starts on «Ningú»', () => {
    const pickedAt = new Date(T).toISOString();
    const activeAt = new Date(T + minutes(30)).toISOString();
    expect(startActiveAt({ pickedAt, activeAt }, T + minutes(90))).toBe(T + minutes(30));
    // Stored before the rule: when it was picked.
    expect(startActiveAt({ pickedAt }, T + minutes(90))).toBe(T);
    const start = startActiveAt({ pickedAt, activeAt }, T + minutes(90));
    expect(idleTick(start, { now: T + minutes(90), busy: false, lastTouchAt: undefined }).clear).toBe(true);
    // A reload a moment after the last touch (an update) keeps the pick.
    expect(idleTick(start, { now: T + minutes(31), busy: false, lastTouchAt: undefined }).clear).toBe(false);
  });

  it('counts from now with no pick, or a stored time it can’t read, or one in the future', () => {
    expect(startActiveAt(undefined, T)).toBe(T);
    expect(startActiveAt({ pickedAt: 'not a time' }, T)).toBe(T);
    expect(startActiveAt({ pickedAt: new Date(T + minutes(10)).toISOString() }, T)).toBe(T);
  });

  it('writes the last activity down every half minute, not on every look', () => {
    expect(shouldPersistActive(T, T + ACTIVE_PERSIST_MS - 1)).toBe(false);
    expect(shouldPersistActive(T, T + ACTIVE_PERSIST_MS)).toBe(true);
  });
});
