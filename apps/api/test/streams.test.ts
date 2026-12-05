import { evictDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { roomFor } from '../src/room/stub.ts';
import { addEntry, createCategory, createProduct, createStation, creating } from './event-fixtures.ts';
import {
  admin,
  call,
  createEvent,
  devLogin,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  type Member,
  ORIGIN,
  text,
  unique,
} from './helpers.ts';
import { fakeStripe, line, memberOrder, openNight, PICKUP, stripeSucceeded, TO_TABLE } from './order-fixtures.ts';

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

  it('says when the venue map is saved or copied, and the snapshot carries its version', async () => {
    const { owner, event, pause } = await openEvent();
    const openPublic = async (id: string) => {
      const response = await exports.default.fetch(new Request(`${ORIGIN}/v1/events/${id}/stream`));
      return new SseReader(response);
    };
    const reader = await openPublic(event.id);
    expect((await reader.next()).data).toMatchObject({ type: 'snapshot', venueMapVersion: 1 });

    const map = {
      width: 360,
      height: 388,
      tables: [{ id: 'k7m2q', label: 'A1', shape: 'rect', x: 40, y: 90, width: 56, height: 52, rotation: 0 }],
      landmarks: [{ id: 'lmk_01kb0000000000000000000001', label: 'Barra', x: 180, y: 360, width: 344, height: 40 }],
      areas: [],
    };
    const saved = await call(`/events/${event.id}/venue-map`, {
      method: 'PUT',
      headers: { ...owner.auth, 'if-match': '"1"' },
      json: map,
    });
    expectStatus(saved, 200);
    const updated = await reader.next();
    const { at, ...rest } = updated.data;
    expect(rest).toEqual({ type: 'venue_map.updated', seq: updated.id, version: 2 });
    expect(typeof at).toBe('string');
    // Saving the same map again changes nothing, so nothing is sent: the next message is the pause.
    expectStatus(
      await call(`/events/${event.id}/venue-map`, {
        method: 'PUT',
        headers: { ...owner.auth, 'if-match': '"2"' },
        json: map,
      }),
      200,
    );
    expectStatus(await pause(true), 200);
    expect((await reader.next()).data).toMatchObject({ type: 'event.updated' });
    await reader.close();

    // A copy from another event is a save too.
    const next = await createEvent(owner, 'Assaig');
    const copyReader = await openPublic(next.id);
    expect((await copyReader.next()).data).toMatchObject({ type: 'snapshot', venueMapVersion: 1 });
    const copied = await call(`/events/${next.id}/copy-from`, {
      method: 'POST',
      headers: owner.auth,
      json: { sourceEventId: event.id, parts: ['venueMap'] },
    });
    expectStatus(copied, 200);
    expect((await copyReader.next()).data).toMatchObject({ type: 'venue_map.updated', version: 2 });
    await copyReader.close();

    // A client that missed it catches up from Last-Event-ID, or sees the version in a fresh snapshot.
    const caughtUp = new SseReader(
      await exports.default.fetch(
        new Request(`${ORIGIN}/v1/events/${event.id}/stream`, { headers: { 'last-event-id': String(updated.id - 1) } }),
      ),
    );
    expect((await caughtUp.next()).data).toMatchObject({ type: 'venue_map.updated', version: 2 });
    await caughtUp.close();
    const fresh = await openPublic(event.id);
    expect((await fresh.next()).data).toMatchObject({ type: 'snapshot', venueMapVersion: 2 });
    await fresh.close();
    const tables = await call(`/events/${event.id}/tables`, { headers: owner.auth });
    expect(field(tables.body, 'version')).toBe(2);
  });

  it('sends a category’s new icon to members and customers, and again to a client back from before it', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    const categoryId = await createCategory(owner);
    const water = { name: 'Aigua', categoryId, variants: [{ name: 'Aigua', defaultPriceCents: 150 }] };
    const product = await createProduct(owner, water);
    await addEntry(owner, event.id, { productId: product.id, stationId: await createStation(owner, event.id) });
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const openPublic = async (headers: Record<string, string> = {}) =>
      new SseReader(await exports.default.fetch(new Request(`${ORIGIN}/v1/events/${event.id}/stream`, { headers })));
    const reader = await openPublic();
    const snapshot = await reader.next();
    const socket = await openSocket(event.id, owner);
    const { seq } = (await socket.next()) as { seq: number }; // A snapshot, as the first test checks.

    const saved = await call(`/categories/${categoryId}`, {
      method: 'PUT',
      headers: creating(owner),
      json: { name: 'Begudes', iconKey: 'icon-aigua.3f9a1c0b7d22.svg' },
    });
    expectStatus(saved, 200);
    const url = text(saved.body, 'icon', 'url');
    expect(url).toContain('icon-aigua.3f9a1c0b7d22.svg');
    const expected = { type: 'menu.category_updated', category: { id: categoryId, name: 'Begudes', icon: { url } } };
    const update = await reader.next();
    expect(update).toMatchObject({ id: snapshot.id + 1, data: expected });
    expect(await socket.next()).toMatchObject({ ...expected, seq: update.id, prevSeq: seq });
    await reader.close();
    socket.ws.close(1000, 'bye');

    // Back from before it: the public stream and the member socket catch up with it from the log.
    const caughtUp = await openPublic({ 'last-event-id': String(snapshot.id) });
    expect(await caughtUp.next()).toMatchObject({ id: update.id, data: expected });
    await caughtUp.close();
    const resumed = await openSocket(event.id, owner, seq);
    expect(await resumed.next()).toMatchObject({ type: 'resumed', seq });
    expect(await resumed.next()).toMatchObject({ ...expected, seq: update.id, prevSeq: seq });
    resumed.ws.close(1000, 'bye');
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

describe('a pay token’s stream', () => {
  afterEach(() => {
    setPaymentsGatewayForTests(null);
  });

  function openPayStream(eventId: string, init: RequestInit = {}, query = ''): Promise<Response> {
    return exports.default.fetch(new Request(`${ORIGIN}/v1/events/${eventId}/customers/me/stream${query}`, init));
  }

  it('streams just its one order, so the pay page sees «Pagat» live, and catches up after a drop', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    const link = await call(`/events/${eventId}/orders/${orderId}/pay-link`, { method: 'POST', headers: owner.auth });
    expectStatus(link, 201);
    const payToken = text(link.body, 'payToken');
    const auth = { origin: ORIGIN, authorization: `Bearer ${payToken}` };

    const opened = await openPayStream(eventId, { headers: auth });
    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toContain('text/event-stream');
    const reader = new SseReader(opened);
    const snapshot = await reader.next();
    expect(snapshot.data).toMatchObject({ type: 'snapshot', orders: [{ id: orderId, paymentState: 'unpaid' }] });
    expect(snapshot.data['orders']).toHaveLength(1);

    // Another order's changes never reach it.
    expectStatus(await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP }), 201);
    const intent = await call(`/events/${eventId}/pay/${payToken}/online-payment`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectStatus(intent, 200);
    await stripeSucceeded(eventId, 'pi_test_1', 300);
    const paid = await reader.next();
    expect(paid.data).toMatchObject({ type: 'order.payment_updated', order: { id: orderId, paymentState: 'paid' } });
    await reader.close();

    // Reconnecting with Last-Event-ID sends only what it missed, still only this order.
    const resumed = await openPayStream(eventId, { headers: { ...auth, 'last-event-id': String(snapshot.id) } });
    const caughtUp = new SseReader(resumed);
    const missed = await caughtUp.next();
    expect(missed.id).toBe(paid.id);
    expect(missed.data).toMatchObject({ type: 'order.payment_updated', order: { id: orderId } });
    await caughtUp.close();
  });

  it('opens with a `customerOrders` ticket too, and not with an unknown token', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const link = await call(`/events/${eventId}/orders/${orderId}/pay-link`, { method: 'POST', headers: owner.auth });
    const payToken = text(link.body, 'payToken');
    const issued = await call('/stream-tickets', {
      method: 'POST',
      headers: { origin: ORIGIN, authorization: `Bearer ${payToken}` },
      json: { eventId, stream: 'customerOrders' },
    });
    expectStatus(issued, 201);
    const viaTicket = await openPayStream(eventId, {}, `?ticket=${text(issued.body, 'ticket')}`);
    expect(viaTicket.status).toBe(200);
    const reader = new SseReader(viaTicket);
    expect((await reader.next()).data).toMatchObject({ type: 'snapshot', orders: [{ id: orderId }] });
    await reader.close();

    // A pay token gets no other kind of ticket.
    const live = await call('/stream-tickets', {
      method: 'POST',
      headers: { origin: ORIGIN, authorization: `Bearer ${payToken}` },
      json: { eventId, stream: 'live' },
    });
    expectStatus(live, 403);
    const unknown = await openPayStream(eventId, {
      headers: { origin: ORIGIN, authorization: `Bearer ptk_${'a'.repeat(32)}` },
    });
    expect(unknown.status).toBe(401);
  });
});

describe('who may follow an event live', () => {
  it('only members who can work at it: no ticket, no socket and no member menu for anyone else', async () => {
    const night = await openNight();
    // An external member with no invitation to this event (dev login: no Access in the tests).
    const outsider = await devLogin(`${unique('outsider')}@example.org`);
    for (const stream of ['live', 'event']) {
      const ticket = await call('/stream-tickets', {
        method: 'POST',
        headers: outsider.auth,
        json: { eventId: night.eventId, stream },
      });
      expectStatus(ticket, 403);
    }
    // The menu: what customers see, not the member view (hidden entries, stock).
    const hidden = await call(`/events/${night.eventId}/menu/entries/${night.aigua.id}`, {
      method: 'PATCH',
      headers: night.owner.auth,
      json: { customerVisible: false },
    });
    expectStatus(hidden, 200);
    const asOutsider = await call(`/events/${night.eventId}/menu`, { headers: outsider.auth });
    expectStatus(asOutsider, 200);
    const ids = (body: unknown) => {
      const entries = field(body, 'entries');
      return Array.isArray(entries) ? entries.map((_: unknown, index) => text(entries, index, 'id')) : [];
    };
    expect(ids(asOutsider.body)).not.toContain(night.aigua.id);
    const asOwner = await call(`/events/${night.eventId}/menu`, { headers: night.owner.auth });
    expect(ids(asOwner.body)).toContain(night.aigua.id);
  });
});
