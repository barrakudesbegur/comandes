import { toError } from './util.ts';

/**
 * Retries and reconnects: exponential backoff with jitter, `Retry-After`, and waits that a signal can cancel.
 */

export interface RetryOptions {
  /** Retries after the first attempt. 0 turns retrying off. Default 3. */
  readonly retries?: number;
  /** The first backoff. It doubles with each retry, up to `maxDelayMs`. Default 400 ms. */
  readonly baseDelayMs?: number;
  /** Default 8 s. */
  readonly maxDelayMs?: number;
  /**
   * A `Retry-After` longer than this isn't waited for: the call fails at once, so the screen can say so. Default
   * 30 s.
   */
  readonly maxRetryAfterMs?: number;
}

export const DEFAULT_RETRY: Required<RetryOptions> = {
  retries: 3,
  baseDelayMs: 400,
  maxDelayMs: 8000,
  maxRetryAfterMs: 30_000,
};

export interface BackoffOptions {
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

/**
 * The wait before retry number `attempt` (0 for the first retry): `base × 2^attempt`, capped, with "equal jitter"
 * (half fixed, half random), so clients that dropped together don't all come back at the same moment, and none
 * comes back at once.
 */
export function backoffDelay(attempt: number, options: BackoffOptions, random: () => number = Math.random): number {
  const ceiling = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** Math.max(0, attempt));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

/** `Retry-After` in milliseconds: delta-seconds (`120`) or an HTTP date. `undefined` if absent or unreadable. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/u.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

/** Waits `ms`, or rejects with the signal's reason as soon as it aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(toError(abortReason(signal)));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(toError(abortReason(signal)));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** What a cancelled call rejects with: the signal's reason, or an `AbortError` where the platform gives none. */
export function abortReason(signal: AbortSignal | undefined): unknown {
  const reason: unknown = signal?.reason;
  if (reason !== undefined) return reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * A signal that aborts when `parent` does, or after `timeoutMs`. Built by hand: React Native has neither
 * `AbortSignal.any` nor `AbortSignal.timeout`.
 */
export function linkedSignal(
  parent: AbortSignal | undefined,
  timeoutMs?: number,
): { readonly signal: AbortSignal; readonly timedOut: () => boolean; readonly dispose: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = (): void => {
    controller.abort(abortReason(parent));
  };
  if (parent?.aborted === true) onAbort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          const error = new Error(`No answer within ${String(timeoutMs)} ms`);
          error.name = 'TimeoutError';
          controller.abort(error);
        }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}
