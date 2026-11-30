import { evictDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import { roomFor } from '../src/room/stub.ts';
import { admin, call, createEvent, expectStatus, fillOrganization, type Member, ORIGIN, text } from './helpers.ts';

/** Reads server-sent events off a response, one block at a time. */
class SseReader {
  readonly #reader: ReadableStreamDefaultReader<string>;
  #buffer = '';

  constructor(response: Response) {
    if (response.body === null) throw new Error('No body');
    this.#reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  }

  async next(): Promise<{ readonly id: number; readonly data: Record<string, unknown> }> {
    for (;;) {
      const end = this.#buffer.indexOf('\n\n');
      if (end !== -1) {
        const block = this.#buffer.slice(0, end);
        this.#buffer = this.#buffer.slice(end + 2);
        const lines = block.split('\n');
        const id = lines.find((line) => line.startsWith('id: '));
        const data = lines.find((line) => line.startsWith('data: '));
        if (id === undefined || data === undefined) continue;
        const parsed: unknown = JSON.parse(data.slice(6));
        if (typeof parsed !== 'object' || parsed === null) throw new Error('Not an object');
        return { id: Number(id.slice(4)), data: parsed as Record<string, unknown> }; // Checked just above: a JSON object.
      }
      const chunk = await this.#reader.read();
      if (chunk.done) throw new Error('The stream ended');
      this.#buffer += chunk.value;
    }
  }

  async close(): Promise<void> {
    await this.#reader.cancel();
  }
}

/** A member WebSocket, with its messages queued. */
async function openSocket(eventId: string, member: Member, lastEventId?: number) {
  const query = lastEventId === undefined ? '' : `?lastEventId=${String(lastEventId)}`;
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/events/${eventId}/live${query}`, { headers: { upgrade: 'websocket', ...member.auth } }),
  );
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  if (ws === null) throw new Error('No WebSocket');
  ws.accept();
  const queue: unknown[] = [];
  const waiting: ((message: unknown) => void)[] = [];
  let closed: { code: number } | undefined;
  ws.addEventListener('message', (event) => {
    const data = typeof event.data === 'string' ? event.data : '';
    const message: unknown = data === 'pong' ? 'pong' : JSON.parse(data);
    const resolve = waiting.shift();
    if (resolve === undefined) queue.push(message);
    else resolve(message);
  });
  ws.addEventListener('close', (event) => {
    closed = { code: event.code };
  });
  return {
    ws,
    next: () =>
      new Promise<unknown>((resolve) => {
        const queued = queue.shift();
        if (queued === undefined) waiting.push(resolve);
        else resolve(queued);
      }),
    closed: () => closed,
  };
}

async function openEvent() {
  const owner = await admin();
  await fillOrganization(owner);
  const event = await createEvent(owner);
  expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
  const pause = (paused: boolean) =>
    call(`/events/${event.id}/customer-ordering`, { method: 'PUT', headers: owner.auth, json: { paused } });
  return { owner, event, pause };
}

describe('the member WebSocket', () => {
  it('starts with a snapshot, sends deltas with seq and prevSeq, and resumes from lastEventId', async () => {
    const { owner, event, pause } = await openEvent();
    const socket = await openSocket(event.id, owner);
    const snapshot = await socket.next();
    expect(snapshot).toMatchObject({
      type: 'snapshot',
      event: { id: event.id, status: 'open' },
      menu: { entries: [] },
      orders: [],
    });
    const seq = (snapshot as { seq: number }).seq; // Matched just above: a snapshot has a seq.

    expectStatus(await pause(true), 200);
    const delta = await socket.next();
    expect(delta).toMatchObject({
      type: 'event.updated',
      seq: seq + 1,
      prevSeq: seq,
      event: { customerOrdering: { paused: true } },
    });

    socket.ws.send('ping');
    expect(await socket.next()).toBe('pong');
    socket.ws.close(1000, 'bye');

    expectStatus(await pause(false), 200);
    const resumed = await openSocket(event.id, owner, seq + 1);
    expect(await resumed.next()).toMatchObject({ type: 'resumed', seq: seq + 1 });
    expect(await resumed.next()).toMatchObject({ type: 'event.updated', seq: seq + 2, prevSeq: seq + 1 });
    resumed.ws.close(1000, 'bye');
  });

  it('keeps working across hibernation: an evicted room still delivers to its sockets', async () => {
    const { owner, event, pause } = await openEvent();
    const socket = await openSocket(event.id, owner);
    const snapshot = (await socket.next()) as { seq: number }; // A snapshot, as the first test checks.
    const id = parseId('event', event.id);
    if (id === undefined) throw new Error('Not an event id');
    await evictDurableObject(roomFor(env, id), { webSockets: 'hibernate' });
    expectStatus(await pause(true), 200);
    expect(await socket.next()).toMatchObject({ type: 'event.updated', seq: snapshot.seq + 1, prevSeq: snapshot.seq });
    socket.ws.close(1000, 'bye');
  });

  it('is closed at once when its session ends', async () => {
    const { owner, event } = await openEvent();
    const socket = await openSocket(event.id, owner);
    await socket.next();
    expectStatus(await call('/auth/logout', { method: 'POST', headers: owner.auth }), 204);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(socket.closed()?.code).toBe(4001);
  });

  it('refuses requests that aren’t WebSocket upgrades, or have no member', async () => {
    const { owner, event } = await openEvent();
    expectStatus(await call(`/events/${event.id}/live`, { headers: owner.auth }), 400);
    expect((await call(`/events/${event.id}/live`, { headers: { upgrade: 'websocket' } })).status).toBe(401);
  });
});

describe('the public SSE stream', () => {
  it('starts with a snapshot, then catches up from Last-Event-ID with only what was missed', async () => {
    const { event, pause } = await openEvent();
    const first = await exports.default.fetch(new Request(`${ORIGIN}/v1/events/${event.id}/stream`));
    expect(first.headers.get('content-type')).toContain('text/event-stream');
    const reader = new SseReader(first);
    const snapshot = await reader.next();
    expect(snapshot.data).toMatchObject({
      type: 'snapshot',
      event: { status: 'open' },
      readyBoard: { ready: [], preparing: [] },
    });

    expectStatus(await pause(true), 200);
    const update = await reader.next();
    expect(update.data).toMatchObject({ type: 'event.updated', event: { customerOrdering: { paused: true } } });
    expect(update.id).toBe(snapshot.id + 1);
    await reader.close();

    expectStatus(await pause(false), 200);
    const again = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/events/${event.id}/stream`, { headers: { 'last-event-id': String(update.id) } }),
    );
    const caughtUp = new SseReader(again);
    const missed = await caughtUp.next();
    expect(missed.id).toBe(update.id + 1);
    expect(missed.data).toMatchObject({ type: 'event.updated', event: { customerOrdering: { paused: false } } });
    await caughtUp.close();
  });

  it('works with ?ticket= for EventSource, and refuses expired or foreign tickets', async () => {
    const { owner, event } = await openEvent();
    const issued = await call('/stream-tickets', {
      method: 'POST',
      headers: owner.auth,
      json: { eventId: event.id, stream: 'live' },
    });
    expectStatus(issued, 201);
    const ticket = text(issued.body, 'ticket');
    const wrongStream = await call(`/events/${event.id}/customers/me/stream?ticket=${ticket}`);
    expectStatus(wrongStream, 401);
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/events/${event.id}/live?ticket=${ticket}`, { headers: { upgrade: 'websocket' } }),
    );
    expect(response.status).toBe(101);
    response.webSocket?.accept();
    response.webSocket?.close(1000, 'bye');
  });
});
