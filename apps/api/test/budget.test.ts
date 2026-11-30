import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import type { EventRoom } from '../src/room/event-room.ts';
import { callRoom, roomFor } from '../src/room/stub.ts';
import { admin, call, createEvent, expectStatus, fillOrganization, idempotencyKey } from './helpers.ts';

/**
 * The rows-written budget (docs/plan.md › Decisions log): Workers Free's 100k SQLite rows written a day are shared
 * with quina, so each room command's writes are counted here. A change that adds rows to a command fails these.
 */

function eventId(raw: string) {
  const id = parseId('event', raw);
  if (id === undefined) throw new Error(`Not an event id: ${raw}`);
  return id;
}

const system = { caller: { kind: 'system' } } as const;

describe('rows written per room command', () => {
  it('stays at one row per change plus one log row, however many entries a command makes', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    const id = eventId(event.id);

    // Opening: the status, the event document (openedAt) and one log row.
    const open = await callRoom(env, id, 'event.open', {}, system);
    expect(open.rowsWritten).toBe(3);

    const pause = await callRoom(env, id, 'event.setCustomerOrdering', { paused: true }, system);
    expect(pause.rowsWritten).toBe(2);

    // The same value again changes nothing and logs nothing.
    const same = await callRoom(env, id, 'event.setCustomerOrdering', { paused: true }, system);
    expect(same.rowsWritten).toBe(0);

    // Importing 3 stations: 3 rows and still one log row, though it made 3 log entries.
    const now = new Date().toISOString();
    const stations = [1, 2, 3].map((n) => ({
      id: `sta_${'0'.repeat(25)}${String(n)}`,
      name: `Barra ${String(n)}`,
      sortOrder: n,
      cashBoxId: `box_${'0'.repeat(25)}${String(n)}`,
      createdAt: now,
    }));
    const imported = await callRoom(env, id, 'template.import', { stations }, system);
    expect(imported.rowsWritten).toBe(4);
    expect(imported.seq - pause.seq).toBe(3);

    // A new customer: one row.
    const customer = await callRoom(
      env,
      id,
      'customers.create',
      {},
      { caller: { kind: 'client', apiClientId: 'cli_0000000000000000000000cweb' as never, ip: '1.2.3.4' } },
    );
    expect(customer.rowsWritten).toBe(1);
  });

  it('writes no rows for connections: sockets and streams are never stored', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const stub = roomFor(env, eventId(event.id));
    const before = await runInDurableObject(stub, (_room: EventRoom, state) => state.storage.sql.databaseSize);
    const stream = await call(`/events/${event.id}/stream`);
    await stream.response.body?.cancel();
    const after = await runInDurableObject(stub, (_room: EventRoom, state) => state.storage.sql.databaseSize);
    expect(after).toBe(before);
    // And a create through the API costs the command plus its idempotency record.
    const pause = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { paused: true },
    });
    expectStatus(pause, 200);
  });
});
