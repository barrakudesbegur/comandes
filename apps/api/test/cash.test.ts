import { describe, expect, it } from 'vitest';

import { person } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  expectProblem,
  line,
  memberOrder,
  ON_THE_SPOT,
  openNight,
  orderAction,
  pay,
  PICKUP,
} from './order-fixtures.ts';

function boxes(body: unknown): unknown[] {
  const items = field(body, 'items');
  return Array.isArray(items) ? items : [];
}

describe('cash boxes', () => {
  it('keeps each box’s expected cash from its float, cash in and cash out, and records the count', async () => {
    const night = await openNight();
    const { owner, eventId, cashBoxId } = night;
    const jo = await person();

    // Jo takes cash on her own phone: her own box appears, holding what was paid (not what was tendered).
    const sale = await memberOrder(jo, eventId, { lines: [line(night.cervesa)], handover: ON_THE_SPOT });
    const paid = await pay(jo, eventId, text(sale.body, 'order', 'id'), {
      method: 'cash',
      amountCents: 300,
      tenderedCents: 2000,
    });
    expectStatus(paid, 201);
    expect(field(paid.body, 'change')).toEqual({
      changeCents: 1700,
      pieces: [
        { valueCents: 1000, kind: 'note', count: 1 },
        { valueCents: 500, kind: 'note', count: 1 },
        { valueCents: 200, kind: 'coin', count: 1 },
      ],
    });
    const joBox = text(paid.body, 'payment', 'cashBoxId');

    // «La meva caixa»: Jo sees only hers, named after her.
    const mine = await call(`/events/${eventId}/cash-boxes`, { headers: jo.auth });
    expectStatus(mine, 200);
    expect(boxes(mine.body)).toEqual([
      expect.objectContaining({ id: joBox, kind: 'member', memberId: jo.id, paymentsCents: 300, expectedCents: 300 }),
    ]);
    expect(text(mine.body, 'items', 0, 'label')).not.toMatch(/^mem_/u);

    // A manager sees every box: the bar's first.
    const all = await call(`/events/${eventId}/cash-boxes`, { headers: owner.auth });
    expect(boxes(all.body)).toEqual([
      expect.objectContaining({ id: cashBoxId, kind: 'station', label: 'Barra', expectedCents: 0 }),
      expect.objectContaining({ id: joBox }),
    ]);

    // Only a manager sets a float.
    const refused = await call(`/events/${eventId}/cash-boxes/${cashBoxId}/float`, {
      method: 'POST',
      headers: jo.auth,
      json: { floatCents: 5000 },
    });
    expectProblem(refused, 403, 'approvalRequired');
    const float = await call(`/events/${eventId}/cash-boxes/${cashBoxId}/float`, {
      method: 'POST',
      headers: owner.auth,
      json: { floatCents: 5000 },
    });
    expectStatus(float, 200);
    expect(float.body).toMatchObject({ floatCents: 5000, expectedCents: 5000 });

    // A refund of cash comes out of the refunding member's box.
    const other = await memberOrder(jo, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const otherId = text(other.body, 'order', 'id');
    await pay(jo, eventId, otherId, { method: 'cash', amountCents: 150 });
    const cancelled = await orderAction(owner, eventId, otherId, 'cancel', { version: 2, json: {} });
    expectStatus(cancelled, 200);
    const ownerBox = text(cancelled.body, 'refunds', 0, 'cashBoxId');
    const after = await call(`/events/${eventId}/cash-boxes`, { headers: owner.auth });
    expect(boxes(after.body)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: joBox, paymentsCents: 450, expectedCents: 450 }),
        expect.objectContaining({ id: ownerBox, refundsCents: 150, expectedCents: -150 }),
      ]),
    );

    // Counting records the difference; counting again replaces it.
    const counted = await call(`/events/${eventId}/cash-boxes/${joBox}/count`, {
      method: 'POST',
      headers: owner.auth,
      json: { countedCents: 400, note: 'Falten 50 cèntims' },
    });
    expectStatus(counted, 200);
    expect(field(counted.body, 'count')).toMatchObject({
      countedCents: 400,
      differenceCents: -50,
      note: 'Falten 50 cèntims',
      countedBy: owner.id,
    });
    const recount = await call(`/events/${eventId}/cash-boxes/${joBox}/count`, {
      method: 'POST',
      headers: owner.auth,
      json: { countedCents: 450 },
    });
    expect(field(recount.body, 'count')).toMatchObject({ countedCents: 450, differenceCents: 0 });
    expect(field(recount.body, 'count')).not.toHaveProperty('note');
  });

  it('closes leftover orders when the event closes, and still lets managers count', async () => {
    const night = await openNight();
    const { owner, eventId, cashBoxId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const closed = await call(`/events/${eventId}/close`, { method: 'POST', headers: owner.auth });
    expectStatus(closed, 200);
    const order = await call(`/events/${eventId}/orders/${orderId}`, { headers: owner.auth });
    expect(order.body).toMatchObject({ status: 'handedOver', autoClosed: true, paymentState: 'unpaid' });
    const counted = await call(`/events/${eventId}/cash-boxes/${cashBoxId}/count`, {
      method: 'POST',
      headers: owner.auth,
      json: { countedCents: 0 },
    });
    expectStatus(counted, 200);
    // Everyday work stops with the event.
    const late = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    expectProblem(late, 409, 'eventNotOpen');
  });
});
