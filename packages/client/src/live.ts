import { backoffDelay } from './retry.ts';
import { toError } from './util.ts';

/**
 * What the SSE streams and the member WebSocket share: a broadcast that is both callbacks and async iterators, the
 * reconnect loop with backoff, and the platform's hints that a connection is worth retrying now.
 */

export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface ConnectionStatus {
  readonly state: ConnectionState;
  /** Failed attempts since the last open connection. */
  readonly attempt: number;
  /** Why it's reconnecting, or why it closed for good. */
  readonly error?: unknown;
  /** When reconnecting: how long until the next attempt. */
  readonly retryInMs?: number;
}

export interface ReconnectOptions {
  /** The first wait. It doubles on each failure, up to `maxDelayMs`. Default 1 s. */
  readonly baseDelayMs?: number;
  /** Default 30 s. */
  readonly maxDelayMs?: number;
}

/** An async iterator over everything a subscription delivers. Each call to `[Symbol.asyncIterator]()` gets its own. */
export class Broadcast<T> {
  readonly #consumers = new Set<Consumer<T>>();
  #ended = false;
  #error: unknown;
  readonly #onIdle: () => void;

  /** `onIdle`: the last iterator stopped early (a `break`), so nobody listens any more. */
  constructor(onIdle: () => void) {
    this.#onIdle = onIdle;
  }

  get listening(): boolean {
    return this.#consumers.size > 0;
  }

  push(value: T): void {
    for (const consumer of this.#consumers) consumer.push(value);
  }

  /** Ends every iterator: they finish, or throw `error` if there is one. */
  end(error?: unknown): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#error = error;
    for (const consumer of this.#consumers) consumer.end(error);
    this.#consumers.clear();
  }

  iterator(): AsyncIterableIterator<T> {
    const consumer = new Consumer<T>(() => {
      this.#consumers.delete(consumer);
      if (this.#consumers.size === 0 && !this.#ended) this.#onIdle();
    });
    if (this.#ended) consumer.end(this.#error);
    else this.#consumers.add(consumer);
    return consumer;
  }
}

class Consumer<T> implements AsyncIterableIterator<T> {
  readonly #queue: { readonly value: T }[] = [];
  readonly #waiting: { resolve: (result: IteratorResult<T>) => void; reject: (error: unknown) => void }[] = [];
  #done = false;
  #error: unknown;
  readonly #onReturn: () => void;

  constructor(onReturn: () => void) {
    this.#onReturn = onReturn;
  }

  push(value: T): void {
    if (this.#done) return;
    const waiter = this.#waiting.shift();
    if (waiter === undefined) this.#queue.push({ value });
    else waiter.resolve({ value, done: false });
  }

  end(error?: unknown): void {
    if (this.#done) return;
    this.#done = true;
    const waiting = this.#waiting.splice(0);
    // The error goes to whoever is waiting now, or else to the next call to `next()`: once.
    if (waiting.length === 0) this.#error = error;
    for (const waiter of waiting) {
      if (error === undefined) waiter.resolve({ value: undefined, done: true });
      else waiter.reject(error);
    }
  }

  next(): Promise<IteratorResult<T>> {
    const item = this.#queue.shift();
    if (item !== undefined) return Promise.resolve({ value: item.value, done: false });
    if (this.#done) {
      const error: unknown = this.#error;
      if (error === undefined) return Promise.resolve({ value: undefined, done: true });
      this.#error = undefined;
      return Promise.reject(toError(error));
    }
    return new Promise((resolve, reject) => {
      this.#waiting.push({ resolve, reject });
    });
  }

  return(): Promise<IteratorResult<T>> {
    if (!this.#done) {
      this.end();
      this.#onReturn();
    }
    this.#queue.length = 0;
    return Promise.resolve({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<T> {
    return this;
  }
}

/** Runs a callback the app gave; if it throws, the error surfaces on its own instead of stopping the connection. */
export function safely<A extends unknown[]>(callback: ((...args: A) => void) | undefined, ...args: A): void {
  if (callback === undefined) return;
  try {
    callback(...args);
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

/** The browser knows it's offline. React Native has no `navigator.onLine`: there, the app calls `reconnect()`. */
function isOffline(): boolean {
  return typeof navigator !== 'undefined' && (navigator as Partial<Navigator>).onLine === false;
}

/** Calls `wake` when the device is back online or the page is shown again: a dead connection is worth retrying. */
export function watchWake(wake: () => void, offline?: () => void): () => void {
  const target: EventTarget | undefined = typeof globalThis.addEventListener === 'function' ? globalThis : undefined;
  const doc: Document | undefined = typeof document === 'undefined' ? undefined : document;
  const onVisible = (): void => {
    if (doc?.visibilityState === 'visible') wake();
  };
  const onOffline = (): void => {
    offline?.();
  };
  target?.addEventListener('online', wake);
  target?.addEventListener('offline', onOffline);
  doc?.addEventListener('visibilitychange', onVisible);
  return () => {
    target?.removeEventListener('online', wake);
    target?.removeEventListener('offline', onOffline);
    doc?.removeEventListener('visibilitychange', onVisible);
  };
}

export type RetryVerdict = { readonly retry: false } | { readonly retry: true; readonly delayMs?: number };

export interface ConnectionLoop {
  /** Skip the wait and try now; or, if it's open, drop the connection and open a fresh one. */
  readonly reconnect: () => void;
  readonly close: () => void;
  readonly closed: boolean;
}

export interface ConnectionLoopOptions {
  /**
   * Opens one connection and resolves when it ends normally, or rejects with why it failed. Call `opened` once it's
   * up (that resets the backoff). It must stop when `signal` aborts.
   */
  readonly connect: (signal: AbortSignal, opened: () => void) => Promise<void>;
  /** Whether a failure is worth retrying, and after how long. */
  readonly classify: (error: unknown) => RetryVerdict | Promise<RetryVerdict>;
  /** The wait after a connection that ended normally (the server's SSE `retry`, say). */
  readonly endedDelayMs?: () => number | undefined;
  readonly onStatus: (status: ConnectionStatus) => void;
  /** It closed for good: by `close()` (no error) or after a failure that isn't retried. */
  readonly onClosed: (error?: unknown) => void;
  /** The device went offline. */
  readonly onOffline?: () => void;
  readonly reconnect?: ReconnectOptions;
  readonly signal?: AbortSignal;
  readonly random?: () => number;
}

/** Keeps a connection up: connect, and after it ends or fails, wait with backoff and connect again. */
export function connectionLoop(options: ConnectionLoopOptions): ConnectionLoop {
  const backoff = {
    baseDelayMs: options.reconnect?.baseDelayMs ?? 1000,
    maxDelayMs: options.reconnect?.maxDelayMs ?? 30_000,
  };
  let closed = false;
  // Read through a function: `connect` and the waits change it while the loop awaits them.
  const isClosed = (): boolean => closed;
  let current: AbortController | undefined;
  let skipWait: (() => void) | undefined;

  const unwatch = watchWake(
    () => skipWait?.(),
    () => {
      safely(options.onOffline);
    },
  );

  const close = (): void => {
    if (closed) return;
    closed = true;
    current?.abort();
    skipWait?.();
    unwatch();
    options.signal?.removeEventListener('abort', close);
  };

  const reconnect = (): void => {
    if (closed) return;
    if (skipWait !== undefined) skipWait();
    else current?.abort(new ReconnectRequested());
  };

  if (options.signal?.aborted === true) close();
  else options.signal?.addEventListener('abort', close, { once: true });

  /** Waits `ms`, or until a wake-up; with no `ms`, only until a wake-up (the device coming back online). */
  const wait = (ms?: number): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        skipWait = undefined;
        resolve();
      };
      const timer = ms === undefined ? undefined : setTimeout(done, ms);
      skipWait = done;
    });

  const run = async (): Promise<void> => {
    let attempt = 0;
    if (!closed) safely(options.onStatus, { state: 'connecting', attempt });
    while (!isClosed()) {
      // While the device says it's offline, stay quiet until it's back.
      if (isOffline()) await wait();
      if (isClosed()) break;
      const controller = new AbortController();
      current = controller;
      let delayMs: number;
      let error: unknown;
      try {
        await options.connect(controller.signal, () => {
          attempt = 0;
          safely(options.onStatus, { state: 'open', attempt });
        });
        delayMs = options.endedDelayMs?.() ?? backoffDelay(0, backoff, options.random);
      } catch (thrown) {
        if (isClosed()) break;
        error = thrown;
        if (controller.signal.reason instanceof ReconnectRequested) {
          delayMs = 0;
        } else {
          const verdict = await options.classify(thrown);
          if (!verdict.retry) {
            close();
            safely(options.onStatus, { state: 'closed', attempt, error: thrown });
            safely(options.onClosed, thrown);
            return;
          }
          delayMs = verdict.delayMs ?? backoffDelay(attempt, backoff, options.random);
          attempt += 1;
        }
      } finally {
        current = undefined;
      }
      if (isClosed()) break;
      safely(options.onStatus, {
        state: 'reconnecting',
        attempt,
        retryInMs: delayMs,
        ...(error === undefined ? {} : { error }),
      });
      if (delayMs > 0) await wait(delayMs);
    }
    safely(options.onStatus, { state: 'closed', attempt: 0 });
    safely(options.onClosed);
  };
  void run();

  return {
    reconnect,
    close,
    get closed() {
      return closed;
    },
  };
}

/** The reason a connection is dropped on purpose, to open a fresh one at once. */
export class ReconnectRequested extends Error {
  override readonly name = 'ReconnectRequested';
  constructor() {
    super('Reconnecting');
  }
}
