/**
 * A shared tablet goes back to «Ningú» after a while untouched (screens.md › Who is acting; the user picked it on
 * 7 Dec), so the next member at the bar isn't working in the last one's name. The next change then asks «Qui ets?».
 *
 * - Shared devices only, and only with someone picked.
 * - Never mid-flow: while anything is open (a sheet, a dialog, the approval's PIN pad, «Venda», a charge or a
 *   payment), it doesn't clear, and the five minutes count from when the last one closed. An actor already resolved
 *   for an open flow stays that flow's actor: clearing only ever touches the pick, never a change's input.
 * - Asleep: timestamps are compared, so coming back from the background (or a cold start after the system closed the
 *   app) after more than five minutes clears at once. No timer has to fire on time.
 *
 * Pure, so it's unit tested (test/bar-idle.test.ts); idle-watch.ts runs it.
 */

/** How long a shared tablet keeps its acting member without a touch: 5 minutes. */
export const ACTING_IDLE_MS = 5 * 60_000;

/** How often the watch looks: a clear is at most this late, and a flow's close is counted within it. */
export const IDLE_TICK_MS = 5_000;

/**
 * How stale the stored «last active» may get before it's written again: often enough for a cold start to judge the
 * pick, rarely enough not to write on every tick.
 */
export const ACTIVE_PERSIST_MS = 30_000;

export interface IdleObservation {
  readonly now: number;
  /** Something is open (a sheet, a dialog, a payment…): it counts as activity, and nothing clears. */
  readonly busy: boolean;
  /** The last touch or pick, if any since the app started. */
  readonly lastTouchAt: number | undefined;
}

/**
 * One look: the device's last activity (the latest of what was known, the last touch, and now if something is open)
 * and whether the pick should go now.
 */
export function idleTick(
  lastActiveAt: number,
  observation: IdleObservation,
): { readonly lastActiveAt: number; readonly clear: boolean } {
  const active = Math.max(
    lastActiveAt,
    observation.lastTouchAt ?? Number.NEGATIVE_INFINITY,
    observation.busy ? observation.now : Number.NEGATIVE_INFINITY,
  );
  return { lastActiveAt: active, clear: !observation.busy && observation.now - active >= ACTING_IDLE_MS };
}

/**
 * Where the count starts when the watch starts: when the stored pick was last active (or picked), so a cold start
 * long after the tablet was left clears it at once. With no pick, now.
 */
export function startActiveAt(
  stored: { readonly pickedAt: string; readonly activeAt?: string | undefined } | undefined,
  now: number,
): number {
  if (stored === undefined) return now;
  const at = Date.parse(stored.activeAt ?? stored.pickedAt);
  return Number.isNaN(at) ? now : Math.min(at, now);
}

/** Whether to store the last activity again: it moved on by `ACTIVE_PERSIST_MS` since it was last written. */
export function shouldPersistActive(persistedAt: number, lastActiveAt: number): boolean {
  return lastActiveAt - persistedAt >= ACTIVE_PERSIST_MS;
}
