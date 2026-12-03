import { z } from 'zod';

import { MemberSocketMessage as MemberSocketMessageSchema } from '@comandes/contract';

import type { ComandesClient } from './client.ts';
import { ComandesNetworkError, ComandesResponseError } from './errors.ts';
import { Broadcast, type ConnectionStatus, connectionLoop, type ReconnectOptions, safely, watchWake } from './live.ts';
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
  /**
   * How long `checkAlive()` (and the page or the network coming back) waits for an answer before it counts the socket
   * as dead and reconnects. Default 3 s.
   */
  readonly probeTimeoutMs?: number;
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
  /** Reconnect now: drops an open socket and opens a fresh one, which catches up from `lastSeq`. */
  readonly reconnect: () => void;
  /**
   * Checks that an open socket still answers (when the app comes back to the foreground, say): it pings now, and
   * reconnects if no answer comes within `probeTimeoutMs`. A socket waiting to reconnect tries at once. A phone that
   * slept with the socket "open" finds out in seconds instead of after the next ping and its timeout.
   */
  readonly checkAlive: () => void;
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

/**
 * The member socket's close codes:
 * - `normal` 1000, `goingAway` 1001: a normal close (a deploy restarting the server, say): it reconnects;
 * - `policy` 1008: refused for good (`refused`);
 * - `resync` 4000: this client closes with it to start over (a gap in `seq`, a message it can't read): it reconnects;
 * - `sessionEnded` 4001, and the rest of 4001–4099: the API ended the socket's session or device (sign-out, a revoked
 *   session or shared device, a closed event). The client tries one session refresh: if it works it reconnects,
 *   otherwise it stops for good with `reason: 'sessionEnded'`, so the app signs out;
 * - 4400–4499: refused for good (`refused`);
 * - anything else (1006 dropped, 1011 a server error): it reconnects with backoff.
 */
export const SOCKET_CLOSE_CODES = {
  normal: 1000,
  goingAway: 1001,
  policy: 1008,
  resync: 4000,
  sessionEnded: 4001,
} as const;

/** Why the server closed the socket for good: its session or device ended, or it refused it. */
export type SocketRefusal = 'sessionEnded' | 'refused';

function refusalOf(code: number): SocketRefusal | undefined {
  if (code > SOCKET_CLOSE_CODES.resync && code < 4100) return 'sessionEnded';
  if (code === SOCKET_CLOSE_CODES.policy || (code >= 4400 && code < 4500)) return 'refused';
  return undefined;
}

/**
 * The server closed the socket with a code that means "don't come back as you are": 4001–4099 (the session or device
 * ended), 4400–4499, or 1008. `reason` says which.
 */
export class SocketRefusedError extends Error {
  override readonly name = 'SocketRefusedError';
  readonly code: number;
  readonly reason: SocketRefusal;
  constructor(code: number, message: string) {
    super(message === '' ? `The socket was refused (${String(code)})` : message);
    this.code = code;
    this.reason = refusalOf(code) ?? 'refused';
  }
}

class SocketDeadError extends ComandesNetworkError {
  constructor(milliseconds: number) {
    super(`No pong within ${String(milliseconds)} ms`, { timedOut: true });
  }
}

const WEBSOCKET_OPEN = 1;
const CLOSE_NORMAL: number = SOCKET_CLOSE_CODES.normal;
const CLOSE_GOING_AWAY: number = SOCKET_CLOSE_CODES.goingAway;
const CLOSE_RESYNC: number = SOCKET_CLOSE_CODES.resync;

/**
 * The contract's `LIVE_SOCKET_PATH`. Spelled out because the contract exports it from its OpenAPI module, which would
 * pull the OpenAPI generator into every app's bundle; a test checks the two agree.
 */
export const LIVE_PATH = '/events/{eventId}/live';

export function connectMemberSocket(client: ComandesClient, options: MemberSocketOptions): MemberSocket {
  const transport = transportOf(client);
  const { validation } = transport;
  const pingIntervalMs = options.pingIntervalMs ?? 20_000;
  const pongTimeoutMs = options.pongTimeoutMs ?? 10_000;
  const probeTimeoutMs = options.probeTimeoutMs ?? 3000;
  /** Pings the open socket now and waits `probeTimeoutMs` for an answer; set while a socket is open. */
  let probe: (() => void) | undefined;
  let unwatchWake: (() => void) | undefined;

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
        probe = undefined;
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
      const ping = (timeoutMs = pongTimeoutMs): void => {
        if (socket.readyState !== WEBSOCKET_OPEN) return;
        socket.send('ping');
        pongTimer ??= setTimeout(() => {
          settle(new SocketDeadError(timeoutMs), CLOSE_RESYNC);
        }, timeoutMs);
      };

      socket.onopen = () => {
        pinger = setInterval(ping, pingIntervalMs);
        probe = () => {
          // A ping already waiting for its answer keeps its own timeout; otherwise this one waits only briefly.
          if (pongTimer === undefined) ping(probeTimeoutMs);
        };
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
        if (refusalOf(event.code) !== undefined) settle(new SocketRefusedError(event.code, event.reason));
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
      if (error instanceof SocketRefusedError) {
        if (error.reason === 'refused') return { retry: false, reason: 'refused' };
        // The session or device ended. A refresh that works (the session was only rotated) comes back with backoff,
        // so a server that keeps ending it can't make a storm; one that fails means it's over: the app signs out.
        return (await transport.refreshSession()) ? { retry: true } : { retry: false, reason: 'sessionEnded' };
      }
      return classifyStreamError(transport, error);
    },
    onStatus: (next) => {
      connection = next;
      // It's open once the first message (snapshot or resumed) came in, so it's answering too.
      online = next.state === 'open';
      safely(options.onStatus, status());
    },
    onClosed: (error) => {
      unwatchWake?.();
      unwatchWake = undefined;
      broadcast.end(error);
    },
    onOffline: () => {
      setOnline(false);
      loop.reconnect();
    },
    ...(options.reconnect === undefined ? {} : { reconnect: options.reconnect }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });

  const checkAlive = (): void => {
    if (loop.closed) return;
    if (probe !== undefined) probe();
    // Waiting to retry: try now. One already connecting is left to finish.
    else if (connection.state === 'reconnecting') loop.reconnect();
  };
  // The page shown again or the network back: an "open" socket may have died meanwhile without a close event.
  if (!loop.closed) unwatchWake = watchWake(checkAlive);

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
    checkAlive,
    close: loop.close,
    [Symbol.asyncIterator]: () => broadcast.iterator(),
  };
}
