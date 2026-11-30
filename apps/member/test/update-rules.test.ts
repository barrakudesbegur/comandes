import { describe, expect, it } from 'vitest';

import { CHECK_EVERY_MS, IDLE_MS, canApplyNow, shouldCheck, type ApplyState } from '@/platform/update-rules';

const idleOnPicker: ApplyState = {
  pending: true,
  pathname: '/events',
  active: true,
  now: 100_000,
  lastTouch: 100_000 - IDLE_MS,
  unsent: 0,
};

describe('shouldCheck', () => {
  it('looks again once the interval has passed', () => {
    expect(shouldCheck(CHECK_EVERY_MS, 0)).toBe(true);
    expect(shouldCheck(CHECK_EVERY_MS - 1, 0)).toBe(false);
  });
});

describe('canApplyNow', () => {
  it('applies a downloaded update on the idle event picker', () => {
    expect(canApplyNow(idleOnPicker)).toBe(true);
  });

  it('never applies outside the event picker, as in the middle of a sale', () => {
    for (const pathname of ['/', '/ev_1/nova', '/ev_1/bar', '/ev_1/comandes/or_1', '/sign-in', '/pin']) {
      expect(canApplyNow({ ...idleOnPicker, pathname })).toBe(false);
    }
  });

  it('waits for the picker to go untouched', () => {
    expect(canApplyNow({ ...idleOnPicker, lastTouch: idleOnPicker.now - IDLE_MS + 1 })).toBe(false);
  });

  it('waits until every change is sent', () => {
    expect(canApplyNow({ ...idleOnPicker, unsent: 1 })).toBe(false);
  });

  it('needs a downloaded update and the app in the foreground', () => {
    expect(canApplyNow({ ...idleOnPicker, pending: false })).toBe(false);
    expect(canApplyNow({ ...idleOnPicker, active: false })).toBe(false);
  });
});
