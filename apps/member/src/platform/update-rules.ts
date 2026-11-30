/**
 * When the app may look for an over-the-air update, and when it may apply one (updates.ts). Plain TypeScript, so the
 * rule that keeps updates away from a sale is tested on its own (test/update-rules.test.ts).
 */

/** How often coming back to the foreground looks for an update. */
export const CHECK_EVERY_MS = 15 * 60_000;
/** How long the event picker must go without a touch before an update applies. */
export const IDLE_MS = 8_000;
/** The only screens where an update may apply while the app is open: the event picker. */
export const IDLE_ROUTES: ReadonlySet<string> = new Set(['/events']);

export function shouldCheck(now: number, lastCheck: number): boolean {
  return now - lastCheck >= CHECK_EVERY_MS;
}

export interface ApplyState {
  /** An update is downloaded and waiting. */
  readonly pending: boolean;
  /** The current route's path, without its parameters. */
  readonly pathname: string;
  /** The app is in the foreground. */
  readonly active: boolean;
  readonly now: number;
  readonly lastTouch: number;
  /** Mutations sending or waiting to be sent (paused ones included). */
  readonly unsent: number;
}

/** Only on the event picker, idle, in the foreground, with every change sent: never under a member's finger. */
export function canApplyNow(state: ApplyState): boolean {
  return (
    state.pending &&
    IDLE_ROUTES.has(state.pathname) &&
    state.active &&
    state.now - state.lastTouch >= IDLE_MS &&
    state.unsent === 0
  );
}
