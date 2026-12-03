import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf, lastLogEntries, secretKey } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  customerOrder,
  entryIn,
  expectProblem,
  line,
  memberOrder,
  openNight,
  PICKUP,
  TO_TABLE,
} from './order-fixtures.ts';

/**
 * An entry off sale to customers only (domain.md › Menu entry › Availability): during a Quina round quina's cloud
 * stops the cards on the player app, while members keep selling them. Customers are refused with the reason; members
 * sell it as if it were available, and nothing about its stock changes.
 */

const DURING = { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' } as const;

function patch(eventId: string, entryId: string, headers: Record<string, string>, json: unknown) {
  return call(`/events/${eventId}/menu/entries/${entryId}`, { method: 'PATCH', headers, json });
}

async function logRows(eventId: string): Promise<number> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const count = state.storage.sql.exec('SELECT COUNT(*) AS n FROM log').one()['n'];
    return typeof count === 'number' ? count : -1;
  });
}

/** An open night with quina's key on the beer entry (prices and availability, as quina's cloud has). */
async function night() {
  const opened = await openNight();
  const { owner, eventId, cervesa } = opened;
  const listed = await call(`/events/${eventId}/menu/entries`, { headers: owner.auth });
  const productId = text(entryIn({ entries: field(listed.body, 'items') }, cervesa.id), 'productId');
  const key = await secretKey(owner, [
    { kind: 'menuEntries', productIds: [productId], fields: ['prices', 'availability'] },
  ]);
  return { ...opened, key };
}

describe('an entry off sale to customers only', () => {
  it('comes with prices and a price label in one PATCH, one change and one `menu.entry_updated`', async () => {
    const { eventId, cervesa, key } = await night();
    const before = await logRows(eventId);
    const set = await patch(eventId, cervesa.id, key.auth, {
      prices: { variants: [{ variantId: cervesa.variantIds[0], priceCents: 450 }] },
      priceLabel: 'Des de la Quina 3',
      availability: DURING,
    });
    expectStatus(set, 200);
    expect(set.body).toMatchObject({
      availability: DURING,
      priceLabel: 'Des de la Quina 3',
      variants: [{ priceCents: 450 }],
    });
    expect(await logRows(eventId)).toBe(before + 1);
    const logged = await lastLogEntries(eventId);
    expect(logged).toHaveLength(1);
    const sent = {
      id: cervesa.id,
      availability: DURING,
      priceLabel: 'Des de la Quina 3',
      variants: [{ priceCents: 450 }],
    };
    expect(logged[0]).toMatchObject({
      type: 'menu.entry_updated',
      members: { entry: sent },
      public: { entry: sent },
      webhook: { data: { entry: sent } },
    });

    // Customers see it unavailable, with its reason and audience.
    const menu = await call(`/events/${eventId}/menu`, { headers: CUSTOMER_APP });
    expect(entryIn(menu.body, cervesa.id)).toMatchObject({ availability: DURING });

    // Absolute: the same again changes nothing.
    await patch(eventId, cervesa.id, key.auth, { availability: DURING });
    expect(await logRows(eventId)).toBe(before + 1);
  });

  it('refuses customers with the reason, and sells to members, changing nothing', async () => {
    const { owner, eventId, cervesa, key } = await night();
    expectStatus(await patch(eventId, cervesa.id, key.auth, { availability: DURING }), 200);

    const refused = await customerOrder(eventId, {
      lines: [line(cervesa)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 300,
    });
    expectProblem(refused, 409, 'unavailable');
    expect(refused.body).toMatchObject({ menuEntryId: cervesa.id, reason: 'Durant la quina' });

    const before = await logRows(eventId);
    const sold = await memberOrder(owner, eventId, { lines: [line(cervesa, 3)], handover: TO_TABLE });
    expectStatus(sold, 201);
    expect(field(sold.body, 'order', 'lines', 0)).toMatchObject({ menuEntryId: cervesa.id, quantity: 3 });
    // One change, the order's: no `menu.entry_updated`, and the entry still off sale to customers.
    expect(await logRows(eventId)).toBe(before + 1);
    const logged = (await lastLogEntries(eventId)).map((entry) => field(entry, 'type'));
    expect(logged).not.toContain('menu.entry_updated');
    const listed = await call(`/events/${eventId}/menu/entries`, { headers: owner.auth });
    expect(entryIn({ entries: field(listed.body, 'items') }, cervesa.id)).toMatchObject({ availability: DURING });
  });

  it('is back on sale to everyone with `{ "kind": "available" }`', async () => {
    const { eventId, cervesa, key } = await night();
    expectStatus(await patch(eventId, cervesa.id, key.auth, { availability: DURING }), 200);
    const restored = await patch(eventId, cervesa.id, key.auth, { availability: { kind: 'available' } });
    expectStatus(restored, 200);
    expect(field(restored.body, 'availability')).toEqual({ kind: 'available' });
    const placed = await customerOrder(eventId, {
      lines: [line(cervesa)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 300,
    });
    expectStatus(placed, 201);
  });

  it('is off sale to everyone without an audience', async () => {
    const { owner, eventId, cervesa, key } = await night();
    const everyone = { kind: 'unavailable', reason: 'Durant la quina' };
    const set = await patch(eventId, cervesa.id, key.auth, { availability: everyone });
    expect(field(set.body, 'availability')).toEqual(everyone);
    const refused = await memberOrder(owner, eventId, { lines: [line(cervesa)], handover: TO_TABLE });
    expectProblem(refused, 409, 'unavailable');
    // Only `customers` is an audience.
    expectStatus(
      await patch(eventId, cervesa.id, key.auth, { availability: { kind: 'unavailable', audience: 'members' } }),
      400,
    );
  });
});
