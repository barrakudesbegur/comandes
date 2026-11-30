import { z } from 'zod';

import type { CustomerId, DeviceId, MemberId, OrderId } from '@comandes/domain';

import type { EventLog } from './log.ts';
import type { LogEntry } from './types.ts';

/**
 * Fan-out of the event log (ADR 0003):
 * - **Members:** hibernated WebSockets (`ctx.acceptWebSocket`), so an idle room costs nothing while the bar's
 *   tablets stay connected. `ping` → `pong` is answered by the runtime without waking the room. Each socket's
 *   attachment keeps the last seq it got, for `prevSeq`. Nothing about who is connected is ever written to storage
 *   (no presence rows).
 * - **Customers and other apps:** SSE. A subscriber gets the public stream, one customer's orders, or the one order
 *   a pay token reaches; reconnecting
 *   with `Last-Event-ID` (or `?lastEventId=`) sends what it missed from the log. A comment every 20 s keeps proxies
 *   from closing it. SSE responses keep the room awake while open, which is fine: a room with customers watching is
 *   an event in progress.
 */

export const MEMBER_TAG = 'member';
export const sessionTag = (sessionId: string): string => `session:${sessionId}`;
export const deviceTag = (deviceId: string): string => `device:${deviceId}`;

export const SocketAttachment = z.object({
  memberId: z.string(),
  sessionId: z.string(),
  deviceId: z.string(),
  lastSent: z.int().min(0),
});
export type SocketAttachment = z.output<typeof SocketAttachment>;

/** The most entries a reconnect replays before it gets a fresh snapshot instead. */
export const MAX_REPLAY = 1000;

export const SSE_HEARTBEAT_MS = 20_000;

export function attachmentOf(ws: WebSocket): SocketAttachment | undefined {
  const parsed = SocketAttachment.safeParse(ws.deserializeAttachment());
  return parsed.success ? parsed.data : undefined;
}

export function memberMessage(entry: LogEntry, prevSeq: number): string | undefined {
  if (entry.members === undefined) return undefined;
  return JSON.stringify({ ...entry.members, seq: entry.seq, prevSeq, at: entry.at });
}

/** Sends the entries to every member socket, each with its own `prevSeq`. */
export function sendToMembers(sockets: readonly WebSocket[], entries: readonly LogEntry[]): void {
  const visible = entries.filter((entry) => entry.members !== undefined);
  if (visible.length === 0) return;
  for (const ws of sockets) {
    const attachment = attachmentOf(ws);
    if (attachment === undefined) continue;
    let lastSent = attachment.lastSent;
    try {
      for (const entry of visible) {
        const message = memberMessage(entry, lastSent);
        if (message === undefined) continue;
        ws.send(message);
        lastSent = entry.seq;
      }
      ws.serializeAttachment({ ...attachment, lastSent });
    } catch {
      // A socket that is closing: its client reconnects and catches up.
    }
  }
}

// SSE ----------------------------------------------------------------------------------------------------------------

/** Who a stream is for: anyone (the public stream), one customer's orders, or one order (a pay token's). */
export type SseAudience =
  | { readonly kind: 'public' }
  | { readonly kind: 'customer'; readonly customerId: CustomerId }
  | { readonly kind: 'order'; readonly orderId: OrderId };

interface SseSubscriber {
  readonly audience: SseAudience;
  readonly writer: WritableStreamDefaultWriter<Uint8Array>;
}

const encoder = new TextEncoder();

export function sseMessage(seq: number, data: unknown): string {
  return `id: ${String(seq)}\nevent: message\ndata: ${JSON.stringify(data)}\n\n`;
}

/** What a subscriber gets for an entry, or nothing. */
export function sseDataFor(audience: SseAudience, entry: LogEntry): unknown {
  if (audience.kind === 'public') {
    return entry.public === undefined ? undefined : { ...entry.public, seq: entry.seq, at: entry.at };
  }
  const { customer } = entry;
  if (customer === undefined) return undefined;
  const mine =
    audience.kind === 'customer' ? customer.customerId === audience.customerId : customer.orderId === audience.orderId;
  return mine ? { ...customer.message, seq: entry.seq, at: entry.at } : undefined;
}

export class SseHub {
  readonly #subscribers = new Set<SseSubscriber>();
  #heartbeat: ReturnType<typeof setInterval> | undefined;

  get size(): number {
    return this.#subscribers.size;
  }

  /**
   * Opens a stream: catches up from `lastEventId` when the log can, otherwise starts with `snapshot()`. Returns the
   * Response to send.
   */
  open(options: {
    readonly audience: SseAudience;
    readonly lastEventId: number | undefined;
    readonly log: EventLog;
    readonly lastSeq: number;
    readonly snapshot: () => unknown;
    readonly signal?: AbortSignal;
  }): Response {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const subscriber: SseSubscriber = { audience: options.audience, writer };
    const first: string[] = ['retry: 3000\n\n'];
    const { lastEventId } = options;
    const replay =
      lastEventId !== undefined && lastEventId > 0 && lastEventId <= options.lastSeq
        ? options.log.since(lastEventId, MAX_REPLAY)
        : undefined;
    if (replay !== undefined && !replay.more) {
      for (const entry of replay.entries) {
        const data = sseDataFor(options.audience, entry);
        if (data !== undefined) first.push(sseMessage(entry.seq, data));
      }
    } else {
      first.push(sseMessage(Math.max(options.lastSeq, 1), options.snapshot()));
    }
    void writer.write(encoder.encode(first.join(''))).catch(() => {
      this.#remove(subscriber);
    });
    this.#subscribers.add(subscriber);
    options.signal?.addEventListener('abort', () => {
      this.#remove(subscriber);
    });
    this.#startHeartbeat();
    return new Response(readable, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    });
  }

  send(entries: readonly LogEntry[]): void {
    if (this.#subscribers.size === 0) return;
    for (const subscriber of this.#subscribers) {
      const chunks: string[] = [];
      for (const entry of entries) {
        const data = sseDataFor(subscriber.audience, entry);
        if (data !== undefined) chunks.push(sseMessage(entry.seq, data));
      }
      if (chunks.length > 0) this.#write(subscriber, chunks.join(''));
    }
  }

  /** Ends every stream (the event closed, or the room is going away): clients reconnect. */
  closeAll(): void {
    for (const subscriber of this.#subscribers) void subscriber.writer.close().catch(() => undefined);
    this.#subscribers.clear();
    this.#stopHeartbeat();
  }

  #write(subscriber: SseSubscriber, text: string): void {
    subscriber.writer.write(encoder.encode(text)).catch(() => {
      this.#remove(subscriber);
    });
  }

  #remove(subscriber: SseSubscriber): void {
    this.#subscribers.delete(subscriber);
    void subscriber.writer.abort().catch(() => undefined);
    if (this.#subscribers.size === 0) this.#stopHeartbeat();
  }

  #startHeartbeat(): void {
    if (this.#heartbeat !== undefined) return;
    this.#heartbeat = setInterval(() => {
      for (const subscriber of this.#subscribers) this.#write(subscriber, ': ping\n\n');
    }, SSE_HEARTBEAT_MS);
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat === undefined) return;
    clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }
}

export interface SocketSubject {
  readonly memberId: MemberId;
  readonly sessionId: string;
  readonly deviceId: DeviceId;
}
