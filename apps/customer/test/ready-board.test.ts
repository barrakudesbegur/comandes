import { describe, expect, it } from 'vitest';

import { applyBoardEvent, EMPTY_BOARD, gridColumns, otherNumbers } from '../src/lib/ready-board.ts';
import { id } from './fixtures.ts';

const at = '2026-12-27T21:00:00.000Z';
const event = { status: 'open' as const, customerOrdering: { paused: false } };

describe('the ready board', () => {
  const start = applyBoardEvent(EMPTY_BOARD, {
    type: 'snapshot',
    seq: 5,
    at,
    event,
    readyBoard: { ready: [12, 15], preparing: [21] },
    venueMapVersion: 1,
  });

  it('opens from a snapshot, the last ready number highlighted, without a chime', () => {
    expect(start).toEqual({ seq: 5, ready: [12, 15], preparing: [21], newest: 15, chimes: 0 });
    expect(otherNumbers(start)).toEqual([12]);
  });

  it('highlights a number that just got ready, and chimes once', () => {
    const next = applyBoardEvent(start, {
      type: 'ready_board.updated',
      seq: 6,
      at,
      readyBoard: { ready: [12, 15, 21], preparing: [] },
      change: { kind: 'ready', number: 21 },
    });
    expect(next.newest).toBe(21);
    expect(next.chimes).toBe(1);
    expect(otherNumbers(next)).toEqual([12, 15]);
  });

  it('lets a collected number leave, and keeps the highlight on the newest left', () => {
    const next = applyBoardEvent(start, {
      type: 'ready_board.updated',
      seq: 6,
      at,
      readyBoard: { ready: [12], preparing: [21] },
      change: { kind: 'gone', number: 15 },
    });
    expect(next.newest).toBe(12);
    expect(next.chimes).toBe(0);
  });

  it('sends a number back to preparing when its part is collected and the rest is still made, then chimes again', () => {
    const collected = applyBoardEvent(start, {
      type: 'ready_board.updated',
      seq: 6,
      at,
      readyBoard: { ready: [12], preparing: [21, 15] },
      change: { kind: 'preparing', number: 15 },
    });
    expect(collected).toMatchObject({ ready: [12], preparing: [21, 15], newest: 12, chimes: 0 });
    const back = applyBoardEvent(collected, {
      type: 'ready_board.updated',
      seq: 7,
      at,
      readyBoard: { ready: [12, 15], preparing: [21] },
      change: { kind: 'ready', number: 15 },
    });
    expect(back).toMatchObject({ ready: [12, 15], preparing: [21], newest: 15, chimes: 1 });
  });

  it('never shows a number in both lists', () => {
    const both = applyBoardEvent(start, {
      type: 'ready_board.updated',
      seq: 6,
      at,
      readyBoard: { ready: [12, 15, 21], preparing: [21, 30] },
      change: { kind: 'ready', number: 21 },
    });
    expect(both.preparing).toEqual([30]);
  });

  it('ignores an update older than what it has', () => {
    const stale = applyBoardEvent(start, {
      type: 'ready_board.updated',
      seq: 4,
      at,
      readyBoard: { ready: [], preparing: [] },
      change: { kind: 'gone', number: 12 },
    });
    expect(stale).toBe(start);
  });

  it('leaves the board as it is when the venue map is saved', () => {
    const next = applyBoardEvent(start, { type: 'venue_map.updated', seq: 6, at, version: 2 });
    expect(next).toEqual({ ...start, seq: 6 });
  });

  it('leaves the board as it is when a category changes', () => {
    const category = { id: id('category', 1), name: 'Begudes', sortOrder: 1 };
    const next = applyBoardEvent(start, { type: 'menu.category_updated', seq: 6, at, category });
    expect(next).toEqual({ ...start, seq: 6 });
  });

  it('grows the grid in columns as numbers pile up', () => {
    expect([0, 1, 3, 4, 7, 9, 12, 20].map(gridColumns)).toEqual([1, 1, 2, 2, 3, 3, 4, 5]);
  });
});
