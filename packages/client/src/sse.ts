import { getEventIteratorSchemaDetails } from '@orpc/contract';
import { z } from 'zod';

import {
  contract,
  type Contract,
  type CustomerStreamEvent as CustomerStreamEventSchema,
  type PublicStreamEvent as PublicStreamEventSchema,
} from '@comandes/contract';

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
import { checkValue, type ContractIssue, isUnknownMember, type Lenient, unknownMember } from './validation.ts';

/**
 * `subscribeEvents()`: an SSE stream of the contract (`contract.streams`) that stays up.
 *
 * - **Resume.** It remembers the last SSE `id` (the event log's `seq`) and sends it back as `Last-Event-ID` when it
 *   reconnects, so the server sends only what was missed, or a fresh `snapshot`. Events whose `seq` is not above the
 *   last one are dropped, so a replay never applies twice. An `id` with no data (an id-only frame) moves it on too.
 *   Store `lastEventId` to resume after a restart.
 * - **Dead connections.** The server sends a comment every 20 s. With no bytes for `heartbeatTimeoutMs` (45 s), the
 *   connection is dropped and opened again. The device coming back online or the page being shown again skips the
 *   wait.
 * - **Transports.** `fetch` (the default) streams the response body, so it sends the auth headers and sees the pings.
 *   It's what React Native uses too: React Native has no `EventSource`, and its built-in fetch can't stream, so
 *   create the client with `fetch` from `expo/fetch` (the default global fetch from Expo SDK 56). `eventSource` is
 *   for platforms that can only stream through `EventSource`: it opens the stream with a ticket from
 *   `POST /stream-tickets` (`EventSource` can't send headers) and gets a new ticket whenever it has to reopen it. It
 *   can't see the pings, so it relies on the platform to notice a dead connection.
 * - **Typed, and lenient.** Each event is checked against the stream's schema, as the client's `validation` says
 *   (validation.ts). An event of a known type is delivered, repaired where it doesn't match (a newer enum value, say),
 *   and the mismatch reported to `onValidationIssue`. An event the client can't apply (a newer `type`, or anything
 *   unreadable; with `validation: 'strict'`, any event that doesn't match) is delivered as `{ type: 'unknown', raw }`
 *   and doesn't move `lastEventId` on: the app may have missed a change, so the stream reconnects without
 *   `Last-Event-ID` and starts over from a fresh `snapshot`.
 * - **`204 No Content`** stops the stream for good, as the SSE standard says: the status closes with `reason:
 *   'noContent'`, and iterators finish.
 */

type Streams = Contract['streams'];
export type StreamName = keyof Streams;

/** Each stream's event schema. oRPC's `eventIterator` keeps only the parsed type; a test checks the two agree. */
export interface StreamSchemas {
  readonly event: typeof PublicStreamEventSchema;
  readonly customerOrders: typeof CustomerStreamEventSchema;
}

/**
 * The events of a stream: `PublicStreamEvent` for `event`, `CustomerStreamEvent` for `customerOrders`, each with
 * `{ type: 'unknown', raw }` for an event this version can't apply.
 */
export type StreamEvent<N extends StreamName> = Lenient<StreamSchemas[N]>;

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
  /**
   * Problems that don't stop the stream. With `validation: 'strict'`, also every event that doesn't match the
   * contract, as a `ComandesResponseError` (lenient ones go to the client's `onValidationIssue`).
   */
  readonly onError?: (error: unknown) => void;
}

export interface EventSubscription<E> extends AsyncIterable<E> {
  readonly status: ConnectionStatus;
  /**
   * The last `seq` received and applied, as the SSE `id`. Store it to resume later with `lastEventId`. `undefined`
   * after an `unknown` event, until the fresh snapshot comes: storing that means "start over", which is right.
   */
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
  /**
   * A block with an `id` and no data ended: the event source's last event id is now `id` (`''` resets it). Servers
   * send these to move a client on past entries it doesn't get.
   */
  readonly onId?: (id: string) => void;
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
  #blockHasId = false;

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
        if (!value.includes('\0')) {
          this.#lastEventId = value;
          this.#blockHasId = true;
        }
        break;
      case 'retry':
        if (/^\d+$/u.test(value)) this.#handlers.onRetry?.(Number(value));
        break;
      default:
        break;
    }
  }

  #dispatch(): void {
    const hadId = this.#blockHasId;
    this.#blockHasId = false;
    if (this.#data === '') {
      this.#eventType = '';
      if (hadId) this.#handlers.onId?.(this.#lastEventId ?? '');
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

/**
 * An event couldn't be applied (a newer type, or unreadable), so the stream reconnects without `Last-Event-ID` for a
 * fresh snapshot. It's the `error` of that `reconnecting` status.
 */
export class StreamResyncError extends Error {
  override readonly name = 'StreamResyncError';
  readonly issues: readonly ContractIssue[];
  constructor(issues: readonly ContractIssue[]) {
    super('An event doesn’t match the contract: starting over from a snapshot');
    this.issues = issues;
  }
}

/** The server answered 204 No Content: nothing to stream, and don't come back. */
class StreamNoContent extends Error {
  override readonly name = 'StreamNoContent';
}

const TERMINAL_STATUSES = new Set([400, 401, 403, 404, 410, 422]);
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;

/** Whether a failed stream connection is worth opening again. */
export async function classifyStreamError(transport: Transport, error: unknown): Promise<RetryVerdict> {
  if (error instanceof StreamNoContent) return { retry: false, reason: 'noContent' };
  if (error instanceof StreamUnsupportedError) return { retry: false, reason: 'unsupported' };
  if (error instanceof ComandesError) {
    if (error.status === 401) {
      return (await transport.refreshSession()) ? { retry: true, delayMs: 0 } : { retry: false, reason: 'refused' };
    }
    // `featureDisabled` is a 503, but the feature is switched off: coming back won't help.
    if (TERMINAL_STATUSES.has(error.status) || error.is('featureDisabled')) return { retry: false, reason: 'refused' };
    return error.retryAfterMs === undefined ? { retry: true } : { retry: true, delayMs: error.retryAfterMs };
  }
  if (error instanceof StreamFailedError && error.status !== undefined && TERMINAL_STATUSES.has(error.status)) {
    return { retry: false, reason: 'refused' };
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
  const { validation } = transport;
  const procedure: Streams[StreamName] = contract.streams[options.stream];
  const yields: unknown = getEventIteratorSchemaDetails(procedure['~orpc'].outputSchema)?.yields;
  const path = procedure['~orpc'].route.path;
  if (!(yields instanceof z.core.$ZodType) || path === undefined) {
    throw new TypeError(`${options.stream} isn't an SSE stream`);
  }
  const source = `streams.${options.stream}`;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;

  let lastEventId = options.lastEventId === undefined ? undefined : String(options.lastEventId);
  let lastSeq = lastEventId === undefined ? undefined : Number(lastEventId);
  let serverRetryMs: number | undefined;
  let status: ConnectionStatus = { state: 'connecting', attempt: 0 };
  /** Whether an event was applied since the last resync: if not, the next resync waits its backoff. */
  let appliedSinceResync = true;

  const broadcast = new Broadcast<StreamEvent<N>>(() => {
    if (options.onEvent === undefined) loop.close();
  });

  const emit = (event: StreamEvent<N>): void => {
    safely(options.onEvent, event);
    broadcast.push(event);
  };

  /** Moves `lastEventId` on to an event's id, once it's been applied. */
  const advance = (id: string | undefined): void => {
    if (id !== undefined && id !== '') lastEventId = id;
  };

  const deliver = (message: SseMessage): void => {
    if (message.event === 'done') {
      advance(message.id);
      throw new StreamEnded();
    }
    if (message.event === 'error') throw streamFailure(message.data);
    if (message.event !== 'message') {
      advance(message.id);
      return;
    }
    let received: unknown = message.data;
    let readable = true;
    try {
      received = JSON.parse(message.data);
    } catch {
      readable = false;
    }
    const checked = readable
      ? checkValue(yields, received)
      : { value: unknownMember('type', received), issues: [{ message: 'The event’s data isn’t JSON', path: [] }] };
    const { issues } = checked;
    if (issues.length > 0) {
      validation.report({ source, issues, received });
      if (validation.mode === 'strict') {
        safely(
          options.onError,
          new ComandesResponseError(`An event of ${options.stream} doesn’t match the contract`, { issues }),
        );
      }
    }
    if (isUnknownMember(checked.value) || (issues.length > 0 && validation.mode === 'strict')) {
      // Not applied, so not seen: deliver it as unknown, and start over from a snapshot rather than resume past it.
      // `unknownMember('type', …)` is the stream union's own unknown member, which StreamEvent<N> includes.
      emit(unknownMember('type', received) as StreamEvent<N>);
      lastEventId = undefined;
      throw new StreamResyncError(issues);
    }
    advance(message.id);
    appliedSinceResync = true;
    const { value } = checked;
    if (isRecord(value) && typeof value['seq'] === 'number') {
      const seq = value['seq'];
      if (value['type'] !== 'snapshot' && lastSeq !== undefined && seq <= lastSeq) return;
      lastSeq = seq;
    }
    // Checked just above against this stream's event schema, leniently: what StreamEvent<N> = Lenient<…> describes.
    emit(value as StreamEvent<N>);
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
      if (response.status === 204) {
        await response.body?.cancel().catch(() => undefined);
        throw new StreamNoContent('The server has nothing to stream (204 No Content)');
      }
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
      // Messages and id-only frames, in the order they came.
      const queue: ({ readonly message: SseMessage } | { readonly id: string })[] = [];
      const parser = new SseParser({
        onMessage: (message) => queue.push({ message }),
        onId: (id) => queue.push({ id }),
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
        for (const item of queue.splice(0)) {
          if ('id' in item) lastEventId = item.id === '' ? undefined : item.id;
          else deliver(item.message);
        }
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
      let stopped = false;
      const enqueue = (message: SseMessage): void => {
        if (stopped) return;
        try {
          deliver(message);
        } catch (error) {
          stopped = true;
          finish(error instanceof StreamEnded ? undefined : error);
        }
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
    classify: (error) => {
      if (error instanceof StreamResyncError) {
        // At once the first time; if the fresh snapshot can't be applied either, with backoff.
        const first = appliedSinceResync;
        appliedSinceResync = false;
        return first ? { retry: true, delayMs: 0 } : { retry: true };
      }
      return classifyStreamError(transport, error);
    },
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
