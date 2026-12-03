import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf, lastLogEntries, secretKey } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  entryIn,
  expectProblem,
  fakeStripe,
  getOrder,
  line,
  memberOrder,
  openNight,
  pay,
  PICKUP,
  TO_TABLE,
} from './order-fixtures.ts';

/**
 * Price labels (ADR 0013): set with the price by whoever may set it, in one change and one `menu.entry_updated`;
 * kept on the lines sold at it; checked at placing; on the pay page and in the report.
 */

const ROUND_3 = 'Des de la Quina 3';
const ROUND_4 = 'Des de la Quina 4';

function patch(eventId: string, entryId: string, headers: Record<string, string>, json: unknown) {
  return call(`/events/${eventId}/menu/entries/${entryId}`, { method: 'PATCH', headers, json });
}

async function logRows(eventId: string): Promise<number> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const count = state.storage.sql.exec('SELECT COUNT(*) AS n FROM log').one()['n'];
    return typeof count === 'number' ? count : -1;
  });
}

describe('price labels', () => {
  it('are set with the prices and availability by a key that may change prices, as one update', async () => {
    const night = await openNight();
    const { owner, eventId, cervesa } = night;
    const listed = await call(`/events/${eventId}/menu/entries`, { headers: owner.auth });
    const productId = text(entryIn({ entries: field(listed.body, 'items') }, cervesa.id), 'productId');
    // A key that may change availability only may not say why a price is what it is.
    const availabilityOnly = await secretKey(owner, [
      { kind: 'menuEntries', productIds: [productId], fields: ['availability'] },
    ]);
    const refused = await patch(eventId, cervesa.id, availabilityOnly.auth, { priceLabel: ROUND_3 });
    expectStatus(refused, 403);
    // quina's key: prices (so the label too) and availability.
    const key = await secretKey(owner, [
      { kind: 'menuEntries', productIds: [productId], fields: ['prices', 'availability'] },
    ]);

    const before = await logRows(eventId);
    const body = {
      prices: { variants: [{ variantId: cervesa.variantIds[0], priceCents: 450 }] },
      priceLabel: ` ${ROUND_3} `,
      availability: { kind: 'available' },
    };
    const set = await patch(eventId, cervesa.id, key.auth, body);
    expectStatus(set, 200);
    expect(set.body).toMatchObject({ priceLabel: ROUND_3, variants: [{ priceCents: 450 }] });

    // One command, one log row, one `menu.entry_updated` with the new price and the new label together.
    expect(await logRows(eventId)).toBe(before + 1);
    const logged = await lastLogEntries(eventId);
    expect(logged).toHaveLength(1);
    const sent = { id: cervesa.id, priceLabel: ROUND_3, variants: [{ priceCents: 450 }] };
    expect(logged[0]).toMatchObject({
      type: 'menu.entry_updated',
      members: { type: 'menu.entry_updated', entry: sent },
      public: { type: 'menu.entry_updated', entry: sent },
      webhook: { type: 'menu.entry_updated', data: { entry: sent } },
      audit: { after: { priceLabel: ROUND_3 } },
    });

    // On the customer menu and the members' list.
    const menu = await call(`/events/${eventId}/menu`, { headers: CUSTOMER_APP });
    expect(entryIn(menu.body, cervesa.id)).toMatchObject({ priceLabel: ROUND_3 });

    // Absolute: the same again changes nothing.
    const again = await patch(eventId, cervesa.id, key.auth, body);
    expect(field(again.body, 'updatedAt')).toBe(field(set.body, 'updatedAt'));
    expect(await logRows(eventId)).toBe(before + 1);

    // A new label at the same price is a change; null takes it off.
    const relabelled = await patch(eventId, cervesa.id, key.auth, { priceLabel: ROUND_4 });
    expect(field(relabelled.body, 'priceLabel')).toBe(ROUND_4);
    const cleared = await patch(eventId, cervesa.id, key.auth, { priceLabel: null });
    expectStatus(cleared, 200);
    expect(cleared.body).not.toHaveProperty('priceLabel');
    expect(cleared.body).toMatchObject({ variants: [{ priceCents: 450 }] });

    // A manager sets it too; an empty label is refused.
    const byManager = await patch(eventId, cervesa.id, owner.auth, { priceLabel: ROUND_3 });
    expect(field(byManager.body, 'priceLabel')).toBe(ROUND_3);
    expectStatus(await patch(eventId, cervesa.id, owner.auth, { priceLabel: '  ' }), 400);
  });

  it('are kept on the lines sold at them, and checked at placing', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId, cervesa, aigua } = night;
    const labelled = await patch(eventId, cervesa.id, owner.auth, { priceLabel: ROUND_4 });
    expectStatus(labelled, 200);

    // The label changed at the same price: refused, with the line's label and price now.
    const stale = await customerOrder(eventId, {
      lines: [line(aigua, 1, { expectedPriceLabel: null }), line(cervesa, 2, { expectedPriceLabel: ROUND_3 })],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 750,
    });
    expectProblem(stale, 409, 'priceChanged');
    expect(stale.body).toMatchObject({
      totalCents: 750,
      expectedTotalCents: 750,
      lines: [{ lineIndex: 1, menuEntryId: cervesa.id, unitPriceCents: 300, priceLabel: ROUND_4 }],
    });

    // With the label it shows now: placed, and the line keeps it.
    const placed = await customerOrder(eventId, {
      lines: [line(aigua, 1, { expectedPriceLabel: null }), line(cervesa, 2, { expectedPriceLabel: ROUND_4 })],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 750,
    });
    expectStatus(placed, 201);
    const lines = field(placed.body, 'order', 'lines');
    expect(lines).toMatchObject([{ menuEntryId: aigua.id }, { menuEntryId: cervesa.id, priceLabel: ROUND_4 }]);
    expect(field(lines, 0)).not.toHaveProperty('priceLabel');

    // A later label changes no order: the customer's own order still says it.
    await patch(eventId, cervesa.id, owner.auth, { priceLabel: null });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    const own = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expectStatus(own, 200);
    expect(field(own.body, 'lines', 1, 'priceLabel')).toBe(ROUND_4);

    // On the pay page.
    const atTable = await memberOrder(owner, eventId, {
      lines: [line(cervesa, 1, { expectedPriceLabel: null })],
      handover: TO_TABLE,
    });
    expectStatus(atTable, 201);
    await patch(eventId, cervesa.id, owner.auth, { priceLabel: ROUND_3 });
    const second = await memberOrder(owner, eventId, { lines: [line(cervesa)], handover: TO_TABLE });
    const secondId = text(second.body, 'order', 'id');
    await pay(owner, eventId, secondId, { method: 'cash', amountCents: 100 });
    const link = await call(`/events/${eventId}/orders/${secondId}/pay-link`, { method: 'POST', headers: owner.auth });
    expectStatus(link, 201);
    const shown = await call(`/events/${eventId}/pay/${text(link.body, 'payToken')}`);
    expect(shown.body).toMatchObject({ lines: [{ name: 'Cervesa', priceLabel: ROUND_3 }] });
    expect(field(await getOrder(owner, eventId, secondId), 'lines', 0, 'priceLabel')).toBe(ROUND_3);
  });

  it('split the report’s sales by entry, and fill the CSV’s column', async () => {
    const night = await openNight();
    const { owner, eventId, cervesa } = night;
    const sell = async (priceCents: number, priceLabel: string | null) => {
      const changed = await patch(eventId, cervesa.id, owner.auth, {
        prices: { variants: [{ variantId: cervesa.variantIds[0], priceCents }] },
        priceLabel,
      });
      expectStatus(changed, 200);
      expectStatus(await memberOrder(owner, eventId, { lines: [line(cervesa)], handover: TO_TABLE }), 201);
    };
    await sell(300, null);
    await sell(450, ROUND_3);
    await sell(450, ROUND_3);
    await sell(300, ROUND_4);

    const report = await call(`/events/${eventId}/report`, { headers: owner.auth });
    expectStatus(report, 200);
    const rows = field(report.body, 'salesByEntry');
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ menuEntryId: cervesa.id, priceLabel: ROUND_3, quantity: 2, grossCents: 900 }),
        expect.objectContaining({ menuEntryId: cervesa.id, priceLabel: ROUND_4, quantity: 1, grossCents: 300 }),
      ]),
    );
    const unlabelled = Array.isArray(rows)
      ? rows.filter(
          (row: unknown) => field(row, 'menuEntryId') === cervesa.id && field(row, 'priceLabel') === undefined,
        )
      : [];
    expect(unlabelled).toMatchObject([{ quantity: 1, grossCents: 300 }]);

    // Live metrics count the entry once, whatever its labels.
    const metrics = await call(`/events/${eventId}/metrics`, { headers: owner.auth });
    expect(field(metrics.body, 'topEntries')).toEqual([
      expect.objectContaining({ menuEntryId: cervesa.id, quantity: 4 }),
    ]);

    const csv = await call(`/events/${eventId}/report.csv`, { headers: owner.auth });
    expectStatus(csv, 200);
    const body = typeof csv.body === 'string' ? csv.body : '';
    expect(body).toContain(';Cobrat amb;Etiqueta del preu\r\n');
    expect(body).toMatch(new RegExp(`;Cervesa;;;1;4,50;4,50;10;.*;${ROUND_3}\r\n`, 'u'));
  });
});
