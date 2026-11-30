import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import type { EventRoom } from '../src/room/event-room.ts';
import { callRoom, roomFor } from '../src/room/stub.ts';
import { admin, call, createEvent, expectStatus, field, fillOrganization, idempotencyKey, unique } from './helpers.ts';

function eventId(raw: string) {
  const id = parseId('event', raw);
  if (id === undefined) throw new Error(`Not an event id: ${raw}`);
  return id;
}

describe('Idempotency-Key', () => {
  it('replays the first answer of a create the Worker runs itself, and refuses the key with another body', async () => {
    const owner = await admin();
    const key = idempotencyKey();
    const slug = unique('idem');
    const send = (name: string) =>
      call('/events', {
        method: 'POST',
        headers: { ...owner.auth, 'idempotency-key': `"${key}"` },
        json: { slug, name },
      });
    const first = await send('Una');
    expectStatus(first, 201);
    const again = await send('Una');
    expectStatus(again, 201);
    expect(field(again.body, 'id')).toBe(field(first.body, 'id'));
    const other = await send('Una altra');
    expectStatus(other, 422);
    expect(field(other.body, 'code')).toBe('idempotencyKeyReused');
    const count = await env.DB.prepare('SELECT count(*) AS n FROM events WHERE slug = ?').bind(slug).first('n');
    expect(count).toBe(1);
  });

  it('is required on creates', async () => {
    const owner = await admin();
    const result = await call('/events', {
      method: 'POST',
      headers: owner.auth,
      json: { slug: unique('nokey'), name: 'Sense clau' },
    });
    expectStatus(result, 400);
    expect(field(result.body, 'code')).toBe('idempotencyKeyMissing');
  });

  it('replays a room command from the room’s own record, writing nothing the second time', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const key = idempotencyKey();
    const options = { caller: { kind: 'system' } as const, idempotencyKey: key };
    const first = await callRoom(env, eventId(event.id), 'event.setCustomerOrdering', { paused: true }, options);
    expect(first.replayed).toBe(false);
    // The meta row, the log row and the idempotency record.
    expect(first.rowsWritten).toBe(3);
    const second = await callRoom(env, eventId(event.id), 'event.setCustomerOrdering', { paused: true }, options);
    expect(second.replayed).toBe(true);
    expect(second.rowsWritten).toBe(0);
    expect(second.value).toEqual(first.value);
    await expect(
      callRoom(env, eventId(event.id), 'event.setCustomerOrdering', { paused: false }, options),
    ).rejects.toMatchObject({
      code: 'idempotencyKeyReused',
    });
  });

  it('honours the key on room commands through the API (replaying a pause that was already applied)', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const headers = { ...owner.auth, 'idempotency-key': idempotencyKey() };
    const first = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers,
      json: { paused: true },
    });
    const replay = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers,
      json: { paused: true },
    });
    expectStatus(replay, 200);
    expect(field(replay.body, 'seq')).toBe(field(first.body, 'seq'));
  });

  it('is scoped to the operation and the caller: the same key elsewhere is a different request', async () => {
    const owner = await admin();
    const other = await admin();
    const key = idempotencyKey();
    const create = (member: typeof owner, slug: string) =>
      call('/events', {
        method: 'POST',
        headers: { ...member.auth, 'idempotency-key': key },
        json: { slug, name: 'Clau' },
      });
    const first = await create(owner, unique('scope'));
    expectStatus(first, 201);
    // Another member's device with the same key: its own request.
    const second = await create(other, unique('scope'));
    expectStatus(second, 201);
    expect(field(second.body, 'id')).not.toBe(field(first.body, 'id'));
    // Another operation with the same key, from the same caller: its own request too.
    const category = await call('/categories', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': key },
      json: { name: unique('Categoria') },
    });
    expectStatus(category, 201);
  });
});

describe('secrets in stored answers', () => {
  it('replays a new customer’s token, but keeps it sealed in the room', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const key = idempotencyKey();
    const create = () =>
      call(`/events/${event.id}/customers`, {
        method: 'POST',
        headers: { origin: 'http://localhost:8787', 'cf-connecting-ip': '198.51.100.20', 'idempotency-key': key },
      });
    const first = await create();
    expectStatus(first, 201);
    const again = await create();
    expectStatus(again, 201);
    expect(again.body).toEqual(first.body);
    const token = String(field(first.body, 'token'));
    const eventId = parseId('event', event.id);
    if (eventId === undefined) throw new Error('Not an event id');
    const stored = await runInDurableObject(roomFor(env, eventId), (_room: EventRoom, state) =>
      state.storage.sql.exec('SELECT response FROM idempotency').toArray(),
    );
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(JSON.stringify(stored)).toContain('sealed:v1.');
  });
});
