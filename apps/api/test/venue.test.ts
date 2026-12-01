import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { callRoom } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf, lastLogEntries, managerCaller, person } from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, ORIGIN } from './helpers.ts';

function table(id: string, label: string, extra: Record<string, unknown> = {}) {
  return { id, label, shape: 'round', x: 10, y: 10, width: 8, height: 8, rotation: 0, ...extra };
}

const AREA = { id: 'are_01kb0000000000000000000001', label: 'Carpa', x: 0, y: 0, width: 200, height: 100 };
const LANDMARK = { id: 'lmk_01kb0000000000000000000001', label: 'Barra', x: 5, y: 5, icon: 'bar' };

function venueMap(tables: unknown[]) {
  return { width: 400, height: 250, tables, landmarks: [LANDMARK], areas: [AREA] };
}

function putMap(eventId: string, headers: Record<string, string>, ifMatch: string | undefined, json: unknown) {
  return call(`/events/${eventId}/venue-map`, {
    method: 'PUT',
    headers: { ...headers, ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }) },
    json,
  });
}

describe('the venue map', () => {
  it('starts empty at version 1, and saves whole with If-Match', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const empty = await call(`/events/${event.id}/venue-map`, { headers: owner.auth });
    expectStatus(empty, 200);
    expect(empty.headers.get('etag')).toBe('"1"');
    expect(empty.body).toMatchObject({ version: 1, tables: [], landmarks: [], areas: [] });

    const map = venueMap([table('k7m2q', '12', { areaId: AREA.id }), table('a1b2c', '🌵')]);
    const saved = await putMap(event.id, owner.auth, '"1"', map);
    expectStatus(saved, 200);
    expect(saved.headers.get('etag')).toBe('"2"');
    expect(saved.body).toMatchObject({ version: 2, tables: [{ id: 'k7m2q' }, { id: 'a1b2c' }] });
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({ type: 'venue_map.updated', members: { type: 'changed', resource: 'venueMap' } });

    // Another editor still at version 1 is refused, and told the current one.
    const stale = await putMap(event.id, owner.auth, '"1"', venueMap([]));
    expectStatus(stale, 412);
    expect(stale.body).toMatchObject({ code: 'versionConflict', currentVersion: 2 });
    // Without If-Match at all: refused too.
    const unguarded = await putMap(event.id, owner.auth, undefined, venueMap([]));
    expect(unguarded.body).toMatchObject({ status: 428, code: 'preconditionRequired' });
    const read = await call(`/events/${event.id}/venue-map`, { headers: owner.auth });
    expect(field(read.body, 'tables')).toHaveLength(2);
  });

  it('writes the map row and the log row, and nothing for the same map again', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const room = eventIdOf(event.id);
    const map = venueMap([table('k7m2q', '1')]);
    const first = await callRoom(env, room, 'venue.putMap', { ifMatch: 1, map }, { caller: managerCaller(owner) });
    expect(first.rowsWritten).toBe(2);
    const same = await callRoom(env, room, 'venue.putMap', { ifMatch: 2, map }, { caller: managerCaller(owner) });
    expect(same.rowsWritten).toBe(0);
    expect(same.value.version).toBe(2);
  });

  it('keeps a landmark’s band size, and refuses a width without a height or a height without a width', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const stage = { id: 'lmk_01kb0000000000000000000002', label: 'Escenari', x: 268, y: 28, icon: 'stage' };
    const prizes = { id: 'lmk_01kb0000000000000000000003', label: 'Premis', x: 92, y: 28, icon: 'premis' };
    const map = (landmarks: unknown[]) => ({ ...venueMap([]), landmarks });

    const saved = await putMap(event.id, owner.auth, '1', map([{ ...stage, width: 168, height: 40 }, prizes]));
    expectStatus(saved, 200);
    expect(field(saved.body, 'landmarks')).toEqual([{ ...stage, width: 168, height: 40 }, prizes]);
    const read = await call(`/events/${event.id}/venue-map`, { headers: owner.auth });
    expect(field(read.body, 'landmarks', 0)).toEqual({ ...stage, width: 168, height: 40 });

    for (const [half, path] of [
      [{ width: 168 }, 'height'],
      [{ height: 40 }, 'width'],
    ] as const) {
      const refused = await putMap(event.id, owner.auth, '2', map([{ ...stage, ...half }]));
      expectStatus(refused, 400);
      expect(refused.body).toMatchObject({
        code: 'validation',
        issues: [
          { path: ['body', 'landmarks', 0, path], message: 'A landmark has both a width and a height, or neither' },
        ],
      });
    }
    const flat = await putMap(event.id, owner.auth, '2', map([{ ...stage, width: 168, height: 0 }]));
    expectStatus(flat, 400);
  });

  it('keeps labels unique and never gives a removed table’s id to another', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const duplicate = await putMap(
      event.id,
      owner.auth,
      '1',
      venueMap([table('k7m2q', 'Sol'), table('a1b2c', ' sol ')]),
    );
    expectStatus(duplicate, 400);
    expect(field(duplicate.body, 'code')).toBe('validation');
    const unknownArea = await putMap(
      event.id,
      owner.auth,
      '1',
      venueMap([table('k7m2q', '1', { areaId: 'are_01kb0000000000000000000009' })]),
    );
    expectStatus(unknownArea, 400);

    await putMap(event.id, owner.auth, '1', venueMap([table('k7m2q', '1'), table('a1b2c', '2')]));
    const removed = await putMap(event.id, owner.auth, '2', venueMap([table('a1b2c', '2')]));
    expectStatus(removed, 200);
    const reused = await putMap(event.id, owner.auth, '3', venueMap([table('a1b2c', '2'), table('k7m2q', 'Nova')]));
    expectStatus(reused, 400);
    expect(field(reused.body, 'issues', 0, 'path')).toEqual(['tables', 1, 'id']);
  });

  it('lists the tables for customers, sorted by label, and keeps table ids when copied to another event', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const stage = { id: 'lmk_01kb0000000000000000000002', label: 'Escenari', x: 268, y: 28, width: 168, height: 40 };
    await putMap(event.id, owner.auth, '1', {
      ...venueMap([
        table('k7m2q', '10', { areaId: AREA.id }),
        table('a1b2c', '2', { shape: 'rect', x: 110, y: 90, width: 56, height: 52, rotation: 90 }),
        table('zz9yx', '🌵'),
      ]),
      landmarks: [LANDMARK, { ...stage, icon: 'stage' }],
    });

    const tables = await call(`/events/${event.id}/tables`, { headers: CUSTOMER_APP });
    expectStatus(tables, 200);
    expect(tables.body).toEqual({
      // Catalan collation, numbers by value: symbols and emoji first, then 2 before 10.
      tables: [
        { id: 'zz9yx', label: '🌵' },
        { id: 'a1b2c', label: '2' },
        { id: 'k7m2q', label: '10', areaId: AREA.id },
      ],
      areas: [{ id: AREA.id, label: 'Carpa' }],
      version: 2,
      // The map to draw them on, in the map's own order: geometry only, labels and areas stay above.
      map: {
        width: 400,
        height: 250,
        tables: [
          { id: 'k7m2q', shape: 'round', x: 10, y: 10, width: 8, height: 8, rotation: 0 },
          { id: 'a1b2c', shape: 'rect', x: 110, y: 90, width: 56, height: 52, rotation: 90 },
          { id: 'zz9yx', shape: 'round', x: 10, y: 10, width: 8, height: 8, rotation: 0 },
        ],
        landmarks: [LANDMARK, { ...stage, icon: 'stage' }],
        areas: [AREA],
      },
    });
    // Servers and members read the same.
    const asMember = await call(`/events/${event.id}/tables`, { headers: owner.auth });
    expect(asMember.body).toEqual(tables.body);
    // Never cached: a saved map shows at once.
    expect(tables.headers.get('cache-control')).toBe('no-store');

    const next = await createEvent(owner, 'Assaig');
    const copied = await call(`/events/${next.id}/copy-from`, {
      method: 'POST',
      headers: owner.auth,
      json: { sourceEventId: event.id, parts: ['venueMap'] },
    });
    expectStatus(copied, 200);
    const copiedTables = await call(`/events/${next.id}/tables`, { headers: CUSTOMER_APP });
    expect(field(copiedTables.body, 'tables')).toEqual(field(tables.body, 'tables'));
    expect(field(copiedTables.body, 'map')).toEqual(field(tables.body, 'map'));
    // The copy is a new version: an editor holding the old empty map can't overwrite it.
    const stale = await putMap(next.id, owner.auth, '1', venueMap([]));
    expectStatus(stale, 412);
  });

  it('keeps each event’s table link template: the default filled in, its own, and copied with the map', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const settings = async (id: string) => {
      const result = await call(`/events/${id}/settings`, { headers: owner.auth });
      expectStatus(result, 200);
      return field(result.body, 'tableLinkTemplate');
    };
    // Left out: this environment's customer app, stored filled in.
    expect(await settings(event.id)).toBe(`${ORIGIN}/{eventSlug}/t/{tableId}`);
    const stored = await env.DB.prepare('SELECT settings FROM events WHERE id = ?').bind(event.id).first('settings');
    expect(JSON.parse(String(stored))).toMatchObject({ tableLinkTemplate: `${ORIGIN}/{eventSlug}/t/{tableId}` });

    const quina = 'https://quina.barrakudesbegur.org/?taula={tableId}';
    const set = await call(`/events/${event.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { tableLinkTemplate: quina },
    });
    expectStatus(set, 200);
    expect(field(set.body, 'tableLinkTemplate')).toBe(quina);
    const wrong = await call(`/events/${event.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { tableLinkTemplate: 'https://quina.barrakudesbegur.org/?taula=1' },
    });
    expectStatus(wrong, 400);
    // It isn't public: customer apps build no table links.
    const shown = await call(`/events/${event.id}`, { headers: CUSTOMER_APP });
    expect(shown.body).not.toHaveProperty('tableLinkTemplate');

    // Copying the venue map brings the template, so printed QR codes keep working.
    const next = await createEvent(owner, 'Assaig');
    const copied = await call(`/events/${next.id}/copy-from`, {
      method: 'POST',
      headers: owner.auth,
      json: { sourceEventId: event.id, parts: ['venueMap'] },
    });
    expectStatus(copied, 200);
    expect(field(copied.body, 'tableLinkTemplate')).toBe(quina);
    expect(await settings(next.id)).toBe(quina);

    // `null` goes back to the default.
    const reset = await call(`/events/${event.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { tableLinkTemplate: null },
    });
    expect(field(reset.body, 'tableLinkTemplate')).toBe(`${ORIGIN}/{eventSlug}/t/{tableId}`);
  });

  it('is a manager’s to change; any member may read it', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const someone = await person();
    const read = await call(`/events/${event.id}/venue-map`, { headers: someone.auth });
    expectStatus(read, 200);
    const refused = await putMap(event.id, someone.auth, '1', venueMap([]));
    expectStatus(refused, 403);
    expect(field(refused.body, 'code')).toBe('approvalRequired');
  });
});

describe('assigned tables', () => {
  it('replaces a member’s tables, refuses unknown tables, and clears them', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const runner = await person();
    await putMap(event.id, owner.auth, '1', venueMap([table('k7m2q', '1'), table('a1b2c', '2')]));

    const set = await call(`/events/${event.id}/assignments`, {
      method: 'PUT',
      headers: owner.auth,
      json: { memberId: runner.id, tableIds: ['k7m2q', 'a1b2c', 'k7m2q'] },
    });
    expectStatus(set, 200);
    expect(set.body).toEqual({ assignments: [{ memberId: runner.id, tableIds: ['a1b2c', 'k7m2q'] }] });
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({
      type: 'assignments.updated',
      members: { type: 'changed', resource: 'assignments' },
    });

    const unknown = await call(`/events/${event.id}/assignments`, {
      method: 'PUT',
      headers: owner.auth,
      json: { memberId: runner.id, tableIds: ['zzzzz'] },
    });
    expectStatus(unknown, 422);
    expect(unknown.body).toMatchObject({ code: 'unknownTable', tableId: 'zzzzz' });

    // A table taken off the map drops out of everyone's assignments.
    await putMap(event.id, owner.auth, '2', venueMap([table('a1b2c', '2')]));
    const read = await call(`/events/${event.id}/assignments`, { headers: runner.auth });
    expect(read.body).toEqual({ assignments: [{ memberId: runner.id, tableIds: ['a1b2c'] }] });

    const cleared = await call(`/events/${event.id}/assignments`, {
      method: 'PUT',
      headers: owner.auth,
      json: { memberId: runner.id, tableIds: [] },
    });
    expect(cleared.body).toEqual({ assignments: [] });
  });

  it('writes the member’s row and the log row, and is a manager’s', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const runner = await person();
    await putMap(event.id, owner.auth, '1', venueMap([table('k7m2q', '1')]));
    const room = eventIdOf(event.id);
    const input = { memberId: runner.id, tableIds: ['k7m2q'] };
    const first = await callRoom(env, room, 'venue.putAssignment', input, { caller: managerCaller(owner) });
    expect(first.rowsWritten).toBe(2);
    const again = await callRoom(env, room, 'venue.putAssignment', input, { caller: managerCaller(owner) });
    expect(again.rowsWritten).toBe(0);

    const refused = await call(`/events/${event.id}/assignments`, {
      method: 'PUT',
      headers: runner.auth,
      json: { memberId: runner.id, tableIds: [] },
    });
    expect(field(refused.body, 'code')).toBe('approvalRequired');
    const nobody = await call(`/events/${event.id}/assignments`, {
      method: 'PUT',
      headers: owner.auth,
      json: { memberId: 'mem_01kb0000000000000000000000', tableIds: [] },
    });
    expectStatus(nobody, 404);
  });
});
