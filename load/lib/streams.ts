import type { Metrics } from './metrics.ts';
import { StreamMessage } from './schemas.ts';

/**
 * The live channels as the apps open them: SSE over `fetch` with `Authorization` (the customer app's way, also fine
 * for the public stream) and the member WebSocket with a stream ticket. Each message's delay is measured from its
 * `at` (when the room ran the command; the server and this script share the clock locally) to its arrival here.
 * A stream that ends unexpectedly is counted and reopened from its last `seq`, as the clients do.
 */

export type OnMessage = (message: StreamMessage, receivedAt: number) => void;

export interface Live {
  close: () => void;
  /** Resolves on the first message (the snapshot), or rejects if the first connection fails. */
  readonly ready: Promise<void>;
}

interface SseOptions {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly channel: string;
  readonly metrics: Metrics;
  readonly onMessage?: OnMessage;
}

function deliver(
  raw: string,
  channel: string,
  metrics: Metrics,
  onMessage: OnMessage | undefined,
): StreamMessage | undefined {
  const receivedAt = Date.now();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    metrics.count(`${channel}: unparsable message`);
    return undefined;
  }
  const parsed = StreamMessage.safeParse(value);
  if (!parsed.success) {
    metrics.count(`${channel}: unexpected message`);
    return undefined;
  }
  const message = parsed.data;
  metrics.count(`${channel}: messages`);
  if (message.type !== 'snapshot' && message.type !== 'resumed') {
    metrics.fanout(channel, receivedAt - Date.parse(message.at));
  }
  onMessage?.(message, receivedAt);
  return message;
}

export function openSse(options: SseOptions): Live {
  const { channel, metrics } = options;
  let closed = false;
  let lastSeq: number | undefined;
  let controller = new AbortController();
  let settle: { resolve: () => void; reject: (error: unknown) => void } | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });

  const run = async (first: boolean): Promise<void> => {
    const started = performance.now();
    controller = new AbortController();
    const headers: Record<string, string> = { accept: 'text/event-stream', ...options.headers };
    if (lastSeq !== undefined) headers['last-event-id'] = String(lastSeq);
    let gotFirst = false;
    try {
      const response = await fetch(options.url, { headers, signal: controller.signal });
      if (!response.ok || response.body === null) {
        metrics.record(`connect ${channel}`, performance.now() - started, 'error', `http${String(response.status)}`);
        metrics.sampleError(`connect ${channel} ${String(response.status)} ${await response.text()}`);
        throw new Error(`${channel}: ${String(response.status)}`);
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value.replaceAll('\r\n', '\n');
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');
          const data = block
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
          if (data.length === 0) continue;
          const message = deliver(data, channel, metrics, options.onMessage);
          if (message === undefined) continue;
          lastSeq = Math.max(lastSeq ?? 0, message.seq);
          if (!gotFirst) {
            gotFirst = true;
            metrics.record(`connect ${channel}`, performance.now() - started, 'ok');
            if (first) settle?.resolve();
          }
        }
      }
      if (!closed) metrics.count(`${channel}: dropped`);
    } catch (error) {
      if (closed) return;
      metrics.count(`${channel}: dropped`);
      if (first && !gotFirst) {
        settle?.reject(error);
        return;
      }
    }
    if (closed) return;
    // `close()` may run during this wait (a closure TypeScript's narrowing can't see).
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!isClosed()) void run(false);
  };
  const isClosed = () => closed;
  void run(true);
  return {
    ready,
    close: () => {
      closed = true;
      controller.abort();
    },
  };
}

interface SocketOptions {
  /** Gets a fresh ticket URL for each connection (tickets last 60 s). */
  readonly url: () => Promise<string>;
  readonly channel: string;
  readonly metrics: Metrics;
  readonly onMessage?: OnMessage;
}

export function openSocket(options: SocketOptions): Live {
  const { channel, metrics } = options;
  let closed = false;
  let lastSeq: number | undefined;
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let settle: { resolve: () => void; reject: (error: unknown) => void } | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });

  const connect = async (first: boolean): Promise<void> => {
    const started = performance.now();
    let base: string;
    try {
      base = await options.url();
    } catch (error) {
      if (first) settle?.reject(error);
      else if (!closed) {
        setTimeout(() => {
          if (!closed) void connect(false);
        }, 1000);
      }
      return;
    }
    const url = new URL(base);
    if (lastSeq !== undefined) url.searchParams.set('lastEventId', String(lastSeq));
    const ws = new WebSocket(url);
    socket = ws;
    let gotFirst = false;
    ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return;
      const message = deliver(event.data, channel, metrics, options.onMessage);
      if (message === undefined) return;
      lastSeq = Math.max(lastSeq ?? 0, message.seq);
      if (!gotFirst) {
        gotFirst = true;
        metrics.record(`connect ${channel}`, performance.now() - started, 'ok');
        if (first) settle?.resolve();
      }
    });
    ws.addEventListener('close', (event) => {
      if (ping !== undefined) clearInterval(ping);
      if (closed) return;
      metrics.count(`${channel}: dropped`);
      if (!gotFirst) {
        metrics.record(`connect ${channel}`, performance.now() - started, 'error', `close${String(event.code)}`);
        if (first) {
          settle?.reject(new Error(`${channel}: closed ${String(event.code)} ${event.reason}`));
          return;
        }
      }
      setTimeout(() => {
        if (!closed) void connect(false);
      }, 1000);
    });
    ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send('ping');
    }, 30_000);
  };
  void connect(true);
  return {
    ready,
    close: () => {
      closed = true;
      if (ping !== undefined) clearInterval(ping);
      socket?.close();
    },
  };
}
