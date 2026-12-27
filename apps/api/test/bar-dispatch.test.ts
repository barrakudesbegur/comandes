import { afterEach, describe, expect, it, vi } from 'vitest';

import { NOBODY } from '../src/api/context.ts';
import { lastLogEntries, sharedDevice } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerOrder,
  getOrder,
  line,
  type Night,
  openNight,
  orderAction,
  pay,
  runAlarm,
  TO_TABLE,
  version,
} from './order-fixtures.ts';

afterEach(() => {
  vi.useRealTimers();
});

async function ready(night: Night, method?: 'cash' | 'card') {
  const { eventId, stationId, owner } = night;
  const tablet = { auth: { ...(await sharedDevice(owner, eventId, stationId)), 'comandes-acting-member': NOBODY.id } };
  const made = await customerOrder(eventId, {
    lines: [line(night.aigua, 2)],
    handover: TO_TABLE,
    paymentChoice: 'atHandover',
    expectedTotalCents: 300,
    ...(method === undefined ? {} : { handoverPayment: { method } }),
  });
  expectStatus(made, 201);
  const id = text(made.body, 'order', 'id');
  const prepared = await orderAction(tablet, eventId, id, `tickets/${stationId}/ready`);
  expectStatus(prepared, 200);
  const send = (order: unknown = prepared.body, key = idempotencyKey()) =>
    orderAction(tablet, eventId, id, 'dispatch', { version: version(order), headers: { 'idempotency-key': key } });
  return { tablet, id, send };
}

async function later(eventId: string, ms: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
  await runAlarm(eventId);
}

describe('bar dispatch', () => {
  it('undoes only an unchanged dispatch from the same tablet and leaves no running timer', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { id, tablet, send } = await ready(night, 'cash');
    const sent = await send();
    expectStatus(sent, 200);
    const undo = (who: { auth: Record<string, string> }) =>
      orderAction(who, eventId, id, 'dispatch', {
        version: version(sent.body),
        headers: { 'idempotency-key': idempotencyKey() },
        json: { undo: true },
      });
    expectStatus(await undo(owner), 409);
    expectStatus(await undo(tablet), 200);
    await later(eventId, 125_000);
    const order = await getOrder(owner, eventId, id);
    expect(order).toMatchObject({ status: 'ready', payments: [] });
    expect(order).not.toHaveProperty('taken');
    expect(field(order, 'lines', 0, 'taken')).toBeUndefined();
  });

  it('requires an enrolled station and explicit station identity, without granting manager access', async () => {
    const night = await openNight();
    const { eventId } = night;
    const { id, tablet } = await ready(night, 'card');
    const { 'comandes-acting-member': _identity, ...auth } = tablet.auth;
    expectStatus(await pay({ auth }, eventId, id, { method: 'cash', amountCents: 300 }), 403);
    expectStatus(
      await call(`/events/${eventId}/stations`, {
        method: 'POST',
        headers: { ...tablet.auth, 'idempotency-key': idempotencyKey() },
        json: { name: 'Cuina' },
      }),
      403,
    );
    expectStatus(
      await call(`/events/${eventId}/orders/take`, { method: 'POST', headers: tablet.auth, json: { orderIds: [id] } }),
      403,
    );
    expectStatus(await pay(tablet, eventId, id, { method: 'tapToPay', amountCents: 300 }), 403);
    const paid = await pay(tablet, eventId, id, { method: 'cash', amountCents: 300 });
    expectStatus(paid, 201);
    expect(paid.body).toMatchObject({ payment: { cashBoxId: night.cashBoxId, takenBy: { memberId: NOBODY.id } } });
  });

  it('lets the unnamed station send once, broadcasts taken, then assumes cash at the station after two minutes', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { id, send } = await ready(night, 'cash');
    const key = idempotencyKey();
    const sent = await send(undefined, key);
    expectStatus(sent, 200);
    expect(sent.body).toMatchObject({
      status: 'ready',
      taken: { memberId: NOBODY.id },
      paymentState: 'unpaid',
      payments: [],
    });
    expect(sent.body).not.toHaveProperty('barDispatch');
    expect(await lastLogEntries(eventId)).toMatchObject([{ customer: { message: { type: 'order.taken' } } }]);
    expectStatus(await send(undefined, key), 200);
    expectStatus(await send(), 412);
    await later(eventId, 115_000);
    expect(await getOrder(owner, eventId, id)).toMatchObject({ status: 'ready', payments: [] });
    vi.setSystemTime(Date.now() + 6_000);
    await runAlarm(eventId);
    await runAlarm(eventId);
    const done = await getOrder(owner, eventId, id);
    expect(done).toMatchObject({
      status: 'handedOver',
      paymentState: 'paid',
      money: { balanceCents: 0 },
      payments: [{ method: 'cash', amountCents: 300, cashBoxId: night.cashBoxId, takenBy: { memberId: NOBODY.id } }],
    });
    expect(field(done, 'payments')).toHaveLength(1);
  });

  it('assumes only the remaining balance at the terminal, and never starts a card charge', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { id, send } = await ready(night, 'card');
    expectStatus(await pay(owner, eventId, id, { method: 'cash', amountCents: 100 }), 201);
    expectStatus(await send(await getOrder(owner, eventId, id)), 200);
    await later(eventId, 121_000);
    expect(await getOrder(owner, eventId, id)).toMatchObject({
      status: 'handedOver',
      paymentState: 'paid',
      payments: [
        { method: 'cash', amountCents: 100 },
        { method: 'externalTerminal', amountCents: 200 },
      ],
    });
  });

  it.each(['before', 'during'] as const)('never charges again when paid %s dispatch', async (when) => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { id, send } = await ready(night, 'card');
    if (when === 'during') expectStatus(await send(), 200);
    expectStatus(await pay(owner, eventId, id, { method: 'cash', amountCents: 300 }), 201);
    if (when === 'before') expectStatus(await send(await getOrder(owner, eventId, id)), 200);
    await later(eventId, 125_000);
    const order = await getOrder(owner, eventId, id);
    expect(order).toMatchObject({ status: 'handedOver', paymentState: 'paid' });
    expect(field(order, 'payments')).toHaveLength(1);
  });

  it('does not guess a missing payment method or assume a second collection after a balance change', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const missing = await ready(night);
    const changed = await ready(night, 'cash');
    expectStatus(await missing.send(), 200);
    expectStatus(await changed.send(), 200);
    expectStatus(await pay(owner, eventId, changed.id, { method: 'cash', amountCents: 100 }), 201);
    await later(eventId, 125_000);
    expect(await getOrder(owner, eventId, missing.id)).toMatchObject({
      status: 'handedOver',
      payments: [],
      paymentState: 'unpaid',
    });
    expect(await getOrder(owner, eventId, changed.id)).toMatchObject({
      status: 'handedOver',
      money: { balanceCents: 200 },
    });
  });

  it('does not finish an undone or manually carried order, or steal it with a second tap', async () => {
    const night = await openNight();
    const { eventId, owner, stationId } = night;
    const { id, tablet, send } = await ready(night, 'cash');
    expectStatus(await send(), 200);
    expectStatus(await orderAction(tablet, eventId, id, `tickets/${stationId}/unready`), 200);
    expectStatus(await orderAction(tablet, eventId, id, `tickets/${stationId}/ready`), 200);
    expectStatus(
      await call(`/events/${eventId}/orders/take`, {
        method: 'POST',
        headers: owner.auth,
        json: { orderIds: [id] },
      }),
      200,
    );
    expectStatus(await send(await getOrder(owner, eventId, id)), 409);
    await later(eventId, 125_000);
    expect(await getOrder(owner, eventId, id)).toMatchObject({
      status: 'ready',
      taken: { memberId: owner.id },
      payments: [],
    });
  });
});
