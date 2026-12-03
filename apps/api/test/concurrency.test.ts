import { describe, expect, it, vi } from 'vitest';

import { CUSTOMER_APP, lastLogEntries, person, sharedDevice } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  entryIn,
  expectProblem,
  getOrder,
  line,
  memberOrder,
  ON_THE_SPOT,
  openNight,
  orderAction,
  pay,
  PICKUP,
  version,
} from './order-fixtures.ts';

/**
 * Many members at once (ADR 0003): the event's room is the only writer and runs one command at a time, so two devices
 * acting on the same thing at the same moment never both win, and nothing is counted twice. Each test fires the
 * requests together (`Promise.all`) and checks that exactly one wins and the data stays whole.
 */

const statuses = (results: readonly { readonly status: number }[]): number[] =>
  results.map((result) => result.status).sort((a, b) => a - b);

describe('two members at once', () => {
  it('two payments racing for what’s due: one is taken, the other refused, and nothing is paid twice', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const colleague = await person();
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const results = await Promise.all([
      pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }),
      pay(colleague, eventId, orderId, { method: 'externalTerminal', amountCents: 300 }),
    ]);
    expect(statuses(results)).toEqual([201, 422]);
    expectProblem(results.find((result) => result.status === 422) ?? results[0], 422, 'amountTooHigh');
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      money: { paidCents: 300, balanceCents: 0 },
    });
  });

  it('the same payment sent twice at once (a retry crossing the first) is recorded once', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const key = idempotencyKey();
    const results = await Promise.all([
      pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }, key),
      pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }, key),
    ]);
    // Either both get the first answer, or the second is told to retry (the first was still being worked on).
    const won = results.filter((result) => result.status === 201);
    expect(won.length).toBeGreaterThanOrEqual(1);
    for (const other of results.filter((result) => result.status !== 201)) {
      expectProblem(other, 409, 'idempotencyKeyInUse');
    }
    expect(new Set(won.map((result) => text(result.body, 'payment', 'id'))).size).toBe(1);
    const order = await getOrder(owner, eventId, orderId);
    expect(field(order, 'payments')).toHaveLength(1);
    expect(order).toMatchObject({ money: { paidCents: 300 } });
  });

  it('«Llest» on the tablet and «Cancel·lar» on a phone at once: one wins, never both', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    const runner = await person();
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const [ready, cancel] = await Promise.all([
      orderAction(owner, eventId, orderId, `tickets/${stationId}/ready`),
      orderAction(runner, eventId, orderId, 'cancel', {
        json: { reason: 'S’ha equivocat' },
        version: version(field(placed.body, 'order')),
      }),
    ]);
    const after = await getOrder(owner, eventId, orderId);
    // [cancel, ready, the order after]. Cancelled first: the ticket can't be marked ready any more (409). Ready first:
    // a ready order needs a manager to cancel it (403), and the cancel was for the order as it was before (If-Match,
    // 412). Either way, exactly one of them happened.
    expect([
      [200, 409, 'cancelled'],
      [403, 200, 'ready'],
      [412, 200, 'ready'],
    ]).toContainEqual([cancel.status, ready.status, field(after, 'status')]);
  });

  it('two refunds of the same order on the same version: one is made, the other gets versionConflict', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    expectStatus(await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }), 201);
    const current = version(await getOrder(owner, eventId, orderId));
    const refund = () =>
      call(`/events/${eventId}/orders/${orderId}/refunds`, {
        method: 'POST',
        headers: { ...owner.auth, 'if-match': `"${String(current)}"`, 'idempotency-key': idempotencyKey() },
        json: { kind: 'amount', amountCents: 300, reason: 'mistake' },
      });
    const results = await Promise.all([refund(), refund()]);
    expect(statuses(results)).toEqual([201, 412]);
    expectProblem(results.find((result) => result.status === 412) ?? results[0], 412, 'versionConflict');
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ money: { refundedCents: 300 } });
  });

  it('stock never goes below zero: five members ordering the last two pizzas at once', async () => {
    const night = await openNight();
    const { eventId } = night;
    const members = await Promise.all([1, 2, 3, 4, 5].map(() => person()));
    const results = await Promise.all(
      members.map((member) => memberOrder(member, eventId, { lines: [line(night.pizza)], handover: PICKUP })),
    );
    expect(statuses(results)).toEqual([201, 201, 409, 409, 409]);
    for (const refused of results.filter((result) => result.status === 409)) {
      expectProblem(refused, 409, 'soldOut');
    }
    const menu = await call(`/events/${eventId}/menu`, { headers: night.owner.auth });
    const pizza = entryIn(menu.body, night.pizza.id);
    expect(pizza).toMatchObject({ availability: { kind: 'soldOut' } });
  });

  it('order numbers never collide when many members order at the same moment', async () => {
    const night = await openNight();
    const { eventId } = night;
    const members = await Promise.all([1, 2, 3].map(() => person()));
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        memberOrder(members[index % members.length] ?? night.owner, eventId, {
          lines: [line(night.aigua)],
          handover: PICKUP,
        }),
      ),
    );
    for (const result of results) expectStatus(result, 201);
    const numbers = results.map((result) => field(result.body, 'order', 'number'));
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('two managers changing the prices of different variants at once: both changes stick', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const [formatges, pernil] = night.pizza.variantIds;
    if (formatges === undefined || pernil === undefined) throw new Error('The pizza has two variants');
    const patch = (variantId: string, priceCents: number) =>
      call(`/events/${eventId}/menu/entries/${night.pizza.id}`, {
        method: 'PATCH',
        headers: owner.auth,
        json: { prices: { variants: [{ variantId, priceCents }] } },
      });
    const results = await Promise.all([patch(formatges, 380), patch(pernil, 450)]);
    for (const result of results) expectStatus(result, 200);
    const menu = await call(`/events/${eventId}/menu`, { headers: owner.auth });
    const pizza = entryIn(menu.body, night.pizza.id);
    expect(pizza).toMatchObject({
      variants: [
        { id: formatges, priceCents: 380 },
        { id: pernil, priceCents: 450 },
      ],
    });
  });
});

describe('changes replayed after a drop', () => {
  it('a «Llest» queued offline, sent after the order was cancelled elsewhere, is refused and changes nothing', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const key = idempotencyKey();
    const cancelled = await orderAction(owner, eventId, orderId, 'cancel', {
      json: { reason: 'Ja no la vol' },
      version: version(field(placed.body, 'order')),
    });
    expectStatus(cancelled, 200);
    const late = await orderAction(owner, eventId, orderId, `tickets/${stationId}/ready`, {
      headers: { 'idempotency-key': key },
    });
    expectProblem(late, 409, 'invalidTransition');
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ status: 'cancelled' });
  });

  it('a payment that went through but whose answer was lost is not taken again when the phone resends it', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const key = idempotencyKey();
    const first = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }, key);
    expectStatus(first, 201);
    // Meanwhile another member hands it over.
    const ready = await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);
    expectStatus(ready, 200);
    const resent = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }, key);
    expectStatus(resent, 201);
    expect(text(resent.body, 'payment', 'id')).toBe(text(first.body, 'payment', 'id'));
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ money: { paidCents: 300 } });
  });
});

describe('no device required', () => {
  it('a «Venda» from someone’s own phone at the bar: the bar’s lines are done at once, as on its tablet', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    const atBar = await memberOrder(owner, eventId, {
      lines: [line(night.aigua)],
      handover: ON_THE_SPOT,
      atStationId: stationId,
    });
    expectStatus(atBar, 201);
    expect(field(atBar.body, 'order')).toMatchObject({ status: 'handedOver', tickets: [] });

    // From «Nova», naming no station, it waits at the bar as before.
    const fromNova = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: ON_THE_SPOT });
    expectStatus(fromNova, 201);
    expect(field(fromNova.body, 'order')).toMatchObject({ status: 'placed', tickets: [{ stationId }] });

    const nowhere = await memberOrder(owner, eventId, {
      lines: [line(night.aigua)],
      handover: ON_THE_SPOT,
      atStationId: 'sta_00000000000000000000000000',
    });
    expect(nowhere.status).toBeGreaterThanOrEqual(400);
  });
});

describe('live for every member', () => {
  it('a customer blocked, and a shared device enrolled, reach the members’ sockets', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const created = await call(`/events/${eventId}/customers`, { method: 'POST', headers: CUSTOMER_APP });
    expectStatus(created, 201);
    const customerId = text(created.body, 'customerId');
    const blocked = await call(`/events/${eventId}/customers/${customerId}/block`, {
      method: 'POST',
      headers: owner.auth,
    });
    expectStatus(blocked, 200);
    expect(await lastLogEntries(eventId)).toMatchObject([
      { type: 'customer.blocked', members: { type: 'changed', resource: 'customers' } },
    ]);

    await sharedDevice(owner, eventId, night.stationId);
    await vi.waitFor(async () => {
      expect(await lastLogEntries(eventId)).toMatchObject([
        { type: 'device.enrolled', members: { type: 'changed', resource: 'devices' } },
      ]);
    });
  });
});
