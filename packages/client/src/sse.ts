import { getEventIteratorSchemaDetails, type InferContractRouterOutputs } from '@orpc/contract';

import { contract, type Contract } from '@comandes/contract';

import type { ComandesClient } from './client.ts';
import { ComandesError, ComandesNetworkError, ComandesResponseError } from './errors.ts';
import {
  Broadcast,
  type ConnectionStatus,
  connectionLoop,
  type ReconnectOptions,
  type RetryVerdict,
  safely,
} from './live.ts';
import { resolvePath, type Transport, transportOf } from './transport.ts';
import { isAbortError, isRecord, toError } from './util.ts';

/**
 * `subscribeEvents()`: an SSE stream of the contract (`contract.streams`) that stays up.
 *
 * - **Resume.** It remembers the last SSE `id` (the event log's `seq`) and sends it back as `Last-Event-ID` when it
 *   reconnects, so the server sends only what was missed, or a fresh `snapshot`. Events whose `seq` is not above the
 *   last one are dropped, so a replay never applies twice. Store `lastEventId` to resume after a restart.
 * - **Dead connections.** The server sends a comment every 20 s. With no bytes for `heartbeatTimeoutMs` (45 s), the
 *   connection is dropped and opened again. The device coming back online or the page being shown again skips the
 *   wait.
 * - **Transports.** `fetch` (the default) streams the response body, so it sends the auth headers and sees the pings.
 *   It's what React Native uses too: React Native has no `EventSource`, and its built-in fetch can't stream, so
 *   create the client with `fetch` from `expo/fetch` (the default global fetch from Expo SDK 56). `eventSource` is
 *   for platforms that can only stream through `EventSource`: it opens the stream with a ticket from
 *   `POST /stream-tickets` (`EventSource` can't send headers) and gets a new ticket whenever it has to reopen it. It
 *   can't see the pings, so it relies on the platform to notice a dead connection.
 * - **Typed.** Each event is checked against the stream's schema; one that doesn't match (a newer event type) is
 *   skipped and reported to `onError`, and the stream carries on.
 */

type Streams = Contract['streams'];
export type StreamName = keyof Streams;
type StreamOutputs = InferContractRouterOutputs<Streams>;
/** The events of a stream: `PublicStreamEvent` for `event`, `CustomerStreamEvent` for `customerOrders`. */
export type StreamEvent<N extends StreamName> = StreamOutputs[N] extends AsyncIteratorObject<infer E> ? E : never;

/** The parts of `EventSource` the client uses, so a polyfill or a test double fits. */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  readonly addEventListener: (type: string, listener: (event: Event) => void) => void;
  readonly close: () => void;
}

export type EventSourceConstructor = new (url: string, init?: { withCredentials?: boolean }) => EventSourceLike;

export interface SubscribeOptions<N extends StreamName> {
  readonly stream: N;
  readonly eventId: string;
  /** Resume after this `seq`, one you stored. Without it, the stream starts with a `snapshot`. */
  readonly lastEventId?: string | number;
  /** Default `fetch`. See above. */
  readonly transport?: 'fetch' | 'eventSource';
  /** For `transport: 'eventSource'`. Default: the global `EventSource`. */
  readonly EventSource?: EventSourceConstructor;
  /** How long without a byte before the connection counts as dead. 0 turns it off. Default 45 s. */
  readonly heartbeatTimeoutMs?: number;
  readonly reconnect?: ReconnectOptions;
  /** Closes the subscription when it aborts. */
  readonly signal?: AbortSignal;
  readonly onEvent?: (event: StreamEvent<N>) => void;
  readonly onStatus?: (status: ConnectionStatus) => void;
  /** Problems that don't stop the stream, such as an event that doesn't match the contract (it's skipped). */
  readonly onError?: (error: unknown) => void;
}

export interface EventSubscription<E> extends AsyncIterable<E> {
  readonly status: ConnectionStatus;
  /** The last `seq` received, as the SSE `id`. Store it to resume later with `lastEventId`. */
  readonly lastEventId: string | undefined;
  /** Reconnect now (after the app comes back to the foreground, say). */
  readonly reconnect: () => void;
  /** Stops it for good. Iterators finish. */
  readonly close: () => void;
}

/** One server-sent event, as the parser dispatches it. */
export interface SseMessage {
  readonly event: string;
  readonly data: string;
  /** The last event id at this point of the stream (it carries over from earlier events). */
  readonly id: string | undefined;
}

export interface SseParserHandlers {
  readonly onMessage: (message: SseMessage) => void;
  readonly onComment?: (comment: string) => void;
  readonly onRetry?: (milliseconds: number) => void;
}

/**
 * The `text/event-stream` parser of the HTML standard (§9.2.6, "Interpreting an event stream"): any line ending,
 * a leading BOM, `data` lines joined with newlines, `id` that carries over, `retry`, and comments.
 */
export class SseParser {
  readonly #handlers: SseParserHandlers;
  #buffer = '';
  #started = false;
  #skipLineFeed = false;
  #data = '';
  #eventType = '';
  #lastEventId: string | undefined;

  constructor(handlers: SseParserHandlers) {
    this.#handlers = handlers;
  }

  get lastEventId(): string | undefined {
    return this.#lastEventId;
  }

  feed(chunk: string): void {
    let text = chunk;
    if (this.#skipLineFeed && text.length > 0) {
      this.#skipLineFeed = false;
      if (text.startsWith('\n')) text = text.slice(1);
    }
    text = this.#buffer + text;
    if (!this.#started && text.length > 0) {
      this.#started = true;
      if (text.startsWith('\uFEFF')) text = text.slice(1);
    }
    const lines = text.split(/\r\n|\r|\n/u);
    this.#buffer = lines.pop() ?? '';
    // A CR at the very end may be the first half of a CRLF split across chunks.
    if (text.endsWith('\r')) this.#skipLineFeed = true;
    for (const line of lines) this.#line(line);
  }

  #line(line: string): void {
    if (line === '') {
      this.#dispatch();
      return;
    }
    if (line.startsWith(':')) {
      this.#handlers.onComment?.(line.slice(1).trimStart());
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        this.#eventType = value;
        break;
      case 'data':
        this.#data += `${value}\n`;
        break;
      case 'id':
        if (!value.includes('\0')) this.#lastEventId = value;
        break;
      case 'retry':
        if (/^\d+$/u.test(value)) this.#handlers.onRetry?.(Number(value));
        break;
      default:
        break;
    }
  }

  #dispatch(): void {
    if (this.#data === '') {
      this.#eventType = '';
      return;
    }
    const message: SseMessage = {
      event: this.#eventType === '' ? 'message' : this.#eventType,
      data: this.#data.slice(0, -1),
      id: this.#lastEventId,
    };
    this.#data = '';
    this.#eventType = '';
    this.#handlers.onMessage(message);
  }
}

/** The server ended the stream with an oRPC `error` event. */
export class StreamFailedError extends Error {
  override readonly name = 'StreamFailedError';
  readonly status: number | undefined;
  constructor(status: number | undefined, message: string) {
    super(message);
    this.status = status;
  }
}

/** This platform can't stream the response (React Native's built-in fetch). Not retried. */
export class StreamUnsupportedError extends Error {
  override readonly name = 'StreamUnsupportedError';
}

export class HeartbeatTimeoutError extends Error {
  override readonly name = 'HeartbeatTimeoutError';
  constructor(milliseconds: number) {
    super(`Nothing from the server for ${String(milliseconds)} ms`);
  }
}

const TERMINAL_STATUSES = new Set([400, 401, 403, 404, 410, 422]);
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;

/** Whether a failed stream connection is worth opening again. */
export async function classifyStreamError(transport: Transport, error: unknown): Promise<RetryVerdict> {
  if (error instanceof StreamUnsupportedError) return { retry: false };
  if (error instanceof ComandesError) {
    if (error.status === 401) {
      return (await transport.refreshSession()) ? { retry: true, delayMs: 0 } : { retry: false };
    }
    if (TERMINAL_STATUSES.has(error.status)) return { retry: false };
    return error.retryAfterMs === undefined ? { retry: true } : { retry: true, delayMs: error.retryAfterMs };
  }
  if (error instanceof StreamFailedError && error.status !== undefined && TERMINAL_STATUSES.has(error.status)) {
    return { retry: false };
  }
  return { retry: true };
}

function streamFailure(data: string): StreamFailedError {
  try {
    const parsed: unknown = JSON.parse(data);
    if (isRecord(parsed)) {
      const status = typeof parsed['status'] === 'number' ? parsed['status'] : undefined;
      const message = typeof parsed['message'] === 'string' ? parsed['message'] : 'The stream failed';
      return new StreamFailedError(status, message);
    }
  } catch {
    // Not JSON: the message is the data itself.
  }
  return new StreamFailedError(undefined, data === '' ? 'The stream failed' : data);
}

/** Subscribes to an SSE stream. It connects at once, and keeps reconnecting until `close()` or `signal`. */
export function subscribeEvents<N extends StreamName>(
  client: ComandesClient,
  options: SubscribeOptions<N>,
): EventSubscription<StreamEvent<N>> {
  const transport = transportOf(client);
  const procedure: Streams[StreamName] = contract.streams[options.stream];
  const yields = getEventIteratorSchemaDetails(procedure['~orpc'].outputSchema)?.yields;
  const path = procedure['~orpc'].route.path;
  if (yields === undefined || path === undefined) throw new TypeError(`${options.stream} isn't an SSE stream`);
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;

  let lastEventId = options.lastEventId === undefined ? undefined : String(options.lastEventId);
  let lastSeq = lastEventId === undefined ? undefined : Number(lastEventId);
  let serverRetryMs: number | undefined;
  let status: ConnectionStatus = { state: 'connecting', attempt: 0 };

  const broadcast = new Broadcast<StreamEvent<N>>(() => {
    if (options.onEvent === undefined) loop.close();
  });

  const deliver = async (message: SseMessage): Promise<void> => {
    if (message.id !== undefined && message.id !== '') lastEventId = message.id;
    if (message.event === 'done') throw new StreamEnded();
    if (message.event === 'error') throw streamFailure(message.data);
    if (message.event !== 'message') return;
    let json: unknown;
    try {
      json = JSON.parse(message.data);
    } catch (error) {
      safely(options.onError, new ComandesResponseError('A stream event isn’t JSON', { cause: error }));
      return;
    }
    const result = await yields['~standard'].validate(json);
    if (result.issues !== undefined) {
      safely(
        options.onError,
        new ComandesResponseError(`An event of ${options.stream} doesn’t match the contract`, {
          issues: result.issues.map((issue) => ({ message: issue.message })),
        }),
      );
      return;
    }
    // Checked just above against this stream's event schema, which is what StreamEvent<N> is inferred from.
    const event = result.value as StreamEvent<N>;
    if (isRecord(event) && typeof event['seq'] === 'number') {
      const seq = event['seq'];
      if (event['type'] !== 'snapshot' && lastSeq !== undefined && seq <= lastSeq) return;
      lastSeq = seq;
    }
    safely(options.onEvent, event);
    broadcast.push(event);
  };

  const connectFetch = async (signal: AbortSignal, opened: () => void): Promise<void> => {
    const watchdog = new AbortController();
    const onAbort = (): void => {
      watchdog.abort(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let dead: HeartbeatTimeoutError | undefined;
    const touch = (): void => {
      if (heartbeatTimeoutMs <= 0) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        dead = new HeartbeatTimeoutError(heartbeatTimeoutMs);
        // Once the body is streaming, cancelling it ends the read; before that, only aborting the fetch can.
        if (reader === undefined) watchdog.abort(dead);
        else reader.cancel(dead).catch(() => undefined);
      }, heartbeatTimeoutMs);
    };
    try {
      touch();
      const url = resolvePath(transport.baseUrl, path, { eventId: options.eventId });
      const headers = new Headers(await transport.authHeaders());
      headers.set('accept', 'text/event-stream');
      if (lastEventId !== undefined) headers.set('last-event-id', lastEventId);
      const response = await transport.sendOk(url, { method: 'GET', headers, signal: watchdog.signal });
      if (!(response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
        throw new ComandesResponseError(
          `Expected an event stream, got ${response.headers.get('content-type') ?? 'no type'}`,
        );
      }
      if (response.body === null) {
        throw new StreamUnsupportedError(
          'This fetch can’t stream responses. In React Native, create the client with `fetch` from expo/fetch.',
        );
      }
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      const messages: SseMessage[] = [];
      const parser = new SseParser({
        onMessage: (message) => messages.push(message),
        onRetry: (milliseconds) => {
          serverRetryMs = milliseconds;
        },
      });
      opened();
      for (;;) {
        const { value, done } = await reader.read();
        if (dead !== undefined) throw dead;
        if (done) break;
        touch();
        parser.feed(decoder.decode(value, { stream: true }));
        for (const message of messages.splice(0)) await deliver(message);
      }
    } catch (error) {
      if (dead !== undefined) throw dead;
      if (error instanceof StreamEnded) return;
      if (signal.aborted) throw signal.reason;
      if (isAbortError(error) || error instanceof TypeError) {
        throw new ComandesNetworkError('The stream dropped', { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reader?.cancel().catch(() => undefined);
    }
  };

  const connectEventSource = async (signal: AbortSignal, opened: () => void): Promise<void> => {
    const Source = options.EventSource ?? (typeof EventSource === 'undefined' ? undefined : EventSource);
    if (Source === undefined) throw new StreamUnsupportedError('There’s no EventSource here: use the fetch transport.');
    const { ticket } = await client.auth.createStreamTicket(
      { body: { eventId: options.eventId, stream: options.stream } },
      { signal },
    );
    const url = resolvePath(transport.baseUrl, path, { eventId: options.eventId });
    url.searchParams.set('ticket', ticket);
    if (lastEventId !== undefined) url.searchParams.set('lastEventId', lastEventId);
    const source = new Source(url.href, { withCredentials: transport.auth.kind === 'memberCookie' });
    let chain = Promise.resolve();

    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown): void => {
        source.close();
        signal.removeEventListener('abort', onAbort);
        if (error === undefined) resolve();
        else reject(toError(error));
      };
      const onAbort = (): void => {
        finish(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const enqueue = (message: SseMessage): void => {
        chain = chain
          .then(() => deliver(message))
          .catch((error: unknown) => {
            finish(error instanceof StreamEnded ? undefined : error);
          });
      };
      source.onopen = () => {
        opened();
      };
      source.onmessage = (event: MessageEvent<unknown>) => {
        enqueue({
          event: 'message',
          data: String(event.data),
          id: event.lastEventId === '' ? undefined : event.lastEventId,
        });
      };
      source.addEventListener('done', () => {
        enqueue({ event: 'done', data: '', id: undefined });
      });
      source.addEventListener('error', (event: Event) => {
        if ('data' in event && typeof event.data === 'string') {
          // An `event: error` the server sent (oRPC's way to fail a stream), not a connection error.
          enqueue({ event: 'error', data: event.data, id: undefined });
        } else if (source.readyState === EVENT_SOURCE_CLOSED) {
          // EventSource gave up (the ticket expired, or the server refused it): reopen with a fresh ticket.
          finish(new ComandesNetworkError('The stream closed'));
        }
        // Otherwise EventSource is reconnecting by itself, with Last-Event-ID.
      });
    });
  };

  const loop = connectionLoop({
    connect: options.transport === 'eventSource' ? connectEventSource : connectFetch,
    classify: (error) => classifyStreamError(transport, error),
    endedDelayMs: () => serverRetryMs,
    onStatus: (next) => {
      status = next;
      safely(options.onStatus, next);
    },
    onClosed: (error) => {
      broadcast.end(error);
    },
    ...(options.reconnect === undefined ? {} : { reconnect: options.reconnect }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });

  return {
    get status() {
      return status;
    },
    get lastEventId() {
      return lastEventId;
    },
    reconnect: loop.reconnect,
    close: loop.close,
    [Symbol.asyncIterator]: () => broadcast.iterator(),
  };
}

const EVENT_SOURCE_CLOSED = 2;

/** The server ended the stream (`event: done`): it's reopened after a short wait. */
class StreamEnded extends Error {
  override readonly name = 'StreamEnded';
}
