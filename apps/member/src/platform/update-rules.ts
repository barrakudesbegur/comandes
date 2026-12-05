/**
 * When the app looks for an over-the-air update and when it applies one (updates.ts, ADR 0016). Plain TypeScript, so
 * the rules that keep a reload away from a member's hands are tested on their own (test/update-rules.test.ts).
 *
 * The user's rule: a hotfix reaches every phone as soon as possible, without anyone restarting. So an open app looks
 * every minute, and applies what it downloaded at the first safe moment: in the foreground, nothing unsent, nothing
 * holding it (a payment, a sheet, unsaved edits: update-holds.ts), no field being typed in, and nobody touching the
 * screen for a while. Never twice within a minute, whatever happens, so a bad update can't loop.
 */

/** How often an open app looks for an update. */
export const CHECK_EVERY_MS = 60_000;
/** How long the screen must go without a touch before an update applies. */
export const IDLE_MS = 20_000;
/** The same on the event picker, where nobody is in the middle of anything. */
export const PICKER_IDLE_MS = 8_000;
/** The event picker's route. */
export const PICKER_ROUTES: ReadonlySet<string> = new Set(['/events']);
/** The least time between two reloads, read from the app's storage, so a reload loop is impossible. */
export const RELOAD_GAP_MS = 60_000;
/**
 * Right after a cold start: an update that finishes downloading this soon, before anyone touches the app, applies at
 * once. Then one reopen is always enough.
 */
export const COLD_START_MS = 15_000;

export interface CheckState {
  readonly now: number;
  /** The last check: ours, or expo-updates' own at launch. */
  readonly lastCheck: number;
  /** The app is in the foreground. */
  readonly active: boolean;
  /** A check or a download is running (ours, or expo-updates' launch check). */
  readonly busy: boolean;
}

/** Every minute in the foreground, one check at a time. Coming back after a minute or more looks at once. */
export function shouldCheck(state: CheckState): boolean {
  return state.active && !state.busy && state.now - state.lastCheck >= CHECK_EVERY_MS;
}

/** What every apply needs, at launch or later. */
export interface SafeMoment {
  /** A downloaded update (or a rollback) is waiting. */
  readonly pending: boolean;
  /** The app is in the foreground. */
  readonly active: boolean;
  readonly now: number;
  /** Mutations sending or waiting to be sent (paused ones included). */
  readonly unsent: number;
  /** What holds updates now (update-holds.ts). */
  readonly holds: number;
  /** A text field has the focus. */
  readonly typing: boolean;
  /** The last reload for an update, from the app's storage. */
  readonly lastReload: number | undefined;
}

/**
 * At most one reload a minute. A clock set back counts as long ago (it can't block updates for hours), and every reload
 * writes its own time, so the next one still waits a minute.
 */
export function reloadAllowed(now: number, lastReload: number | undefined): boolean {
  return lastReload === undefined || Math.abs(now - lastReload) >= RELOAD_GAP_MS;
}

function safe(state: SafeMoment): boolean {
  return (
    state.pending &&
    state.active &&
    state.unsent === 0 &&
    state.holds === 0 &&
    !state.typing &&
    reloadAllowed(state.now, state.lastReload)
  );
}

/** How long the screen must go untouched on this route. */
export function idleNeeded(pathname: string): number {
  return PICKER_ROUTES.has(pathname) ? PICKER_IDLE_MS : IDLE_MS;
}

export interface ApplyState extends SafeMoment {
  /** The current route's path, without its parameters. */
  readonly pathname: string;
  /** The last touch, or the app coming back to the foreground (launch, at first). */
  readonly lastTouch: number;
}

/** A safe moment, after the screen has gone untouched long enough. */
export function canApplyNow(state: ApplyState): boolean {
  return safe(state) && state.now - state.lastTouch >= idleNeeded(state.pathname);
}

export interface ColdStartState extends SafeMoment {
  /** When this JavaScript started: a cold start, or the reload after an update. */
  readonly launchedAt: number;
  /** Someone touched the app since. */
  readonly touched: boolean;
}

/** Straight after a cold start, before anyone touched anything: at once, without waiting for the idle time. */
export function canApplyAtColdStart(state: ColdStartState): boolean {
  return safe(state) && !state.touched && state.now - state.launchedAt <= COLD_START_MS;
}

/** What «Actualitza» does: apply now, or say why not yet. */
export type ManualApply = 'apply' | 'unsent' | 'held';

/**
 * The member asked, so neither the idle time nor the minute between reloads count. Unsent changes and holds still do:
 * a reload would lose them.
 */
export function manualApply(state: { readonly unsent: number; readonly holds: number }): ManualApply {
  if (state.unsent > 0) return 'unsent';
  if (state.holds > 0) return 'held';
  return 'apply';
}
