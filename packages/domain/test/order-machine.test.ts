import { describe, expect, it } from 'vitest';

import {
  actionForOrderCommand,
  cents,
  allDayCounts,
  allowedAuthorities,
  applyOrderCommand,
  checkOrderActor,
  type CommandContext,
  createOrder,
  handsOverOnPayment,
  hasAlcohol,
  initialStatus,
  onTheSpotWaitingStations,
  type Order,
  type OrderActor,
  type OrderCommand,
  orderMoney,
  type PaymentRecord,
  type RefundRecord,
  storedTickets,
  type Timestamp,
} from '../src/index.ts';
import {
  BAR,
  beer,
  EVENT,
  id,
  KITCHEN,
  LATER,
  line,
  MEMBER,
  NOW,
  OTHER_MEMBER,
  payment,
  pizza,
  placeOrder,
  table,
} from './fixtures.ts';

const memberActor: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false };
const managerActor: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: true };
const system: OrderActor = { kind: 'system' };

function context(
  actor: OrderActor = memberActor,
  payments: readonly PaymentRecord[] = [],
  refunds: readonly RefundRecord[] = [],
  now: Timestamp = LATER,
): CommandContext {
  return { now, payments, refunds, actor };
}

function apply(order: Order, command: OrderCommand, ctx: CommandContext = context()): Order {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value.order;
}

function effectsOf(order: Order, command: OrderCommand, ctx: CommandContext = context()) {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value.effects;
}

const customerId = id('customer');

describe('creating orders', () => {
  it('starts each kind of order in its state', () => {
    expect(initialStatus({ channel: 'customer', handover: { kind: 'pickup' }, paymentChoice: 'payNow' })).toEqual({
      ok: true,
      value: 'awaitingPayment',
    });
    expect(initialStatus({ channel: 'customer', handover: { kind: 'pickup' }, paymentChoice: 'atHandover' })).toEqual({
      ok: true,
      value: 'placed',
    });
    expect(initialStatus({ channel: 'member', handover: { kind: 'onTheSpot' } })).toEqual({
      ok: true,
      value: 'handedOver',
    });
    expect(initialStatus({ channel: 'member', handover: { kind: 'pickup' } })).toEqual({ ok: true, value: 'placed' });
    expect(initialStatus({ channel: 'customer', handover: { kind: 'onTheSpot' }, paymentChoice: 'payNow' }).ok).toBe(
      false,
    );
    expect(initialStatus({ channel: 'customer', handover: { kind: 'pickup' } }).ok).toBe(false);
  });

  it('gives an order paid now no number yet, an expiry in 15 minutes, and no member visibility', () => {
    const cervesa = beer();
    const result = createOrder({
      id: id('order'),
      eventId: EVENT,
      channel: 'customer',
      customerId,
      handover: { kind: 'pickup' },
      paymentChoice: 'payNow',
      lines: [{ ...priceSnapshot(cervesa), id: id('line') }],
      now: NOW,
    });
    expect(result.ok && result.value.order).toMatchObject({
      status: 'awaitingPayment',
      expiresAt: '2026-12-27T20:15:00.000Z',
    });
    expect(result.ok && result.value.order).not.toHaveProperty('number');
    expect(result.ok && result.value.effects).toEqual([{ kind: 'log', type: 'order.created' }]);
  });

  it('asks for a number for placed orders, and none for on-the-spot ones', () => {
    const cervesa = beer();
    const placed = createOrder(newInput(cervesa, { kind: 'pickup' }));
    expect(placed.ok && placed.value.effects).toEqual([
      { kind: 'assignNumber' },
      { kind: 'log', type: 'order.placed' },
    ]);
    const counter = createOrder(newInput(cervesa, { kind: 'onTheSpot' }));
    expect(counter.ok && counter.value.order).toMatchObject({ status: 'handedOver', handedOverAt: NOW, closedAt: NOW });
    expect(counter.ok && counter.value.effects).toEqual([
      { kind: 'log', type: 'order.placed' },
      { kind: 'log', type: 'order.handed_over' },
    ]);
    expect(counter.ok && counter.value.effects.some((effect) => effect.kind === 'assignNumber')).toBe(false);
  });

  it('makes one ticket per station, and an order with nothing to prepare ready at once', () => {
    const cervesa = beer();
    const slice = pizza();
    const both = placeOrder([cervesa, slice], [line(cervesa), line(slice), line(cervesa)]);
    expect(both.tickets).toEqual([
      { stationId: BAR, status: 'preparing' },
      { stationId: KITCHEN, status: 'preparing' },
    ]);
    const customOnly = placeOrder([], [{ kind: 'customAmount', description: 'Gots', amountCents: cents(150) }], {
      handover: { kind: 'pickup' },
    });
    expect(customOnly.status).toBe('ready');
  });

  it('trims the customer name and keeps the payment choice for customers only', () => {
    const cervesa = beer();
    const result = createOrder({
      ...newInput(cervesa, { kind: 'pickup' }),
      customerName: '  Laia ',
      paymentChoice: 'payNow',
    });
    expect(result.ok && result.value.order.customerName).toBe('Laia');
    expect(result.ok && result.value.order).not.toHaveProperty('paymentChoice');
  });
});

describe('on-the-spot orders', () => {
  const cervesa = beer();
  const slice = pizza();
  const placedBy = { memberId: MEMBER, deviceId: id('device') };
  const custom = { kind: 'customAmount', description: 'Gots', amountCents: cents(150) } as const;

  it('are handed over at once when every line is done at once', () => {
    const onTheSpot = { kind: 'onTheSpot' } as const;
    const barTablet = placeOrder([cervesa], [line(cervesa)], { handover: onTheSpot, stationsDoneAtOnce: [BAR] });
    expect(barTablet).toMatchObject({ status: 'handedOver', handedOverAt: NOW, closedAt: NOW });
    const customOnly = placeOrder([], [custom], { handover: onTheSpot, stationsDoneAtOnce: [] });
    expect(customOnly.status).toBe('handedOver');
    const waiting = placeOrder([cervesa], [line(cervesa)], { handover: onTheSpot, stationsDoneAtOnce: [] });
    expect(waiting.status).toBe('placed');
    expect(initialStatus({ channel: 'member', handover: onTheSpot, stationsDoneAtOnce: [] })).toEqual({
      ok: true,
      value: 'handedOver',
    });
  });

  it('wait, with no number, for the other stations that prepare them', () => {
    const lines = [line(cervesa), line(slice)];
    const order = placeOrder([cervesa, slice], lines, {
      handover: { kind: 'onTheSpot' },
      placedBy,
      stationsDoneAtOnce: [BAR],
    });
    expect(order).toMatchObject({ status: 'placed', placedAt: NOW });
    expect(order).not.toHaveProperty('number');
    expect(order).not.toHaveProperty('readyAt');
    // The beer was handed over as it was placed, so only the kitchen's ticket is left (ADR 0010).
    expect(order.tickets).toEqual([{ stationId: KITCHEN, status: 'preparing' }]);
    expect(order.lines[0]?.handedOver).toEqual({ ...placedBy, at: NOW });
    expect(onTheSpotWaitingStations({ lines: order.lines, stationsDoneAtOnce: [BAR] })).toEqual([KITCHEN]);
    expect(allDayCounts([order], KITCHEN).size).toBe(1);
    expect(allDayCounts([order], BAR).size).toBe(0);

    const created = createOrder({
      id: id('order'),
      eventId: EVENT,
      channel: 'member',
      placedBy,
      handover: { kind: 'onTheSpot' },
      lines: order.lines,
      now: NOW,
      stationsDoneAtOnce: [],
    });
    expect(created.ok && created.value.effects).toEqual([{ kind: 'log', type: 'order.placed' }]);
  });

  it('are handed over by themselves when the last ticket is ready', () => {
    const phone = placeOrder([cervesa, slice], [line(cervesa), line(slice)], {
      handover: { kind: 'onTheSpot' },
      placedBy,
      stationsDoneAtOnce: [],
    });
    const barReady = apply(phone, { kind: 'markTicketReady', stationId: BAR });
    expect(barReady.status).toBe('placed');
    const result = applyOrderCommand(barReady, { kind: 'markTicketReady', stationId: KITCHEN }, context());
    expect(result.ok && result.value.order).toMatchObject({
      status: 'handedOver',
      readyAt: LATER,
      handedOverAt: LATER,
      closedAt: LATER,
      version: phone.version + 2,
    });
    expect(result.ok && result.value.effects).toEqual([
      { kind: 'log', type: 'order.ticket_ready' },
      { kind: 'log', type: 'order.ready' },
      { kind: 'log', type: 'order.handed_over' },
    ]);
    if (!result.ok) return;
    expect(
      applyOrderCommand(result.value.order, { kind: 'undoTicketReady', stationId: KITCHEN }, context()),
    ).toMatchObject({ ok: false, error: { code: 'invalidTransition', orderStatus: 'handedOver' } });
  });

  it('are handed over when the last line they wait for is removed', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], {
      handover: { kind: 'onTheSpot' },
      placedBy,
      stationsDoneAtOnce: [BAR],
    });
    const sliceLine = order.lines[1];
    if (sliceLine === undefined) throw new Error('line');
    const result = applyOrderCommand(order, { kind: 'removeLine', lineId: sliceLine.id, reason: 'other' }, context());
    expect(result.ok && result.value.order.status).toBe('handedOver');
    // The beer was handed over as it was placed: nothing else is, so it isn't announced ready.
    expect(result.ok && result.value.effects.map((effect) => effect.kind === 'log' && effect.type)).toEqual([
      false,
      'order.line_removed',
      'order.handed_over',
    ]);
    expect(result.ok && result.value.order.handedOverAt).toBe(NOW);
  });
});

describe('stations that prepare nothing', () => {
  const CARTRONS = id('station');
  const cartro = beer({ id: id('menuEntry'), name: 'Cartró normal', alcohol: false, stationId: CARTRONS });
  const cervesa = beer();
  const nonPreparingStations = [CARTRONS];

  it('start their tickets ready, so only the other stations prepare', () => {
    const order = placeOrder([cartro, cervesa], [line(cartro, 2), line(cervesa)], { nonPreparingStations });
    expect(order.status).toBe('placed');
    expect(order.tickets).toEqual([
      { stationId: CARTRONS, status: 'ready', readyAt: NOW },
      { stationId: BAR, status: 'preparing' },
    ]);
    expect(allDayCounts([order], CARTRONS).size).toBe(0);
    expect(apply(order, { kind: 'markTicketReady', stationId: BAR }).status).toBe('ready');
  });

  it('make an order with nothing else to prepare ready at once, with its number', () => {
    const created = createOrder({
      id: id('order'),
      eventId: EVENT,
      channel: 'customer',
      customerId,
      handover: { kind: 'pickup' },
      paymentChoice: 'atHandover',
      lines: [{ ...priceSnapshot(cartro), id: id('line') }],
      now: NOW,
      nonPreparingStations,
    });
    expect(created.ok && created.value.order).toMatchObject({ status: 'ready', readyAt: NOW });
    expect(created.ok && created.value.effects).toEqual([
      { kind: 'assignNumber' },
      { kind: 'log', type: 'order.placed' },
      { kind: 'log', type: 'order.ready' },
    ]);
  });

  it('make an order paid now ready as soon as its payment succeeds', () => {
    const created = createOrder({
      id: id('order'),
      eventId: EVENT,
      channel: 'customer',
      customerId,
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: table('k7m2q'), tableLabel: '12' } },
      paymentChoice: 'payNow',
      lines: [{ ...priceSnapshot(cartro), id: id('line') }],
      now: NOW,
      nonPreparingStations,
    });
    if (!created.ok) throw new Error('create');
    expect(created.value.order.status).toBe('awaitingPayment');
    const settled = applyOrderCommand(created.value.order, { kind: 'settlePayment' }, context(system));
    expect(settled.ok && settled.value.order).toMatchObject({ status: 'ready', readyAt: LATER });
  });

  it('are done at once on the spot, even from a phone', () => {
    const onTheSpot = { kind: 'onTheSpot' } as const;
    const cartronsOnly = placeOrder([cartro], [line(cartro)], {
      handover: onTheSpot,
      stationsDoneAtOnce: [],
      nonPreparingStations,
    });
    expect(cartronsOnly.status).toBe('handedOver');
    const withBeer = placeOrder([cartro, cervesa], [line(cartro), line(cervesa)], {
      handover: onTheSpot,
      stationsDoneAtOnce: [],
      nonPreparingStations,
    });
    expect(withBeer.status).toBe('placed');
    expect(onTheSpotWaitingStations({ lines: withBeer.lines, stationsDoneAtOnce: [], nonPreparingStations })).toEqual([
      BAR,
    ]);
    expect(apply(withBeer, { kind: 'markTicketReady', stationId: BAR }).status).toBe('handedOver');
  });
});

function priceSnapshot(entry: ReturnType<typeof beer>) {
  const order = placeOrder([entry], [line(entry)]);
  const [first] = order.lines;
  if (first === undefined) throw new Error('line');
  const { id: _id, ...snapshot } = first;
  return snapshot;
}

function newInput(entry: ReturnType<typeof beer>, handover: Order['handover']) {
  return {
    id: id('order'),
    eventId: EVENT,
    channel: 'member' as const,
    handover,
    lines: [{ ...priceSnapshot(entry), id: id('line') }],
    now: NOW,
  };
}

describe('moving orders', () => {
  it('goes placed → ready when every ticket is ready, and back on undo', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)]);
    const barReady = apply(order, { kind: 'markTicketReady', stationId: BAR });
    expect(barReady.status).toBe('placed');
    expect(effectsOf(order, { kind: 'markTicketReady', stationId: BAR })).toEqual([
      { kind: 'log', type: 'order.ticket_ready' },
    ]);
    const ready = apply(barReady, { kind: 'markTicketReady', stationId: KITCHEN });
    expect(ready).toMatchObject({ status: 'ready', readyAt: LATER, version: 3 });
    const undone = apply(ready, { kind: 'undoTicketReady', stationId: KITCHEN });
    expect(undone.status).toBe('placed');
    expect(undone).not.toHaveProperty('readyAt');
    expect(effectsOf(ready, { kind: 'undoTicketReady', stationId: KITCHEN })).toEqual([
      { kind: 'log', type: 'order.ticket_unready' },
      { kind: 'log', type: 'order.unready' },
    ]);
  });

  it('treats a repeated ready or undo as harmless', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    const ready = apply(order, { kind: 'markTicketReady', stationId: BAR });
    expect(applyOrderCommand(ready, { kind: 'markTicketReady', stationId: BAR }, context())).toEqual({
      ok: true,
      value: { order: ready, effects: [] },
    });
    expect(applyOrderCommand(order, { kind: 'undoTicketReady', stationId: BAR }, context())).toEqual({
      ok: true,
      value: { order, effects: [] },
    });
  });

  it('refuses a ticket of another station, and commands in the wrong state', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    expect(applyOrderCommand(order, { kind: 'markTicketReady', stationId: KITCHEN }, context())).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition', orderStatus: 'placed', command: 'markTicketReady' },
    });
    expect(applyOrderCommand(order, { kind: 'handOver' }, context())).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition' },
    });
    expect(applyOrderCommand(order, { kind: 'take', memberId: MEMBER }, context())).toMatchObject({ ok: false });
    expect(applyOrderCommand(order, { kind: 'settlePayment' }, context(system))).toMatchObject({ ok: false });
    expect(applyOrderCommand(order, { kind: 'expire' }, context(system))).toMatchObject({ ok: false });
  });

  it('marks ready deliveries taken, and hands them over', () => {
    const cervesa = beer();
    const delivery = placeOrder([cervesa], [line(cervesa)], {
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: table('k7m2q'), tableLabel: '🌵' } },
    });
    const ready = apply(delivery, { kind: 'markTicketReady', stationId: BAR });
    const taken = apply(ready, { kind: 'take', memberId: MEMBER });
    expect(taken.taken).toEqual({ memberId: MEMBER, at: LATER });
    expect(applyOrderCommand(taken, { kind: 'take', memberId: MEMBER }, context())).toEqual({
      ok: true,
      value: { order: taken, effects: [] },
    });
    expect(apply(taken, { kind: 'take', memberId: OTHER_MEMBER }).taken?.memberId).toBe(OTHER_MEMBER);
    const delivered = apply(taken, { kind: 'handOver' });
    expect(delivered).toMatchObject({ status: 'handedOver', handedOverAt: LATER, closedAt: LATER });
    const pickup = apply(placeOrder([cervesa], [line(cervesa)]), { kind: 'markTicketReady', stationId: BAR });
    expect(applyOrderCommand(pickup, { kind: 'take', memberId: MEMBER }, context())).toMatchObject({ ok: false });
  });

  it('drops the taken mark when ready is undone', () => {
    const cervesa = beer();
    const delivery = placeOrder([cervesa], [line(cervesa)], {
      handover: { kind: 'delivery', destination: { kind: 'place', place: 'Escenari' } },
    });
    const taken = apply(apply(delivery, { kind: 'markTicketReady', stationId: BAR }), {
      kind: 'take',
      memberId: MEMBER,
    });
    expect(apply(taken, { kind: 'undoTicketReady', stationId: BAR })).not.toHaveProperty('taken');
  });

  it('places an order paid now once its payment succeeds, or expires it', () => {
    const cervesa = beer();
    const awaiting = placeOrder([cervesa], [line(cervesa, 2)], {
      channel: 'customer',
      paymentChoice: 'payNow',
      customerId,
    });
    const settled = applyOrderCommand(awaiting, { kind: 'settlePayment' }, context(system));
    expect(settled.ok && settled.value.order).toMatchObject({ status: 'placed', placedAt: LATER });
    expect(settled.ok && settled.value.order).not.toHaveProperty('expiresAt');
    expect(settled.ok && settled.value.effects).toEqual([
      { kind: 'assignNumber' },
      { kind: 'log', type: 'order.placed' },
    ]);
    const expired = applyOrderCommand(awaiting, { kind: 'expire' }, context(system));
    expect(expired.ok && expired.value.order.status).toBe('expired');
    expect(expired.ok && expired.value.effects).toEqual([
      { kind: 'restoreStock', items: [{ menuEntryId: cervesa.id, quantity: 2 }] },
      { kind: 'cancelPendingPayments' },
      { kind: 'log', type: 'order.expired' },
    ]);
  });

  it('closes leftover orders as handed over when the event closes', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    expect(apply(order, { kind: 'autoClose' }, context(system))).toMatchObject({
      status: 'handedOver',
      autoClosed: true,
    });
    const done = apply(apply(order, { kind: 'markTicketReady', stationId: BAR }), { kind: 'handOver' });
    expect(applyOrderCommand(done, { kind: 'autoClose' }, context(system)).ok).toBe(false);
  });
});

describe('cancelling', () => {
  it('lets a customer cancel their own order until it’s ready, paid on their phone or not', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)], {
      channel: 'customer',
      paymentChoice: 'atHandover',
      customerId,
    });
    const customer: OrderActor = { kind: 'customer', customerId };
    expect(checkOrderActor(order, { kind: 'cancel' }, customer, context(customer))).toEqual({
      ok: true,
      value: 'customer',
    });
    const phone = payment(300, 'customerPhone');
    expect(checkOrderActor(order, { kind: 'cancel' }, customer, context(customer, [phone]))).toEqual({
      ok: true,
      value: 'customer',
    });
    const ready = apply(order, { kind: 'markTicketReady', stationId: BAR });
    expect(checkOrderActor(ready, { kind: 'cancel' }, customer, context(customer))).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    const stranger: OrderActor = { kind: 'customer', customerId: id('customer') };
    expect(checkOrderActor(order, { kind: 'cancel' }, stranger, context(stranger))).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('sends the customer to the bar when part was paid there', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)], {
      channel: 'customer',
      paymentChoice: 'atHandover',
      customerId,
    });
    const customer: OrderActor = { kind: 'customer', customerId };
    expect(checkOrderActor(order, { kind: 'cancel' }, customer, context(customer, [payment(300, 'cash')]))).toEqual({
      ok: false,
      error: { code: 'cancelNeedsBar' },
    });
    const failed = payment(300, 'cash', { status: 'failed' });
    expect(checkOrderActor(order, { kind: 'cancel' }, customer, context(customer, [failed])).ok).toBe(true);
  });

  it('refunds what was paid, gives the stock back and cancels pending payments', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa, 2)], {
      channel: 'customer',
      paymentChoice: 'payNow',
      customerId,
    });
    const placed = apply(order, { kind: 'settlePayment' }, context(system));
    const paid = payment(600, 'customerPhone');
    const result = applyOrderCommand(
      placed,
      { kind: 'cancel', reason: ' Me n’he anat ' },
      context({ kind: 'customer', customerId }, [paid]),
    );
    expect(result.ok && result.value.order).toMatchObject({
      status: 'cancelled',
      cancellation: { kind: 'cancelled', by: 'customer', reason: 'Me n’he anat' },
    });
    expect(result.ok && result.value.effects).toEqual([
      { kind: 'restoreStock', items: [{ menuEntryId: cervesa.id, quantity: 2 }] },
      { kind: 'cancelPendingPayments' },
      { kind: 'refund', amountCents: 600, reason: 'orderCancelled', lineIds: placed.lines.map((l) => l.id) },
      { kind: 'log', type: 'order.cancelled' },
    ]);
    expect(result.ok && orderMoney(result.value.order, [paid], []).dueCents).toBe(0);
  });

  it('lets any member cancel an unpaid placed order, and asks a manager otherwise', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    expect(checkOrderActor(order, { kind: 'cancel' }, memberActor, context())).toEqual({ ok: true, value: 'member' });
    const paid = [payment(300)];
    expect(checkOrderActor(order, { kind: 'cancel' }, memberActor, context(memberActor, paid))).toEqual({
      ok: false,
      error: { code: 'approvalRequired', action: 'order.cancel' },
    });
    expect(checkOrderActor(order, { kind: 'cancel' }, managerActor, context(managerActor, paid))).toEqual({
      ok: true,
      value: 'manager',
    });
    const ready = apply(order, { kind: 'markTicketReady', stationId: BAR });
    expect(allowedAuthorities(ready, { kind: 'cancel' }, context())).toEqual(['manager']);
    expect(actionForOrderCommand(ready, { kind: 'cancel' }, context())).toBe('order.cancelPaidOrReady');
    expect(actionForOrderCommand(order, { kind: 'cancel' }, context())).toBe('order.cancelUnpaid');
  });

  it('records a rejection with its reason, which is required', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    expect(apply(order, { kind: 'reject', reason: 'No queda gel' }).cancellation).toEqual({
      kind: 'rejected',
      by: 'member',
      reason: 'No queda gel',
      memberId: MEMBER,
    });
    expect(applyOrderCommand(order, { kind: 'reject', reason: '  ' }, context())).toMatchObject({
      ok: false,
      error: { code: 'validation' },
    });
    expect(actionForOrderCommand(order, { kind: 'reject', reason: 'x' }, context(memberActor, [payment(300)]))).toBe(
      'order.cancelPaidOrReady',
    );
  });

  it('can’t cancel what is closed', () => {
    const cervesa = beer();
    const done = apply(apply(placeOrder([cervesa], [line(cervesa)]), { kind: 'markTicketReady', stationId: BAR }), {
      kind: 'handOver',
    });
    expect(applyOrderCommand(done, { kind: 'cancel' }, context(managerActor))).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition' },
    });
  });

  it('keeps system commands for the system', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    expect(checkOrderActor(order, { kind: 'autoClose' }, managerActor, context())).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(checkOrderActor(order, { kind: 'autoClose' }, system, context())).toEqual({ ok: true, value: 'system' });
    expect(actionForOrderCommand(order, { kind: 'autoClose' }, context())).toBeUndefined();
  });
});

describe('removing and giving away lines', () => {
  it('removes alcohol lines when the ID check fails, without a manager, refunding what was paid for them', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = apply(
      apply(placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)]), { kind: 'markTicketReady', stationId: BAR }),
      { kind: 'markTicketReady', stationId: KITCHEN },
    );
    expect(hasAlcohol(order)).toBe(true);
    const beerLine = order.lines[0];
    if (beerLine === undefined) throw new Error('line');
    const paid = [payment(850, 'tapToPay')];
    const command: OrderCommand = { kind: 'removeLine', lineId: beerLine.id, reason: 'idCheckFailed' };
    expect(checkOrderActor(order, command, memberActor, context(memberActor, paid))).toEqual({
      ok: true,
      value: 'member',
    });
    expect(actionForOrderCommand(order, command, context(memberActor, paid))).toBe('order.removeLineIdCheckFailed');
    const result = applyOrderCommand(order, command, context(memberActor, paid));
    expect(result.ok && result.value.effects).toEqual([
      { kind: 'restoreStock', items: [{ menuEntryId: cervesa.id, quantity: 2 }] },
      { kind: 'refund', amountCents: 600, reason: 'idCheckFailed', lineIds: [beerLine.id] },
      { kind: 'log', type: 'order.line_removed' },
    ]);
    if (!result.ok) return;
    expect(result.value.order.lines[0]?.removed).toEqual({ reason: 'idCheckFailed', memberId: MEMBER, at: LATER });
    expect(hasAlcohol(result.value.order)).toBe(false);
  });

  it('refuses idCheckFailed on a line without alcohol', () => {
    const slice = pizza();
    const order = placeOrder([slice], [line(slice)]);
    const sliceLine = order.lines[0];
    if (sliceLine === undefined) throw new Error('line');
    expect(
      applyOrderCommand(order, { kind: 'removeLine', lineId: sliceLine.id, reason: 'idCheckFailed' }, context()),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition', lineId: sliceLine.id },
    });
  });

  it('needs a manager to remove or give away a line that was paid for, but not an unpaid one', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa), line(cervesa)]);
    const first = order.lines[0];
    if (first === undefined) throw new Error('line');
    const remove: OrderCommand = { kind: 'removeLine', lineId: first.id, reason: 'cancelled' };
    const giveAway: OrderCommand = { kind: 'giveAwayLine', lineId: first.id, reason: 'member' };
    expect(checkOrderActor(order, remove, memberActor, context()).ok).toBe(true);
    expect(checkOrderActor(order, giveAway, memberActor, context()).ok).toBe(true);
    // Half paid: removing one 3 € line leaves 3 € due, and 3 € is paid, so nothing goes back.
    expect(checkOrderActor(order, remove, memberActor, context(memberActor, [payment(300)])).ok).toBe(true);
    // Fully paid: removing a line means a refund.
    const paid = [payment(600)];
    expect(checkOrderActor(order, remove, memberActor, context(memberActor, paid))).toMatchObject({
      ok: false,
      error: { code: 'approvalRequired' },
    });
    expect(actionForOrderCommand(order, remove, context(memberActor, paid))).toBe('order.removePaidLine');
    expect(actionForOrderCommand(order, giveAway, context(memberActor, paid))).toBe('order.giveAwayPaidLine');
    expect(effectsOf(order, giveAway, context(managerActor, paid))).toEqual([
      { kind: 'refund', amountCents: 300, reason: 'givenAway', lineIds: [first.id] },
      { kind: 'log', type: 'order.line_given_away' },
    ]);
  });

  it('becomes ready when the last preparing ticket loses its lines', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = apply(placeOrder([cervesa, slice], [line(cervesa), line(slice)]), {
      kind: 'markTicketReady',
      stationId: BAR,
    });
    const sliceLine = order.lines[1];
    if (sliceLine === undefined) throw new Error('line');
    const result = applyOrderCommand(
      order,
      { kind: 'removeLine', lineId: sliceLine.id, reason: 'cancelled' },
      context(),
    );
    expect(result.ok && result.value.order.status).toBe('ready');
    expect(result.ok && storedTickets(result.value.order)).toEqual([
      { stationId: BAR, status: 'ready', readyAt: LATER },
    ]);
    expect(result.ok && result.value.effects.at(-1)).toEqual({ kind: 'log', type: 'order.ready' });
  });

  it('needs a note for a give-away for another reason, and ignores giving away twice', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    const first = order.lines[0];
    if (first === undefined) throw new Error('line');
    expect(
      applyOrderCommand(order, { kind: 'giveAwayLine', lineId: first.id, reason: 'other' }, context()),
    ).toMatchObject({
      ok: false,
      error: { code: 'validation' },
    });
    const given = apply(order, { kind: 'giveAwayLine', lineId: first.id, reason: 'prize' });
    expect(orderMoney(given, [], []).dueCents).toBe(0);
    expect(applyOrderCommand(given, { kind: 'giveAwayLine', lineId: first.id, reason: 'prize' }, context())).toEqual({
      ok: true,
      value: { order: given, effects: [] },
    });
  });

  it('refuses removing a line twice, or a line of another order', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    const first = order.lines[0];
    if (first === undefined) throw new Error('line');
    const removed = apply(order, { kind: 'removeLine', lineId: first.id, reason: 'other', note: 'Repetida' });
    expect(applyOrderCommand(removed, { kind: 'removeLine', lineId: first.id, reason: 'other' }, context()).ok).toBe(
      false,
    );
    expect(applyOrderCommand(order, { kind: 'removeLine', lineId: id('line'), reason: 'other' }, context()).ok).toBe(
      false,
    );
    expect(
      applyOrderCommand(order, { kind: 'removeLine', lineId: first.id, reason: 'other' }, context(system)),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('cancels an order once every line is removed, whatever its handover', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)]);
    const [first, second] = order.lines;
    if (first === undefined || second === undefined) throw new Error('lines');
    const one = apply(order, { kind: 'removeLine', lineId: first.id, reason: 'cancelled' });
    expect(one.status).toBe('placed');
    const result = applyOrderCommand(one, { kind: 'removeLine', lineId: second.id, reason: 'other' }, context());
    expect(result.ok && result.value.order).toMatchObject({
      status: 'cancelled',
      closedAt: LATER,
      cancellation: { kind: 'allLinesRemoved', by: 'member', memberId: MEMBER },
      version: order.version + 2,
    });
    expect(result.ok && result.value.effects).toEqual([
      { kind: 'restoreStock', items: [{ menuEntryId: slice.id, quantity: 1 }] },
      { kind: 'log', type: 'order.line_removed' },
      { kind: 'cancelPendingPayments' },
      { kind: 'log', type: 'order.cancelled' },
    ]);

    for (const handover of [{ kind: 'onTheSpot' }, { kind: 'pickup' }] as const) {
      const single = placeOrder([cervesa], [line(cervesa)], { handover, stationsDoneAtOnce: [] });
      const [only] = single.lines;
      if (only === undefined) throw new Error('line');
      const removed = apply(single, { kind: 'removeLine', lineId: only.id, reason: 'cancelled' });
      expect(removed).toMatchObject({ status: 'cancelled', cancellation: { kind: 'allLinesRemoved' } });
      expect(removed).not.toHaveProperty('handedOverAt');
    }
  });

  it('refunds what was paid when the ID check empties the order', () => {
    const cervesa = beer();
    const order = apply(placeOrder([cervesa], [line(cervesa, 2)]), { kind: 'markTicketReady', stationId: BAR });
    const [beerLine] = order.lines;
    if (beerLine === undefined) throw new Error('line');
    const paid = [payment(600, 'cash')];
    const ctx = context(memberActor, paid);
    const result = applyOrderCommand(order, { kind: 'removeLine', lineId: beerLine.id, reason: 'idCheckFailed' }, ctx);
    expect(result.ok && result.value.order.status).toBe('cancelled');
    expect(result.ok && result.value.effects).toContainEqual({
      kind: 'refund',
      amountCents: 600,
      reason: 'idCheckFailed',
      lineIds: [beerLine.id],
    });
    if (!result.ok) return;
    expect(orderMoney(result.value.order, paid, []).dueCents).toBe(0);
  });

  it('keeps an order whose other lines were given away, since they still count', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa), line(cervesa)]);
    const [first, second] = order.lines;
    if (first === undefined || second === undefined) throw new Error('lines');
    const given = apply(order, { kind: 'giveAwayLine', lineId: first.id, reason: 'prize' });
    const removed = apply(given, { kind: 'removeLine', lineId: second.id, reason: 'cancelled' });
    expect(removed.status).toBe('placed');
    expect(removed).not.toHaveProperty('cancellation');
  });
});

describe('handing over on payment, and bar views', () => {
  it('hands over a taken delivery when a payment settles it', () => {
    const cervesa = beer();
    const delivery = placeOrder([cervesa], [line(cervesa)], {
      handover: { kind: 'delivery', destination: { kind: 'place', place: 'x' } },
    });
    const ready = apply(delivery, { kind: 'markTicketReady', stationId: BAR });
    const order = apply(ready, { kind: 'take', memberId: MEMBER });
    expect(handsOverOnPayment(order, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(true);
    expect(handsOverOnPayment(order, { paymentState: 'unpaid' }, { paymentState: 'partlyPaid' })).toBe(false);
    // Nobody carries it.
    expect(handsOverOnPayment(ready, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(false);
    expect(
      handsOverOnPayment(
        { ...order, handover: { kind: 'pickup' } },
        { paymentState: 'unpaid' },
        { paymentState: 'paid' },
      ),
    ).toBe(false);
  });

  it('counts the units still to prepare at a station', () => {
    const cervesa = beer();
    const slice = pizza();
    const one = placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)]);
    const two = placeOrder([cervesa], [line(cervesa, 3)]);
    const ready = apply(placeOrder([cervesa], [line(cervesa, 5)]), { kind: 'markTicketReady', stationId: BAR });
    const counts = allDayCounts([one, two, ready], BAR);
    expect([...counts.values()]).toEqual([{ name: 'Cervesa', quantity: 5 }]);
    expect([...allDayCounts([one], KITCHEN).values()]).toEqual([{ name: 'Tall de pizza', quantity: 1 }]);
  });
});
