import { describe, expect, it } from 'vitest';

import { admin, call, createEvent, expectStatus, field, idempotencyKey } from './helpers.ts';

/**
 * `GET /v1/internal/rooms/{eventId}/stats`: the room's rows written and read since it woke, in total and per command.
 * Only with ENVIRONMENT=local (the tests' and wrangler dev's); load/night.ts reads it to measure a night.
 */
describe('room stats (local only)', () => {
  it("counts each command's rows written", async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const before = await call(`/internal/rooms/${event.id}/stats`);
    expectStatus(before, 200);

    const station = await call(`/events/${event.id}/stations`, {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { name: 'Barra' },
    });
    expectStatus(station, 201);

    const after = await call(`/internal/rooms/${event.id}/stats`);
    expectStatus(after, 200);
    // stations.create writes 3 rows (apps/api/ROWS.md): the station, the log row and the idempotency record.
    expect(Number(field(after.body, 'rowsWritten')) - Number(field(before.body, 'rowsWritten'))).toBe(3);
    expect(field(after.body, 'commands', 'stations.create')).toEqual({ calls: 1, rowsWritten: 3 });
  });

  it('answers notFound for an id that is no event', async () => {
    expect((await call('/internal/rooms/not-an-event/stats')).status).toBe(404);
  });
});
