import { describe, expect, it } from 'vitest';

import { heldUpdates, holdUpdates } from '@/platform/update-holds';

describe('holdUpdates', () => {
  it('holds until released', () => {
    const before = heldUpdates();
    const release = holdUpdates();
    expect(heldUpdates()).toBe(before + 1);
    release();
    expect(heldUpdates()).toBe(before);
  });

  it('counts holds that overlap: a sheet open while a card is charged', () => {
    const before = heldUpdates();
    const sheet = holdUpdates();
    const card = holdUpdates();
    expect(heldUpdates()).toBe(before + 2);
    card();
    expect(heldUpdates()).toBe(before + 1);
    sheet();
    expect(heldUpdates()).toBe(before);
  });

  it('releases once, however many times it’s called', () => {
    const before = heldUpdates();
    const release = holdUpdates();
    const other = holdUpdates();
    release();
    release();
    expect(heldUpdates()).toBe(before + 1);
    other();
    expect(heldUpdates()).toBe(before);
  });
});
