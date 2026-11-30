import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { callRoom } from '../src/room/stub.ts';
import {
  addEntry,
  createCategory,
  createProduct,
  createStation,
  eventIdOf,
  lastLogEntries,
  managerCaller,
  person,
  sharedDevice,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, idempotencyKey, text } from './helpers.ts';

describe('stations', () => {
  it('adds stations with a cash box each, in order, and replays a retried add', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const key = idempotencyKey();
    const headers = { ...owner.auth, 'idempotency-key': key };
    const first = await call(`/events/${event.id}/stations`, { method: 'POST', headers, json: { name: 'Barra' } });
    expectStatus(first, 201);
    expect(first.body).toMatchObject({ name: 'Barra', sortOrder: 1 });
    expect(text(first.body, 'cashBoxId')).toMatch(/^box_/u);
    const retried = await call(`/events/${event.id}/stations`, { method: 'POST', headers, json: { name: 'Barra' } });
    expect(retried.body).toEqual(first.body);
    await createStation(owner, event.id, 'Cuina');

    const listed = await call(`/events/${event.id}/stations`, { headers: owner.auth });
    expectStatus(listed, 200);
    expect(field(listed.body, 'items')).toMatchObject([{ name: 'Barra' }, { name: 'Cuina', sortOrder: 2 }]);
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({ type: 'station.created', members: { type: 'changed', resource: 'stations' } });

    // The station's row, the log row and the Idempotency-Key record.
    const made = await callRoom(
      env,
      eventIdOf(event.id),
      'stations.create',
      { name: 'Terrassa' },
      { caller: managerCaller(owner), idempotencyKey: idempotencyKey() },
    );
    expect(made.rowsWritten).toBe(3);
  });

  it('renames and reorders a station, and writes nothing when nothing changes', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const stationId = await createStation(owner, event.id);
    const renamed = await call(`/events/${event.id}/stations/${stationId}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { name: 'Barra gran', sortOrder: 4 },
    });
    expectStatus(renamed, 200);
    expect(renamed.body).toMatchObject({ id: stationId, name: 'Barra gran', sortOrder: 4 });
    const same = await callRoom(
      env,
      eventIdOf(event.id),
      'stations.update',
      { stationId, patch: { name: 'Barra gran' } },
      { caller: managerCaller(owner) },
    );
    expect(same.rowsWritten).toBe(0);
  });

  it('removes a station only when nothing uses it', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const categoryId = await createCategory(owner);
    const used = await createStation(owner, event.id, 'Barra');
    const free = await createStation(owner, event.id, 'Cuina');
    const product = await createProduct(owner, {
      name: 'Aigua',
      categoryId,
      variants: [{ name: 'Aigua', defaultPriceCents: 100 }],
    });
    await addEntry(owner, event.id, { productId: product.id, stationId: used });

    const refused = await call(`/events/${event.id}/stations/${used}`, { method: 'DELETE', headers: owner.auth });
    expectStatus(refused, 409);
    expect(field(refused.body, 'code')).toBe('conflict');
    const removed = await call(`/events/${event.id}/stations/${free}`, { method: 'DELETE', headers: owner.auth });
    expectStatus(removed, 204);
    const listed = await call(`/events/${event.id}/stations`, { headers: owner.auth });
    expect(field(listed.body, 'items')).toHaveLength(1);
    const again = await call(`/events/${event.id}/stations/${free}`, { method: 'DELETE', headers: owner.auth });
    expectStatus(again, 404);
  });

  it('keeps a station that a shared device is enrolled for', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const stationId = await createStation(owner, event.id);
    await sharedDevice(owner, event.id, stationId);
    const refused = await call(`/events/${event.id}/stations/${stationId}`, { method: 'DELETE', headers: owner.auth });
    expectStatus(refused, 409);
    expect(field(refused.body, 'code')).toBe('conflict');
  });

  it('is a manager’s: other members may list stations but not change them', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const stationId = await createStation(owner, event.id);
    const someone = await person();
    const listed = await call(`/events/${event.id}/stations`, { headers: someone.auth });
    expectStatus(listed, 200);
    const create = await call(`/events/${event.id}/stations`, {
      method: 'POST',
      headers: { ...someone.auth, 'idempotency-key': idempotencyKey() },
      json: { name: 'Meva' },
    });
    expect(field(create.body, 'code')).toBe('approvalRequired');
    const rename = await call(`/events/${event.id}/stations/${stationId}`, {
      method: 'PATCH',
      headers: someone.auth,
      json: { name: 'Meva' },
    });
    expect(field(rename.body, 'code')).toBe('approvalRequired');
    const remove = await call(`/events/${event.id}/stations/${stationId}`, { method: 'DELETE', headers: someone.auth });
    expect(field(remove.body, 'code')).toBe('approvalRequired');
  });
});
