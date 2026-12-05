import { describe, expect, it } from 'vitest';

import {
  CHECK_EVERY_MS,
  COLD_START_MS,
  IDLE_MS,
  PICKER_IDLE_MS,
  RELOAD_GAP_MS,
  canApplyAtColdStart,
  canApplyNow,
  idleNeeded,
  manualApply,
  reloadAllowed,
  shouldCheck,
  type ApplyState,
  type ColdStartState,
} from '@/platform/update-rules';

const NOW = 10_000_000;

/** In a sale on Nova, untouched long enough, nothing unsent or held, the last reload long ago. */
const idle: ApplyState = {
  pending: true,
  active: true,
  now: NOW,
  unsent: 0,
  holds: 0,
  typing: false,
  lastReload: NOW - 3_600_000,
  pathname: '/ev_1/nova',
  lastTouch: NOW - IDLE_MS,
};

/** Just launched, untouched, the update downloaded within the first seconds. */
const coldStart: ColdStartState = {
  pending: true,
  active: true,
  now: NOW,
  unsent: 0,
  holds: 0,
  typing: false,
  lastReload: undefined,
  launchedAt: NOW - 4_000,
  touched: false,
};

describe('shouldCheck', () => {
  const due = { now: NOW, lastCheck: NOW - CHECK_EVERY_MS, active: true, busy: false };

  it('looks every minute in the foreground', () => {
    expect(CHECK_EVERY_MS).toBe(60_000);
    expect(shouldCheck(due)).toBe(true);
    expect(shouldCheck({ ...due, lastCheck: NOW - CHECK_EVERY_MS + 1 })).toBe(false);
  });

  it('looks at once on coming back after a minute or more, however long it was away', () => {
    expect(shouldCheck({ ...due, lastCheck: NOW - 3_600_000 })).toBe(true);
  });

  it('never in the background', () => {
    expect(shouldCheck({ ...due, active: false })).toBe(false);
  });

  it('one check at a time: not while one is running, or expo-updates is checking or downloading', () => {
    expect(shouldCheck({ ...due, busy: true })).toBe(false);
  });
});

describe('reloadAllowed', () => {
  it('allows the first reload', () => {
    expect(reloadAllowed(NOW, undefined)).toBe(true);
  });

  it('never twice within a minute, so a reload loop is impossible', () => {
    expect(RELOAD_GAP_MS).toBe(60_000);
    expect(reloadAllowed(NOW, NOW - RELOAD_GAP_MS + 1)).toBe(false);
    expect(reloadAllowed(NOW, NOW)).toBe(false);
    expect(reloadAllowed(NOW, NOW - RELOAD_GAP_MS)).toBe(true);
  });

  it('a clock set back a long way doesn’t block updates for hours', () => {
    expect(reloadAllowed(NOW, NOW + 3_600_000)).toBe(true);
    expect(reloadAllowed(NOW, NOW + 1_000)).toBe(false);
  });
});

describe('idleNeeded', () => {
  it('waits 20 s anywhere, 8 s on the event picker', () => {
    expect(idleNeeded('/ev_1/nova')).toBe(IDLE_MS);
    expect(IDLE_MS).toBe(20_000);
    expect(idleNeeded('/events')).toBe(PICKER_IDLE_MS);
    expect(PICKER_IDLE_MS).toBe(8_000);
  });
});

describe('canApplyNow', () => {
  it('applies on any screen once it has gone untouched for 20 s, with nothing in the way', () => {
    for (const pathname of ['/ev_1/nova', '/ev_1/bar', '/ev_1/comandes/or_1', '/ev_1/per-portar', '/events']) {
      expect(canApplyNow({ ...idle, pathname })).toBe(true);
    }
  });

  it('waits for 20 s without a touch', () => {
    expect(canApplyNow({ ...idle, lastTouch: NOW - IDLE_MS + 1 })).toBe(false);
  });

  it('waits only 8 s on the event picker', () => {
    expect(canApplyNow({ ...idle, pathname: '/events', lastTouch: NOW - PICKER_IDLE_MS })).toBe(true);
    expect(canApplyNow({ ...idle, pathname: '/events', lastTouch: NOW - PICKER_IDLE_MS + 1 })).toBe(false);
  });

  it('waits until every change is sent, paused ones included', () => {
    expect(canApplyNow({ ...idle, unsent: 1 })).toBe(false);
  });

  it('waits while something holds it: a payment, a sheet, unsaved edits', () => {
    expect(canApplyNow({ ...idle, holds: 1 })).toBe(false);
  });

  it('waits while a field is being typed in', () => {
    expect(canApplyNow({ ...idle, typing: true })).toBe(false);
  });

  it('waits a minute after the last reload', () => {
    expect(canApplyNow({ ...idle, lastReload: NOW - 30_000 })).toBe(false);
  });

  it('needs a downloaded update and the app in the foreground', () => {
    expect(canApplyNow({ ...idle, pending: false })).toBe(false);
    expect(canApplyNow({ ...idle, active: false })).toBe(false);
  });
});

describe('canApplyAtColdStart', () => {
  it('applies at once, without the idle time, right after launch when nobody has touched the app', () => {
    expect(canApplyAtColdStart(coldStart)).toBe(true);
    expect(canApplyAtColdStart({ ...coldStart, launchedAt: NOW - COLD_START_MS })).toBe(true);
  });

  it('only within the first 15 s', () => {
    expect(COLD_START_MS).toBe(15_000);
    expect(canApplyAtColdStart({ ...coldStart, launchedAt: NOW - COLD_START_MS - 1 })).toBe(false);
  });

  it('never once someone has touched the app', () => {
    expect(canApplyAtColdStart({ ...coldStart, touched: true })).toBe(false);
  });

  it('never with changes unsent, a hold, a field focused, or in the background', () => {
    expect(canApplyAtColdStart({ ...coldStart, unsent: 2 })).toBe(false);
    expect(canApplyAtColdStart({ ...coldStart, holds: 1 })).toBe(false);
    expect(canApplyAtColdStart({ ...coldStart, typing: true })).toBe(false);
    expect(canApplyAtColdStart({ ...coldStart, active: false })).toBe(false);
  });

  it('never straight after a reload for an update: that would loop', () => {
    expect(canApplyAtColdStart({ ...coldStart, lastReload: NOW - 5_000 })).toBe(false);
  });

  it('needs a downloaded update', () => {
    expect(canApplyAtColdStart({ ...coldStart, pending: false })).toBe(false);
  });
});

describe('manualApply («Actualitza»)', () => {
  it('applies at once when nothing is unsent or held', () => {
    expect(manualApply({ unsent: 0, holds: 0 })).toBe('apply');
  });

  it('says changes are still sending', () => {
    expect(manualApply({ unsent: 1, holds: 0 })).toBe('unsent');
    expect(manualApply({ unsent: 1, holds: 1 })).toBe('unsent');
  });

  it('says something is under way', () => {
    expect(manualApply({ unsent: 0, holds: 2 })).toBe('held');
  });
});
