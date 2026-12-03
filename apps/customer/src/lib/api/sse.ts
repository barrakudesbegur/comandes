/**
 * Server-sent events over `fetch`, not `EventSource`: `EventSource` can't send `Authorization`, and its reconnection
 * can't be tuned for phones that drop off a crowded 5G cell. This keeps what `EventSource` does well (the SSE format,
 * `Last-Event-ID` on reconnect, the server's `retry:`) and adds:
 * - backoff with jitter (1 s, then doubling up to 30 s), so 300 phones don't reconnect in the same instant;
 * - a watchdog: the API sends a comment every 20 s, so 45 s of silence means a dead connection, which mobile
 *   networks often leave open without telling anyone;
 * - an immediate retry when the phone comes back online or the page becomes visible again;
 * - no retry on 401/403/404, which won't fix themselves.
 */

export interface SseMessage {
  /** The SSE `id` in force for this message: the event log's `seq`. */
  readonly id: string | undefined;
  readonly event: string;
  readonly data: string;
}

export interface SseParser {
  /** Feeds a chunk of the stream's text; returns the messages it completes. */
  readonly push: (chunk: string) => SseMessage[];
  /** The server's `retry:` in ms, if it sent one. */
  readonly retry: number | undefined;
  readonly lastEventId: string | undefined;
}

/** The parsing part of the HTML spec's "event stream interpretation", for any chunking of the input. */
export function createSseParser(initialLastEventId?: string): SseParser {
  let buffer = '';
  let data: string[] = [];
  let event = '';
  let lastEventId = initialLastEventId;
  let retry: number | undefined;
  let sawCarriageReturn = false;

  function line(text: string, out: SseMessage[]): void {
    if (text === '') {
      if (data.length > 0) {
        out.push({ id: lastEventId, event: event === '' ? 'message' : event, data: data.join('\n') });
      }
      data = [];
      event = '';
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'data':
        data.push(value);
        break;
      case 'event':
        event = value;
        break;
      case 'id':
        if (!value.includes('\0')) lastEventId = value;
        break;
      case 'retry':
        if (/^\d+$/u.test(value)) retry = Number(value);
        break;
      default:
        break;
    }
  }

  return {
    push(chunk) {
      const out: SseMessage[] = [];
      let text = chunk;
      // A CRLF split across chunks: the LF belongs to the line the CR already ended.
      if (sawCarriageReturn && text.startsWith('\n')) text = text.slice(1);
      buffer += text;
      sawCarriageReturn = buffer.endsWith('\r');
      let start = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const char = buffer[i];
        if (char !== '\n' && char !== '\r') continue;
        line(buffer.slice(start, i), out);
        if (char === '\r' && buffer[i + 1] === '\n') i += 1;
        start = i + 1;
      }
      buffer = buffer.slice(start);
      return out;
    },
    get retry() {
      return retry;
    },
    get lastEventId() {
      return lastEventId;
    },
  };
}

export type StreamState = 'connecting' | 'open' | 'retrying' | 'closed';

export interface StreamOptions {
  readonly url: string;
  readonly headers?: () => Readonly<Record<string, string>>;
  readonly lastEventId?: string;
  readonly onMessage: (message: SseMessage) => void;
  readonly onState?: (state: StreamState) => void;
  /** Called when the server refuses for good (401, 403, 404). The stream stops. */
  readonly onFatal?: (status: number) => void;
}

export interface StreamHandle {
  readonly close: () => void;
}

const WATCHDOG_MS = 45_000;
/**
 * The server sends a comment every 20 s. A page shown again (or back online) whose stream has heard nothing for longer
 * than this reconnects at once: a phone that slept may hold a stream that's dead without an error, and the watchdog
 * would only notice it later. The fresh stream catches up from `Last-Event-ID`.
 */
const STALE_MS = 25_000;
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

/** The wait before the next attempt: exponential, with ±30 % jitter. */
export function backoffDelay(attempt: number, base = MIN_BACKOFF_MS): number {
  const exponential = Math.min(MAX_BACKOFF_MS, base * 2 ** Math.max(0, attempt));
  return Math.round(exponential * (0.7 + Math.random() * 0.6));
}

export function openStream(options: StreamOptions): StreamHandle {
  let closed = false;
  let attempt = 0;
  let lastEventId = options.lastEventId;
  let controller: AbortController | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let serverRetry: number | undefined;
  let state: StreamState = 'connecting';
  let heardAt = Date.now();

  function setState(next: StreamState): void {
    if (next === state) return;
    state = next;
    options.onState?.(next);
  }

  function armWatchdog(): void {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => controller?.abort(), WATCHDOG_MS);
  }

  function scheduleRetry(): void {
    if (closed) return;
    setState('retrying');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void connect(), backoffDelay(attempt, serverRetry ?? MIN_BACKOFF_MS));
    attempt += 1;
  }

  async function connect(): Promise<void> {
    if (closed) return;
    clearTimeout(retryTimer);
    controller?.abort();
    const current = new AbortController();
    controller = current;
    setState(state === 'retrying' ? 'retrying' : 'connecting');
    const headers = new Headers({ Accept: 'text/event-stream', ...options.headers?.() });
    if (lastEventId !== undefined) headers.set('Last-Event-ID', lastEventId);
    try {
      armWatchdog();
      const response = await fetch(options.url, { headers, signal: current.signal, cache: 'no-store' });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        clearTimeout(watchdog);
        closed = true;
        setState('closed');
        options.onFatal?.(response.status);
        return;
      }
      if (!response.ok || response.body === null) throw new Error(`Stream answered ${String(response.status)}`);
      setState('open');
      heardAt = Date.now();
      const parser = createSseParser(lastEventId);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        heardAt = Date.now();
        armWatchdog();
        attempt = 0;
        for (const message of parser.push(value)) {
          lastEventId = message.id;
          options.onMessage(message);
        }
        serverRetry = parser.retry ?? serverRetry;
      }
      throw new Error('Stream ended');
    } catch {
      clearTimeout(watchdog);
      if (controller === current) scheduleRetry();
    }
  }

  function retryNow(): void {
    if (closed) return;
    const stale = state === 'open' && Date.now() - heardAt > STALE_MS;
    if (state !== 'retrying' && !stale) return;
    attempt = 0;
    void connect();
  }

  function onVisible(): void {
    if (document.visibilityState === 'visible') retryNow();
  }

  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', onVisible);
  void connect();

  return {
    close() {
      closed = true;
      clearTimeout(retryTimer);
      clearTimeout(watchdog);
      controller?.abort();
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', onVisible);
      setState('closed');
    },
  };
}
