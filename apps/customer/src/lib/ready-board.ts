import type { PublicStreamEvent } from './api/index.ts';

/**
 * The ready board's state from the public stream. Pure, so it's tested on its own. The stream's lists are the truth;
 * `newest` is the number to highlight and `chimes` counts the arrivals, so the view chimes once per new number.
 *
 * Orders are collected in parts (ADR 0010): a number is ready while any part of it waits at the bar, and goes back
 * to preparing once that part is collected and the rest is still prepared, to come back (and chime) when it's ready.
 */
export interface BoardState {
  readonly seq: number;
  /** Ready pickup numbers, oldest first. */
  readonly ready: readonly number[];
  readonly preparing: readonly number[];
  readonly newest: number | undefined;
  readonly chimes: number;
}

export const EMPTY_BOARD: BoardState = { seq: 0, ready: [], preparing: [], newest: undefined, chimes: 0 };

/** A number is in one list only: ready wins, since that's what its customer comes for. */
function lists(board: { readonly ready: readonly number[]; readonly preparing: readonly number[] }): {
  readonly ready: readonly number[];
  readonly preparing: readonly number[];
} {
  const ready = [...new Set(board.ready)];
  return { ready, preparing: [...new Set(board.preparing)].filter((number) => !ready.includes(number)) };
}

export function applyBoardEvent(state: BoardState, event: PublicStreamEvent): BoardState {
  switch (event.type) {
    case 'snapshot': {
      const { ready, preparing } = lists(event.readyBoard);
      const newest = state.newest !== undefined && ready.includes(state.newest) ? state.newest : ready.at(-1);
      return { seq: event.seq, ready, preparing, newest, chimes: state.chimes };
    }
    case 'ready_board.updated': {
      if (event.seq <= state.seq) return state;
      const { ready, preparing } = lists(event.readyBoard);
      const { change } = event;
      if (change.kind === 'ready' && ready.includes(change.number)) {
        return { seq: event.seq, ready, preparing, newest: change.number, chimes: state.chimes + 1 };
      }
      const newest = state.newest !== undefined && ready.includes(state.newest) ? state.newest : ready.at(-1);
      return { seq: event.seq, ready, preparing, newest, chimes: state.chimes };
    }
    case 'event.updated':
    case 'menu.entry_updated':
    case 'menu.entry_removed':
    case 'menu.category_updated':
    case 'venue_map.updated':
      return { ...state, seq: Math.max(state.seq, event.seq) };
  }
}

/** The other ready numbers, beside the highlighted one, in number order (easier to scan for your own). */
export function otherNumbers(state: BoardState): readonly number[] {
  return state.ready.filter((number) => number !== state.newest).sort((a, b) => a - b);
}

/** Columns for the grid of other numbers, so the tiles stay big as more pile up. */
export function gridColumns(count: number): number {
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  if (count <= 12) return 4;
  return 5;
}

const TONES = ['drink', 'beer', 'mix', 'food', 'card'] as const;

/** Each number keeps its pastel tile colour while it's on the board. */
export function numberTone(number: number): (typeof TONES)[number] {
  return TONES[number % TONES.length] ?? 'mix';
}
