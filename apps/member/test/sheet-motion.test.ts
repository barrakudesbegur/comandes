import { describe, expect, it } from 'vitest';

import {
  backAction,
  CLOSE_VELOCITY,
  edgeSwipeCommits,
  followFinger,
  releaseOutcome,
  restOffsets,
  RUBBER_BAND,
  sheetTakesDrag,
  stepDirection,
} from '../src/ui/sheet-motion.ts';

describe('where a sheet rests', () => {
  it('fits its content without snap points', () => {
    expect(restOffsets(800, undefined)).toEqual([0]);
    expect(restOffsets(800, [])).toEqual([0]);
  });

  it('measures each snap point down from the highest, capped at 92 % of the window', () => {
    expect(restOffsets(1000, [0.5, 0.92])).toEqual([0, 420]);
    expect(restOffsets(1000, [0.99, 0.5])).toEqual([0, 420]);
    expect(restOffsets(1000, [0.94])).toEqual([0]);
  });
});

describe('following the finger', () => {
  it('follows down and stops at fully open going up', () => {
    expect(followFinger(140, 0, true)).toBe(140);
    expect(followFinger(-30, 0, true)).toBe(0);
  });

  it('stretches below its lowest rest point when it can’t close', () => {
    expect(followFinger(100, 0, false)).toBe(100 * RUBBER_BAND);
    expect(followFinger(300, 200, false)).toBe(200 + 100 * RUBBER_BAND);
    expect(followFinger(150, 200, false)).toBe(150);
  });
});

describe('sharing a drag with the content’s scroll', () => {
  const open = { offset: 0, scrollY: 0, inContent: true };

  it('always follows outside the content (handle, header, footer)', () => {
    expect(sheetTakesDrag({ ...open, dy: -4, scrollY: 300, inContent: false })).toBe(true);
    expect(sheetTakesDrag({ ...open, dy: 4, scrollY: 300, inContent: false })).toBe(true);
  });

  it('lets the content scroll back to its top before the sheet follows down', () => {
    expect(sheetTakesDrag({ ...open, dy: 6, scrollY: 120 })).toBe(false);
    expect(sheetTakesDrag({ ...open, dy: 6, scrollY: 0 })).toBe(true);
  });

  it('scrolls the content up when the sheet is fully open', () => {
    expect(sheetTakesDrag({ ...open, dy: -6 })).toBe(false);
  });

  it('keeps following while the sheet is below fully open, either way', () => {
    expect(sheetTakesDrag({ ...open, offset: 40, dy: -6 })).toBe(true);
    expect(sheetTakesDrag({ ...open, offset: 40, dy: 6, scrollY: 50 })).toBe(true);
  });
});

describe('letting go', () => {
  const base = { rests: [0], dismissible: true, height: 700 };

  it('closes when flung down', () => {
    expect(releaseOutcome({ ...base, offset: 30, velocityY: CLOSE_VELOCITY + 1 })).toEqual({ kind: 'close' });
    expect(releaseOutcome({ ...base, offset: 2, velocityY: 2400 })).toEqual({ kind: 'close' });
  });

  it('springs back from a slow drag or a twitch', () => {
    expect(releaseOutcome({ ...base, offset: 30, velocityY: CLOSE_VELOCITY - 1 })).toEqual({ kind: 'rest', offset: 0 });
    expect(releaseOutcome({ ...base, offset: 2, velocityY: CLOSE_VELOCITY + 10 })).toEqual({ kind: 'rest', offset: 0 });
  });

  it('closes when dragged well down, and springs back when not', () => {
    expect(releaseOutcome({ ...base, offset: 130, velocityY: 0 })).toEqual({ kind: 'close' });
    expect(releaseOutcome({ ...base, offset: 90, velocityY: 0 })).toEqual({ kind: 'rest', offset: 0 });
  });

  it('needs less for a short sheet, but never a nudge', () => {
    expect(releaseOutcome({ ...base, height: 240, offset: 85, velocityY: 0 })).toEqual({ kind: 'close' });
    expect(releaseOutcome({ ...base, height: 90, offset: 40, velocityY: 0 })).toEqual({ kind: 'rest', offset: 0 });
  });

  it('never closes a sheet that can’t close now', () => {
    expect(releaseOutcome({ ...base, dismissible: false, offset: 300, velocityY: 2000 })).toEqual({
      kind: 'rest',
      offset: 0,
    });
  });

  it('picks the rest point its fling carries it to', () => {
    const snaps = { ...base, rests: [0, 400], height: 900 };
    expect(releaseOutcome({ ...snaps, offset: 150, velocityY: 0 })).toEqual({ kind: 'rest', offset: 0 });
    expect(releaseOutcome({ ...snaps, offset: 150, velocityY: 800 })).toEqual({ kind: 'rest', offset: 400 });
    expect(releaseOutcome({ ...snaps, offset: 300, velocityY: -1200 })).toEqual({ kind: 'rest', offset: 0 });
    expect(releaseOutcome({ ...snaps, offset: 10, velocityY: 3000 })).toEqual({ kind: 'rest', offset: 400 });
    expect(releaseOutcome({ ...snaps, offset: 420, velocityY: 1500 })).toEqual({ kind: 'close' });
  });
});

describe('steps', () => {
  it('slides forward into a deeper step and back into a shallower one', () => {
    expect(stepDirection({ key: 'methods', depth: 0 }, { key: 'cash', depth: 1 })).toBe('forward');
    expect(stepDirection({ key: 'cash', depth: 1 }, { key: 'methods', depth: 0 })).toBe('back');
    expect(stepDirection({ key: 'cash', depth: 1 }, { key: 'qr', depth: 1 })).toBe('swap');
  });

  it('doesn’t move on the first step or the same one', () => {
    expect(stepDirection(undefined, { key: 'methods', depth: 0 })).toBe('none');
    expect(stepDirection({ key: 'cash', depth: 1 }, { key: 'cash', depth: 1 })).toBe('none');
  });
});

describe('swiping back from the edge (iOS)', () => {
  it('goes back past a third of the width, or when flung', () => {
    expect(edgeSwipeCommits(150, 0, 390)).toBe(true);
    expect(edgeSwipeCommits(100, 0, 390)).toBe(false);
    expect(edgeSwipeCommits(40, 800, 390)).toBe(true);
    expect(edgeSwipeCommits(10, 800, 390)).toBe(false);
  });
});

describe('back', () => {
  it('closes the keyboard first', () => {
    expect(backAction({ keyboardUp: true, canGoBack: true, dismissible: true })).toBe('keyboard');
  });

  it('goes one step back before it closes', () => {
    expect(backAction({ keyboardUp: false, canGoBack: true, dismissible: true })).toBe('step');
    expect(backAction({ keyboardUp: false, canGoBack: true, dismissible: false })).toBe('step');
    expect(backAction({ keyboardUp: false, canGoBack: false, dismissible: true })).toBe('close');
  });

  it('keeps a sheet that can’t close now', () => {
    expect(backAction({ keyboardUp: false, canGoBack: false, dismissible: false })).toBe('none');
  });
});
