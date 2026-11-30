import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { MemberId } from '@comandes/domain';

import { queryRoom } from '../src/room/stub.ts';
import {
  addEntry,
  createCategory,
  createProduct,
  createStation,
  creating,
  eventIdOf,
  person,
  type Person,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, fillOrganization, text } from './helpers.ts';
import { must, seededNight } from './seed-night.ts';

/** Metrics and the report against a seeded night (test/seed-night.ts). */

function memberIds(...people: Person[]): MemberId[] {
  return people.map((who) => must('member', who.id));
}

describe('live metrics', () => {
  it('counts orders, time to ready, top entries, stock and channels, with income for managers', async () => {
    const { owner, event, menu } = await seededNight();
    await call(`/events/${event.id}/menu/entries/${menu.beer.entryId}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { availability: { kind: 'limited', remaining: 4 } },
    });
    await call(`/events/${event.id}/menu/entries/${menu.sandwich.entryId}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { availability: { kind: 'limited', remaining: 0 } },
    });

    const metrics = await call(`/events/${event.id}/metrics`, { headers: owner.auth });
    expectStatus(metrics, 200);
    expect(metrics.body).toMatchObject({
      orders: {
        waiting: 1,
        ready: 1,
        handedOver: 3,
        cancelled: 1,
        averagePlacedToReadySeconds: 90,
        byChannel: { customer: 2, member: 3 },
      },
      topEntries: [
        { menuEntryId: menu.beer.entryId, name: 'Cervesa', quantity: 6 },
        { menuEntryId: menu.water.entryId, name: 'Aigua', quantity: 1 },
        { menuEntryId: menu.sandwich.entryId, name: 'Entrepà', quantity: 1 },
      ],
      limitedStock: [
        { menuEntryId: menu.sandwich.entryId, name: 'Entrepà', remaining: 0 },
        { menuEntryId: menu.beer.entryId, name: 'Cervesa', remaining: 4 },
      ],
      income: {
        totalCents: 1750,
        byMethod: [
          { method: 'customerPhone', amountCents: 450 },
          { method: 'tapToPay', amountCents: 500 },
          { method: 'cash', amountCents: 800 },
        ],
        refundsCents: 700,
        giveAwayCents: 250,
      },
    });
  });

  it('leaves the money out for members who aren’t managers', async () => {
    const { event, m1 } = await seededNight();
    const metrics = await call(`/events/${event.id}/metrics`, { headers: m1.auth });
    expectStatus(metrics, 200);
    expect(metrics.body).not.toHaveProperty('income');
    expect(field(metrics.body, 'orders', 'waiting')).toBe(1);
  });

  it('counts an order placed and paid through the API', async () => {
    const owner = await person({ admin: true });
    await fillOrganization(owner);
    const event = await createEvent(owner);
    const categoryId = await createCategory(owner);
    const stationId = await createStation(owner, event.id);
    const product = await createProduct(owner, {
      name: 'Refresc',
      categoryId,
      variants: [{ name: 'Refresc', defaultPriceCents: 200 }],
    });
    const entry = await addEntry(owner, event.id, { productId: product.id, stationId });
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const placed = await call(`/events/${event.id}/orders`, {
      method: 'POST',
      headers: creating(owner),
      json: {
        lines: [
          { kind: 'menuEntry', menuEntryId: entry.id, variantId: product.variantIds[0], optionIds: [], quantity: 3 },
        ],
        handover: { kind: 'onTheSpot' },
      },
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const paid = await call(`/events/${event.id}/orders/${orderId}/payments`, {
      method: 'POST',
      headers: creating(owner),
      json: { method: 'cash', amountCents: 600, tenderedCents: 1000 },
    });
    expectStatus(paid, 201);
    // Placed on the spot from a phone, it waited at the station: once it's ready, it's handed over by itself.
    const ready = await call(`/events/${event.id}/orders/${orderId}/tickets/${stationId}/ready`, {
      method: 'POST',
      headers: owner.auth,
    });
    expect(field(ready.body, 'status')).toBe('handedOver');

    const metrics = await call(`/events/${event.id}/metrics`, { headers: owner.auth });
    expect(metrics.body).toMatchObject({
      orders: { handedOver: 1, byChannel: { customer: 0, member: 1 } },
      topEntries: [{ menuEntryId: entry.id, name: 'Refresc', quantity: 3 }],
      income: { totalCents: 600, byMethod: [{ method: 'cash', amountCents: 600 }] },
    });
    const report = await call(`/events/${event.id}/report`, { headers: owner.auth });
    expect(report.body).toMatchObject({
      unitsSold: 3,
      byMethod: [{ method: 'cash', count: 1, paymentsCents: 600 }],
      byMember: [{ memberId: owner.id, orders: 1, paymentsCents: 600 }],
      byCashBox: [{ expectedCents: 600 }],
    });
  });

  it('is for members only', async () => {
    const { event } = await seededNight();
    const customer = await call(`/events/${event.id}/metrics`, { headers: { origin: 'http://localhost:8787' } });
    expect(customer.status).toBeGreaterThanOrEqual(401);
  });
});

describe('the event report', () => {
  it('has sales by entry, method, member, station and cash box, give-aways, refunds, VAT and unpaid closings', async () => {
    const { owner, event, menu, m1, m2, o7 } = await seededNight();
    const report = await call(`/events/${event.id}/report`, { headers: owner.auth });
    expectStatus(report, 200);
    const [m1Id, m2Id] = memberIds(m1, m2);
    expect(report.body).toMatchObject({
      eventId: event.id,
      final: false,
      unitsSold: 8,
      salesByEntry: [
        { menuEntryId: menu.beer.entryId, name: 'Cervesa', quantity: 6, grossCents: 1500, giveAwayQuantity: 1 },
        { menuEntryId: menu.sandwich.entryId, name: 'Entrepà', quantity: 1, grossCents: 450, giveAwayQuantity: 0 },
        { menuEntryId: menu.water.entryId, name: 'Aigua', quantity: 1, grossCents: 100, giveAwayQuantity: 0 },
      ],
      byMethod: [
        { method: 'customerPhone', count: 2, paymentsCents: 900, refundsCents: 450 },
        { method: 'tapToPay', count: 1, paymentsCents: 750, refundsCents: 250 },
        { method: 'cash', count: 1, paymentsCents: 800, refundsCents: 0 },
      ],
      byCashBox: [
        { cashBoxId: menu.barBox, label: 'Barra', expectedCents: 800, countedCents: 780, differenceCents: -20 },
      ],
      giveAways: [{ reason: 'member', quantity: 1, valueCents: 250 }],
      refunds: [
        { reason: 'orderCancelled', count: 1, amountCents: 450 },
        { reason: 'complaint', count: 1, amountCents: 250 },
      ],
      vat: [{ vatRate: 10, grossCents: 2100, baseCents: 1909, vatCents: 191 }],
      unpaidAutoClosed: [{ orderId: o7.id, number: 7, balanceCents: 250 }],
    });
    // Members by name (from D1), stations by name.
    expect(field(report.body, 'byMember')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ memberId: m1Id, orders: 2, paymentsCents: 800 }),
        expect.objectContaining({ memberId: m2Id, orders: 1, paymentsCents: 750 }),
      ]),
    );
    for (const index of [0, 1]) expect(field(report.body, 'byMember', index, 'name')).not.toMatch(/^mem_/u);
    expect(field(report.body, 'byStation')).toEqual(
      expect.arrayContaining([
        { stationId: menu.bar, name: 'Barra', orders: 5, units: 7, grossCents: 1600 },
        { stationId: menu.kitchen, name: 'Cuina', orders: 1, units: 1, grossCents: 450 },
      ]),
    );
  });

  it('is a manager’s', async () => {
    const { event, m1 } = await seededNight();
    const refused = await call(`/events/${event.id}/report`, { headers: m1.auth });
    expectStatus(refused, 403);
    expect(field(refused.body, 'code')).toBe('approvalRequired');
  });

  it('gives W3 one row per line and per refund', async () => {
    const { event, menu, m1 } = await seededNight();
    const rows = await queryRoom(env, eventIdOf(event.id), 'reports.lines', {}, { kind: 'system' });
    // o6 (awaiting payment) has no rows; every other order's lines do: 2 + 2 + 1 + 1 + 1 + 1.
    expect(rows.lines).toHaveLength(8);
    expect(rows.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'customAmount', name: 'Bossa de gel', paymentMethods: ['cash'] }),
        expect.objectContaining({ name: 'Cervesa', giveAway: { reason: 'member', memberId: m1.id } }),
        expect.objectContaining({ name: 'Entrepà', orderStatus: 'cancelled', stationName: 'Cuina' }),
        expect.objectContaining({ name: 'Cervesa', autoClosed: true, orderNumber: 7, stationId: menu.bar }),
      ]),
    );
    expect(rows.refunds.map((row) => row.reason).sort()).toEqual(['complaint', 'orderCancelled']);
  });
});
