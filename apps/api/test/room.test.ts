import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import type { EventRoom } from '../src/room/event-room.ts';
import { callRoom, roomFor } from '../src/room/stub.ts';
import { admin, call, createEvent, devLogin, expectStatus, field, fillOrganization, unique } from './helpers.ts';

function eventId(raw: string) {
  const id = parseId('event', raw);
  if (id === undefined) throw new Error(`Not an event id: ${raw}`);
  return id;
}

describe('the EventRoom', () => {
  it('is set up when an event is created, and serves the event and its menu', async () => {
    const owner = await admin();
    const event = await createEvent(owner, 'Quina de prova');
    const settings = await call(`/events/${event.id}/settings`, { headers: owner.auth });
    expectStatus(settings, 200);
    expect(field(settings.body, 'status')).toBe('draft');
    expect(field(settings.body, 'name')).toBe('Quina de prova');

    const menu = await call(`/events/${event.id}/menu`, { headers: owner.auth });
    expect(menu.status).toBe(200);
    expect(menu.body).toMatchObject({ categories: [], entries: [], seq: 1 });

    // A customer-facing app reaches the public info with its client key (here: same origin, the customer app).
    const publicInfo = await call(`/events/${event.id}`, { headers: { origin: 'http://localhost:8787' } });
    expectStatus(publicInfo, 200);
    expect(publicInfo.body).not.toHaveProperty('managerIds');
  });

  it('runs a command with the log, the access check, and few rows written', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    const open = await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth });
    expectStatus(open, 200);
    expect(field(open.body, 'status')).toBe('open');

    const paused = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: owner.auth,
      json: { paused: true, message: 'La barra està plena' },
    });
    expectStatus(paused, 200);
    expect(field(paused.body, 'customerOrdering')).toEqual({ paused: true, message: 'La barra està plena' });

    // A member who isn't a manager is refused with approvalRequired (a manager action).
    const member = await devLogin(`${unique('m')}@barrakudesbegur.org`);
    const refused = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: member.auth,
      json: { paused: false },
    });
    expect(refused.status).toBe(403);
    expect(field(refused.body, 'code')).toBe('approvalRequired');
    expect(field(refused.body, 'action')).toBe('customerOrdering.pause');

    // The room's own budget: one meta row and one log row.
    const result = await callRoom(
      env,
      eventId(event.id),
      'event.setCustomerOrdering',
      { paused: false },
      { caller: { kind: 'system' } },
    );
    expect(result.rowsWritten).toBe(2);
    await runInDurableObject(roomFor(env, eventId(event.id)), (room: EventRoom) => {
      expect(room).toBeDefined();
    });
  });
});
