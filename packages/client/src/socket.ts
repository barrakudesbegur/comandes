import { z } from 'zod';

import { MemberSocketMessage as MemberSocketMessageSchema } from '@comandes/contract';

import type { ComandesClient } from './client.ts';
import { ComandesNetworkError, ComandesResponseError } from './errors.ts';
import { Broadcast, type ConnectionStatus, connectionLoop, type ReconnectOptions, safely } from './live.ts';
import { classifyStreamError, StreamUnsupportedError } from './sse.ts';
import { resolvePath, transportOf } from './transport.ts';
import { toError } from './util.ts';
import { checkValue, isUnknownMember, type Lenient, unknownMember } from './validation.ts';

/**
 * `connectMemberSocket()`: the member app's live channel, `GET /events/{eventId}/live` as a WebSocket
 * (contract › realtime/live.ts).
 *
 * - **Auth.** Each connection opens with a fresh stream ticket (`?ticket=`), since a browser can't set headers on a
 *   WebSocket. Getting the ticket is a normal call, so an ended session shows up there, as a `ComandesError`.
 * - **Resume.** It reconnects with `lastEventId` set to the last `seq`, and the server catches up from there
 *   (`resumed`) or starts over (`snapshot`). Each delta's `prevSeq` must be the last `seq` seen: if it isn't, a
 *   message was missed, so it reconnects without `lastEventId` for a fresh snapshot. Duplicates are dropped.
 * - **Alive.** It sends `ping` every 20 s; with no answer (or any other message) within 10 s, the socket counts as
 *   dead, and it reconnects with backoff. `online` is true while the socket is open and answering.
 * - **Typed, and lenient.** Messages are `MemberSocketMessage`s, checked as the client's `validation` says
 *   (validation.ts): one of a known type that doesn't quite match (a newer enum value) is delivered repaired, and
 *   reported to `onValidationIssue`. A type this version doesn't know (or, with `validation: 'strict'`, any message
 *   that doesn't match) is delivered as `{ type: 'unknown', raw }`: skip it. Its `seq` and `prevSeq` are still
 *   followed, as the contract asks, so the chain stays whole.
 */

/** A message of the member socket, with `{ type: 'unknown', raw }` for one this version doesn't know. */
export type MemberSocketMessage = Lenient<typeof MemberSocketMessageSchema>;

export interface MemberSocketStatus extends ConnectionStatus {
  /** The socket is open, and has answered within the ping timeout. */
  readonly online: boolean;
}

export interface MemberSocketOptions {
  readonly eventId: string;
  /** Resume after this `seq`. Without it, the socket starts with a `snapshot`. */
  readonly lastEventId?: number | string;
  /**
   * Makes the WebSocket. Default: `new WebSocket(url)`. A React Native or Node app can pass its own (to add headers,
   * say).
   */
  readonly createWebSocket?: (url: string) => WebSocket;
  /** Default 20 s. */
  readonly pingIntervalMs?: number;
  /** How long to wait for an answer to a ping. Default 10 s. */
  readonly pongTimeoutMs?: number;
  readonly reconnect?: ReconnectOptions;
  readonly signal?: AbortSignal;
  readonly onMessage?: (message: MemberSocketMessage) => void;
  readonly onStatus?: (status: MemberSocketStatus) => void;
  /**
   * Problems that don't close the socket: a message that isn't JSON or has no `seq`, and, with `validation:
   * 'strict'`, one that doesn't match the contract.
   */
  readonly onError?: (error: unknown) => void;
}

export interface MemberSocket extends AsyncIterable<MemberSocketMessage> {
  readonly status: MemberSocketStatus;
  readonly online: boolean;
  /** The last `seq` seen. */
  readonly lastSeq: number | undefined;
  /** Reconnect now (when the app comes back to the foreground, say). */
  readonly reconnect: () => void;
  readonly close: () => void;
}

/** The parts of every message the client follows, known type or not. */
const Envelope = z.object({
  type: z.string(),
  seq: z.int().min(0),
  prevSeq: z.int().min(0).optional(),
});

/** A message went missing: reconnect for a fresh snapshot. */
export class SeqGapError extends Error {
  override readonly name = 'SeqGapError';
  constructor(expected: number, got: number) {
    super(`Expected a message after seq ${String(expected)}, got one after ${String(got)}`);
  }
}

/** The server closed the socket with a code that means "don't come back" (4400–4499, or 1008). */
export class SocketRefusedError extends Error {
  override readonly name = 'SocketRefusedError';
  readonly code: number;
  constructor(code: number, reason: string) {
    super(reason === '' ? `The socket was refused (${String(code)})` : reason);
    this.code = code;
  }
}

class SocketDeadError extends ComandesNetworkError {
  constructor(milliseconds: number) {
    super(`No pong within ${String(milliseconds)} ms`, { timedOut: true });
  }
}

const WEBSOCKET_OPEN = 1;
const CLOSE_NORMAL = 1000;
const CLOSE_GOING_AWAY = 1001;
const CLOSE_POLICY = 1008;
const CLOSE_RESYNC = 4000;

/**
 * The contract's `LIVE_SOCKET_PATH`. Spelled out because the contract exports it from its OpenAPI module, which would
 * pull the OpenAPI generator into every app's bundle; a test checks the two agree.
 */
export const LIVE_PATH = '/events/{eventId}/live';

function isRefusal(code: number): boolean {
  return code === CLOSE_POLICY || (code >= 4400 && code < 4500);
}

export function connectMemberSocket(client: ComandesClient, options: MemberSocketOptions): MemberSocket {
  const transport = transportOf(client);
  const { validation } = transport;
  const pingIntervalMs = options.pingIntervalMs ?? 20_000;
  const pongTimeoutMs = options.pongTimeoutMs ?? 10_000;

  let lastSeq = options.lastEventId === undefined ? undefined : Number(options.lastEventId);
  let resync = false;
  let online = false;
  let connection: ConnectionStatus = { state: 'connecting', attempt: 0 };
  const status = (): MemberSocketStatus => ({ ...connection, online });
  const setOnline = (next: boolean): void => {
    if (online === next) return;
    online = next;
    safely(options.onStatus, status());
  };

  const broadcast = new Broadcast<MemberSocketMessage>(() => {
    if (options.onMessage === undefined) loop.close();
  });

  /** Follows `seq`; returns the message to deliver, or nothing. Throws `SeqGapError` on a gap. */
  const receive = (json: unknown): MemberSocketMessage | undefined => {
    const envelope = Envelope.safeParse(json);
    if (!envelope.success) {
      safely(
        options.onError,
        new ComandesResponseError('A socket message has no type or seq', { cause: envelope.error }),
      );
      return undefined;
    }
    const { type, seq, prevSeq } = envelope.data;
    if (type === 'snapshot' || type === 'resumed') {
      lastSeq = seq;
      resync = false;
    } else {
      if (lastSeq !== undefined && seq <= lastSeq) return undefined;
      if (lastSeq !== undefined && prevSeq !== undefined && prevSeq !== lastSeq) {
        throw new SeqGapError(lastSeq, prevSeq);
      }
      lastSeq = seq;
    }
    const { value, issues } = checkValue(MemberSocketMessageSchema, json);
    if (issues.length === 0) {
      // Checked just above against the socket's message union.
      return value as MemberSocketMessage;
    }
    validation.report({ source: 'live', issues, received: json });
    if (validation.mode === 'strict') {
      safely(
        options.onError,
        new ComandesResponseError(`A socket message (${type}) doesn’t match the contract`, { issues }),
      );
      return unknownMember('type', json);
    }
    // Checked just above, leniently: a known member repaired, or the union's unknown member.
    return isUnknownMember(value) ? unknownMember('type', json) : (value as MemberSocketMessage);
  };

  const connect = async (signal: AbortSignal, opened: () => void): Promise<void> => {
    const create =
      options.createWebSocket ??
      (typeof WebSocket === 'undefined' ? undefined : (url: string): WebSocket => new WebSocket(url));
    if (create === undefined) throw new StreamUnsupportedError('There’s no WebSocket here: pass createWebSocket.');
    const { ticket } = await client.auth.createStreamTicket(
      { body: { eventId: options.eventId, stream: 'live' } },
      { signal },
    );
    const url = resolvePath(transport.baseUrl, LIVE_PATH, { eventId: options.eventId });
    url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
    url.searchParams.set('ticket', ticket);
    if (lastSeq !== undefined && !resync) url.searchParams.set('lastEventId', String(lastSeq));
    const socket = create(url.href);

    await new Promise<void>((resolve, reject) => {
      let pinger: ReturnType<typeof setInterval> | undefined;
      let pongTimer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      const settle = (error?: unknown, closeCode = CLOSE_NORMAL): void => {
        if (settled) return;
        settled = true;
        clearInterval(pinger);
        clearTimeout(pongTimer);
        signal.removeEventListener('abort', onAbort);
        setOnline(false);
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        if (socket.readyState <= WEBSOCKET_OPEN) socket.close(closeCode);
        if (error === undefined) resolve();
        else reject(toError(error));
      };
      const onAbort = (): void => {
        settle(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });

      const heard = (): void => {
        clearTimeout(pongTimer);
        pongTimer = undefined;
        if (connection.state === 'open') setOnline(true);
      };
      const ping = (): void => {
        if (socket.readyState !== WEBSOCKET_OPEN) return;
        socket.send('ping');
        pongTimer ??= setTimeout(() => {
          settle(new SocketDeadError(pongTimeoutMs), CLOSE_RESYNC);
        }, pongTimeoutMs);
      };

      socket.onopen = () => {
        pinger = setInterval(ping, pingIntervalMs);
      };
      socket.onmessage = (event: MessageEvent<unknown>) => {
        heard();
        if (event.data === 'pong' || typeof event.data !== 'string') return;
        let json: unknown;
        try {
          json = JSON.parse(event.data);
        } catch (error) {
          safely(options.onError, new ComandesResponseError('A socket message isn’t JSON', { cause: error }));
          return;
        }
        let message: MemberSocketMessage | undefined;
        try {
          message = receive(json);
        } catch (error) {
          resync = true;
          settle(error, CLOSE_RESYNC);
          return;
        }
        if (message === undefined) return;
        if (message.type === 'snapshot' || message.type === 'resumed') opened();
        safely(options.onMessage, message);
        broadcast.push(message);
      };
      socket.onclose = (event: CloseEvent) => {
        if (isRefusal(event.code)) settle(new SocketRefusedError(event.code, event.reason));
        else if (event.code === CLOSE_NORMAL || event.code === CLOSE_GOING_AWAY) settle();
        else settle(new ComandesNetworkError(`The socket closed (${String(event.code)})`));
      };
      socket.onerror = () => {
        // A close event follows, with the code.
      };
    });
  };

  const loop = connectionLoop({
    connect,
    classify: async (error) => {
      if (error instanceof SeqGapError) return { retry: true, delayMs: 0 };
      if (error instanceof SocketRefusedError) return { retry: false, reason: 'refused' };
      return classifyStreamError(transport, error);
    },
    onStatus: (next) => {
      connection = next;
      // It's open once the first message (snapshot or resumed) came in, so it's answering too.
      online = next.state === 'open';
      safely(options.onStatus, status());
    },
    onClosed: (error) => {
      broadcast.end(error);
    },
    onOffline: () => {
      setOnline(false);
      loop.reconnect();
    },
    ...(options.reconnect === undefined ? {} : { reconnect: options.reconnect }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });

  return {
    get status() {
      return status();
    },
    get online() {
      return online;
    },
    get lastSeq() {
      return lastSeq;
    },
    reconnect: loop.reconnect,
    close: loop.close,
    [Symbol.asyncIterator]: () => broadcast.iterator(),
  };
}
