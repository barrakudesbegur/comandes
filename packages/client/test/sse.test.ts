import type { InferContractRouterOutputs } from '@orpc/contract';
import { http, HttpResponse } from 'msw';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { z } from 'zod';

import {
  ComandesError,
  type ComandesClientOptions,
  ComandesResponseError,
  type ConnectionStatus,
  contract,
  type Contract,
  createComandesClient,
  type PublicStreamEvent,
  SseParser,
  type SseMessage,
  StreamResyncError,
  type StreamSchemas,
  subscribeEvents,
  type UnknownMember,
  type ValidationIssue,
} from '../src/index.ts';
import {
  AT,
  BASE,
  CUSTOMER_TOKEN,
  EVENT_ID,
  FAST_RECONNECT,
  inProcessFetch,
  problem,
  STREAM_TICKET,
  useServer,
} from './fixtures.ts';

const server = useServer();
const encoder = new TextEncoder();

/** A fake SSE endpoint: each connection is a stream the test writes to. */
class FakeSseServer {
  readonly connections: {
    readonly request: Request;
    readonly write: (text: string) => void;
    readonly end: () => void;
    cancelled: boolean;
    ended: boolean;
  }[] = [];

  handler(path: string) {
    return http.get(path, ({ request }) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const connection = {
        request,
        write: (text: string) => controller?.enqueue(encoder.encode(text)),
        end: () => {
          connection.ended = true;
          controller?.close();
        },
        cancelled: false,
        ended: false,
      };
      const body = new ReadableStream<Uint8Array>({
        start: (c) => {
          controller = c;
        },
        cancel: () => {
          connection.cancelled = true;
        },
      });
      this.connections.push(connection);
      return new HttpResponse(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    });
  }

  /** Closes the subscription and waits until every connection saw it, so none is cut while the server shuts down. */
  async close(subscription: { readonly close: () => void }): Promise<void> {
    subscription.close();
    await vi.waitFor(() => {
      if (!this.connections.every((connection) => connection.cancelled || connection.ended)) {
        throw new Error('Still connected');
      }
    });
  }

  get last() {
    const connection = this.connections.at(-1);
    if (connection === undefined) throw new Error('No connection yet');
    return connection;
  }

  /** One oRPC message event, with the seq as its id. */
  send(data: { readonly seq: number }, connection = this.last): void {
    connection.write(`event: message\nid: ${String(data.seq)}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

const readyBoard = (seq: number, number: number) => ({
  type: 'ready_board.updated',
  seq,
  at: AT,
  readyBoard: { ready: [number], preparing: [] },
  change: { kind: 'ready', number },
});

const snapshot = (seq: number) => ({
  type: 'snapshot',
  seq,
  at: AT,
  event: { status: 'open', customerOrdering: { paused: false } },
  readyBoard: { ready: [], preparing: [] },
  venueMapVersion: 1,
});

/** A customer's client. Through the global fetch (msw's interceptor) or, for tests that drop connections, in-process. */
function client(through: 'global' | 'inProcess' = 'inProcess', options: Partial<ComandesClientOptions> = {}) {
  return createComandesClient({
    baseUrl: BASE,
    auth: { kind: 'customer', token: CUSTOMER_TOKEN },
    ...(through === 'inProcess' ? { fetch: inProcessFetch(server) } : {}),
    ...options,
  });
}

/** The seq of an event, or `undefined` for one the client couldn't apply. */
const seqOf = (event: { readonly type: string; readonly seq?: number }): number | undefined =>
  event.type === 'unknown' ? undefined : event.seq;

describe('SseParser', () => {
  function parse(chunks: readonly string[]) {
    const messages: SseMessage[] = [];
    const comments: string[] = [];
    const retries: number[] = [];
    const parser = new SseParser({
      onMessage: (message) => messages.push(message),
      onComment: (comment) => comments.push(comment),
      onRetry: (ms) => retries.push(ms),
    });
    for (const chunk of chunks) parser.feed(chunk);
    return { messages, comments, retries, parser };
  }

  it('follows the HTML standard: line endings, BOM, multi-line data, id carry-over, retry and comments', () => {
    const { messages, comments, retries } = parse([
      '\uFEFFid: 1\r',
      '\ndata: first\r\ndata:  second line\r\rretry: 1500\n',
      ': ping\n',
      'event: done\ndata\n\n',
      'id: 2\nid: bad\0\n\n',
      'data: x',
    ]);
    expect(messages).toEqual([
      { event: 'message', data: 'first\n second line', id: '1' },
      { event: 'done', data: '', id: '1' },
    ]);
    expect(comments).toEqual(['ping']);
    expect(retries).toEqual([1500]);
  });

  it('keeps the last id even when a block has no data, and reports such id-only frames', () => {
    const ids: string[] = [];
    const parser = new SseParser({ onMessage: () => undefined, onId: (id) => ids.push(id) });
    parser.feed('id: 7\n\n: ping\n\ndata: x\n\nid:\n\n');
    expect(parser.lastEventId).toBe('');
    // The comment's block and the data block carry no id of their own; the empty id resets it.
    expect(ids).toEqual(['7', '']);
    const { parser: other, messages } = parse(['id: 7\n\n']);
    expect(messages).toEqual([]);
    expect(other.lastEventId).toBe('7');
  });
});

describe('subscribeEvents', () => {
  it('delivers typed events to callbacks and iterators, and drops replays by seq', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const onEvent = vi.fn();
    const subscription = subscribeEvents(client('global'), { stream: 'event', eventId: EVENT_ID, onEvent });
    const iterator = subscription[Symbol.asyncIterator]();
    expectTypeOf(subscription).toEqualTypeOf<ReturnType<typeof subscribeEvents<'event'>>>();

    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    expect(sse.last.request.headers.get('accept')).toBe('text/event-stream');
    expect(sse.last.request.headers.get('authorization')).toBe(`Bearer ${CUSTOMER_TOKEN}`);
    expect(sse.last.request.headers.has('last-event-id')).toBe(false);

    sse.send(snapshot(4));
    sse.send(readyBoard(5, 12));
    sse.send(readyBoard(5, 12));
    sse.send(readyBoard(6, 13));

    const first = await iterator.next();
    expect(first.value).toMatchObject({ type: 'snapshot', seq: 4 });
    const second = await iterator.next();
    if (second.done !== true) expectTypeOf(second.value).toEqualTypeOf<PublicStreamEvent>();
    expect(second.value).toMatchObject({ type: 'ready_board.updated', seq: 5 });
    expect((await iterator.next()).value).toMatchObject({ seq: 6 });
    expect(onEvent).toHaveBeenCalledTimes(3);
    expect(subscription.lastEventId).toBe('6');

    subscription.close();
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    await vi.waitFor(() => {
      expect(sse.last.cancelled).toBe(true);
    });
  });

  it('delivers a saved venue map as a known event, so it moves on without starting over', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const issues: ValidationIssue[] = [];
    const events: PublicStreamEvent[] = [];
    const subscription = subscribeEvents(client('inProcess', { onValidationIssue: (issue) => issues.push(issue) }), {
      stream: 'event',
      eventId: EVENT_ID,
      reconnect: FAST_RECONNECT,
      onEvent: (event) => events.push(event),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    const saved = { type: 'venue_map.updated', seq: 5, at: AT, version: 2 };
    sse.send(snapshot(4));
    sse.send(saved);
    await vi.waitFor(() => {
      expect(subscription.lastEventId).toBe('5');
    });
    expect(events).toEqual([snapshot(4), saved]);
    expect(issues).toEqual([]);
    expect(sse.connections).toHaveLength(1);
    await sse.close(subscription);
  });

  it('resumes after a drop with Last-Event-ID, and skips what it already had', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const seqs: (number | undefined)[] = [];
    const subscription = subscribeEvents(client(), {
      stream: 'event',
      eventId: EVENT_ID,
      lastEventId: 40,
      reconnect: FAST_RECONNECT,
      onEvent: (event) => seqs.push(seqOf(event)),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    expect(sse.last.request.headers.get('last-event-id')).toBe('40');
    sse.send(readyBoard(41, 7));
    await vi.waitFor(() => {
      expect(subscription.lastEventId).toBe('41');
    });
    sse.last.end();

    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(2);
    });
    expect(sse.last.request.headers.get('last-event-id')).toBe('41');
    sse.send(readyBoard(41, 7));
    sse.send(readyBoard(42, 8));
    await vi.waitFor(() => {
      expect(seqs).toEqual([41, 42]);
    });
    await sse.close(subscription);
  });

  it('moves lastEventId on with id-only frames', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const subscription = subscribeEvents(client(), { stream: 'event', eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    sse.send(snapshot(5));
    sse.last.write('id: 9\n\n');
    await vi.waitFor(() => {
      expect(subscription.lastEventId).toBe('9');
    });
    sse.last.end();
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(2);
    });
    expect(sse.last.request.headers.get('last-event-id')).toBe('9');
    await sse.close(subscription);
  });

  it('delivers an event it can’t apply as unknown, and starts over from a snapshot instead of resuming past it', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const issues: ValidationIssue[] = [];
    const events: PublicStreamEvent[] = [];
    const statuses: ConnectionStatus[] = [];
    const subscription = subscribeEvents(client('inProcess', { onValidationIssue: (issue) => issues.push(issue) }), {
      stream: 'event',
      eventId: EVENT_ID,
      lastEventId: 40,
      reconnect: FAST_RECONNECT,
      onEvent: (event) => events.push(event),
      onStatus: (status) => statuses.push(status),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    const later = { type: 'announcement.posted', seq: 41, at: AT, text: 'Bingo a les 23 h' };
    sse.send(later);

    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(2);
    });
    expect(events).toEqual([{ type: 'unknown', raw: later }]);
    expectTypeOf<Extract<PublicStreamEvent, { type: 'unknown' }>>().toEqualTypeOf<UnknownMember<'type'>>();
    // Not applied, so not resumed past: the next connection asks for everything again.
    expect(sse.last.request.headers.has('last-event-id')).toBe(false);
    expect(issues).toEqual([expect.objectContaining({ source: 'streams.event', received: later })]);
    expect(statuses.find((status) => status.state === 'reconnecting')?.error).toBeInstanceOf(StreamResyncError);

    sse.send(snapshot(50));
    await vi.waitFor(() => {
      expect(subscription.lastEventId).toBe('50');
    });
    expect(events.at(-1)).toMatchObject({ type: 'snapshot', seq: 50 });
    await sse.close(subscription);
  });

  it('delivers a known event with a newer enum value as it came, and reports it', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const onValidationIssue = vi.fn();
    const events: PublicStreamEvent[] = [];
    const subscription = subscribeEvents(client('inProcess', { onValidationIssue }), {
      stream: 'event',
      eventId: EVENT_ID,
      reconnect: FAST_RECONNECT,
      onEvent: (event) => events.push(event),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    sse.send(snapshot(1));
    const recalled = { ...readyBoard(2, 12), change: { kind: 'recalled', number: 12 } };
    sse.send(recalled);
    await vi.waitFor(() => {
      expect(events).toHaveLength(2);
    });
    const event = events[1];
    expect(event?.type === 'ready_board.updated' ? event.change.kind : undefined).toBe('recalled');
    expect(subscription.lastEventId).toBe('2');
    expect(onValidationIssue).toHaveBeenCalledTimes(1);
    expect(sse.connections).toHaveLength(1);
    await sse.close(subscription);
  });

  it('in strict mode, reports any event that doesn’t match to onError, and starts over', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const onError = vi.fn();
    const events: PublicStreamEvent[] = [];
    const subscription = subscribeEvents(client('inProcess', { validation: 'strict' }), {
      stream: 'event',
      eventId: EVENT_ID,
      reconnect: FAST_RECONNECT,
      onError,
      onEvent: (event) => events.push(event),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    sse.send(snapshot(1));
    const newer = { ...readyBoard(2, 12), change: { kind: 'recalled', number: 12 } };
    sse.send(newer);
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(2);
    });
    expect(events.map((event) => event.type)).toEqual(['snapshot', 'unknown']);
    expect(events[1]).toEqual({ type: 'unknown', raw: newer });
    expect(onError).toHaveBeenCalledWith(expect.any(ComandesResponseError));
    expect(sse.last.request.headers.has('last-event-id')).toBe(false);
    await sse.close(subscription);
  });

  it('stops for good on 204 No Content, with that reason, and the iterators finish', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/events/:eventId/stream`, () => {
        attempts += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const subscription = subscribeEvents(client(), { stream: 'event', eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    expect(await subscription[Symbol.asyncIterator]().next()).toEqual({ value: undefined, done: true });
    expect(subscription.status).toEqual({ state: 'closed', attempt: 0, reason: 'noContent' });
    expect(attempts).toBe(1);
  });

  it('stops for good on featureDisabled', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/events/:eventId/stream`, () => {
        attempts += 1;
        return problem('featureDisabled', { feature: 'webPush' }, { headers: { 'retry-after': '0' } });
      }),
    );
    const subscription = subscribeEvents(client(), { stream: 'event', eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await expect(subscription[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'featureDisabled' });
    expect(subscription.status).toMatchObject({ state: 'closed', reason: 'refused' });
    expect(attempts).toBe(1);
  });

  it('starts the backoff over only after a connection stays up, not as soon as it opens', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const attempts: number[] = [];
    const subscription = subscribeEvents(client(), {
      stream: 'event',
      eventId: EVENT_ID,
      reconnect: { ...FAST_RECONNECT, stableAfterMs: 80 },
      onStatus: (status) => {
        if (status.state === 'reconnecting') attempts.push(status.attempt);
      },
    });
    // Three connections dropped as soon as they open: the backoff keeps growing.
    for (let index = 1; index <= 3; index += 1) {
      await vi.waitFor(() => {
        expect(sse.connections).toHaveLength(index);
      });
      sse.last.end();
    }
    await vi.waitFor(() => {
      expect(attempts).toEqual([1, 2, 3]);
    });
    // One that stays up past stableAfterMs: the next drop starts over.
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(4);
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    sse.last.end();
    await vi.waitFor(() => {
      expect(attempts).toEqual([1, 2, 3, 1]);
    });
    await sse.close(subscription);
  });

  it('takes each stream’s event schema from the contract', () => {
    type Outputs = InferContractRouterOutputs<Contract['streams']>;
    type Yield<T> = T extends AsyncIteratorObject<infer E, unknown, void> ? E : never;
    expectTypeOf<keyof StreamSchemas>().toEqualTypeOf<keyof Contract['streams']>();
    expect(Object.keys(contract.streams).toSorted()).toEqual(['customerOrders', 'event']);
    expectTypeOf<z.output<StreamSchemas['event']>>().toEqualTypeOf<Yield<Outputs['event']>>();
    expectTypeOf<z.output<StreamSchemas['customerOrders']>>().toEqualTypeOf<Yield<Outputs['customerOrders']>>();
  });

  it('reconnects when the server goes quiet for longer than the heartbeat timeout', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const states: ConnectionStatus['state'][] = [];
    const subscription = subscribeEvents(client(), {
      stream: 'event',
      eventId: EVENT_ID,
      heartbeatTimeoutMs: 60,
      reconnect: FAST_RECONNECT,
      onStatus: (status) => states.push(status.state),
    });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    sse.send(readyBoard(3, 1));
    // Pings keep it alive past the timeout…
    for (let index = 0; index < 4; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      sse.connections[0]?.write(': ping\n\n');
    }
    expect(sse.connections).toHaveLength(1);
    // …silence doesn't.
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(2);
    });
    expect(sse.connections[0]?.cancelled).toBe(true);
    expect(sse.last.request.headers.get('last-event-id')).toBe('3');
    expect(states.slice(0, 3)).toEqual(['connecting', 'open', 'reconnecting']);
    await sse.close(subscription);
  });

  it('stops for good on a 401 the session can’t fix, and the iterator throws it', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/events/:eventId/customers/me/stream`, () => {
        attempts += 1;
        return problem('unauthorized');
      }),
    );
    const subscription = subscribeEvents(client(), {
      stream: 'customerOrders',
      eventId: EVENT_ID,
      reconnect: FAST_RECONNECT,
    });
    const error: unknown = await subscription[Symbol.asyncIterator]()
      .next()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ComandesError);
    expect(attempts).toBe(1);
    expect(subscription.status.state).toBe('closed');
  });

  it('retries a 503 after its Retry-After', async () => {
    const sse = new FakeSseServer();
    let attempts = 0;
    const stream = sse.handler(`${BASE}/events/:eventId/stream`);
    server.use(
      http.get(`${BASE}/events/:eventId/stream`, () => {
        attempts += 1;
        return attempts === 1
          ? problem('paymentProviderUnavailable', {}, { headers: { 'retry-after': '0' } })
          : undefined;
      }),
      stream,
    );
    const subscription = subscribeEvents(client(), { stream: 'event', eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    expect(attempts).toBe(2);
    subscription.close();
  });

  it('stops when the last iterator breaks and there is no callback', async () => {
    const sse = new FakeSseServer();
    server.use(sse.handler(`${BASE}/events/:eventId/stream`));
    const subscription = subscribeEvents(client(), { stream: 'event', eventId: EVENT_ID });
    await vi.waitFor(() => {
      expect(sse.connections).toHaveLength(1);
    });
    sse.send(snapshot(1));
    for await (const event of subscription) {
      expect(event.type).toBe('snapshot');
      break;
    }
    await vi.waitFor(() => {
      expect(subscription.status.state).toBe('closed');
    });
  });
});

describe('subscribeEvents over EventSource', () => {
  /** Just enough of EventSource for the client, driven by the test. */
  class FakeEventSource extends EventTarget {
    static readonly instances: FakeEventSource[] = [];
    readonly url: string;
    readyState = 0;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor(url: string) {
      super();
      this.url = url;
      FakeEventSource.instances.push(this);
    }
    open(): void {
      this.readyState = 1;
      this.onopen?.(new Event('open'));
    }
    message(data: { readonly seq: number; readonly [key: string]: unknown }): void {
      this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data), lastEventId: String(data.seq) }));
    }
    fail(): void {
      this.readyState = 2;
      this.dispatchEvent(new Event('error'));
    }
    close(): void {
      this.readyState = 2;
    }
  }

  it('opens with a stream ticket, and reopens with a fresh one and lastEventId when EventSource gives up', async () => {
    const tickets: unknown[] = [];
    server.use(
      http.post(`${BASE}/stream-tickets`, async ({ request }) => {
        tickets.push(await request.json());
        return HttpResponse.json({ ticket: STREAM_TICKET, expiresAt: AT }, { status: 201 });
      }),
    );
    const seqs: (number | undefined)[] = [];
    const subscription = subscribeEvents(client(), {
      stream: 'customerOrders',
      eventId: EVENT_ID,
      transport: 'eventSource',
      EventSource: FakeEventSource,
      reconnect: FAST_RECONNECT,
      onEvent: (event) => seqs.push(seqOf(event)),
    });
    await vi.waitFor(() => {
      expect(FakeEventSource.instances).toHaveLength(1);
    });
    const first = FakeEventSource.instances[0];
    if (first === undefined) throw new Error('No EventSource');
    expect(new URL(first.url).searchParams.get('ticket')).toBe(STREAM_TICKET);
    expect(new URL(first.url).searchParams.has('lastEventId')).toBe(false);
    first.open();
    first.message({ type: 'snapshot', seq: 9, at: AT, orders: [] });
    await vi.waitFor(() => {
      expect(seqs).toEqual([9]);
    });
    first.fail();

    await vi.waitFor(() => {
      expect(FakeEventSource.instances).toHaveLength(2);
    });
    const second = new URL(FakeEventSource.instances[1]?.url ?? '');
    expect(second.searchParams.get('lastEventId')).toBe('9');
    expect(tickets).toEqual([
      { eventId: EVENT_ID, stream: 'customerOrders' },
      { eventId: EVENT_ID, stream: 'customerOrders' },
    ]);
    subscription.close();
  });
});
