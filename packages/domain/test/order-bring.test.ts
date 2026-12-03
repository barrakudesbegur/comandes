import { describe, expect, it } from 'vitest';

import {
  actionForOrderCommand,
  applyOrderCommand,
  broughtAfterWaiting,
  checkOrderActor,
  type CommandContext,
  ENTRY_AUDIENCES,
  lineStage,
  type Order,
  type OrderActor,
  type OrderCommand,
  type OrderEffect,
  PICKUP_WAIT_BEFORE_BRINGING_MS,
  pickupWaitingSince,
  type Timestamp,
  waitingPickups,
} from '../src/index.ts';
import {
  BAR,
  beer,
  id,
  KITCHEN,
  LATER,
  line,
  MEMBER,
  NOW,
  OTHER_MEMBER,
  pizza,
  placeOrder,
  table,
} from './fixtures.ts';

/** A pickup can be brought (ADR 0014): it becomes a delivery, keeping its number, payment choice, lines and marks. */

const anna: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false };
const B3 = { kind: 'table', tableId: table('b3b3b'), tableLabel: 'B3' } as const;
const BAR_STOOL = { kind: 'place', place: 'A la barra del fons' } as const;
const CUSTOMER = id('customer');

function context(now: Timestamp = LATER, actor: OrderActor = anna): CommandContext {
  return { now, actor, payments: [], refunds: [] };
}

function run(order: Order, command: OrderCommand, ctx: CommandContext = context()) {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

function logs(effects: readonly OrderEffect[]): string[] {
  return effects.flatMap((effect) => (effect.kind === 'log' ? [effect.type] : []));
}

function minutesAfter(at: Timestamp, minutes: number): Timestamp {
  return new Date(Date.parse(at) + minutes * 60_000).toISOString();
}

const cervesa = beer();
const slice = pizza();

/** A pickup of a beer (the bar) and a pizza (the kitchen), with where the customer will be when it says so. */
function pickup(destination?: typeof B3 | typeof BAR_STOOL): Order {
  return placeOrder([cervesa, slice], [line(cervesa), line(slice)], {
    channel: 'customer',
    paymentChoice: 'atHandover',
    customerId: CUSTOMER,
    handover: destination === undefined ? { kind: 'pickup' } : { kind: 'pickup', destination },
  });
}

describe('a pickup with a location', () => {
  it('keeps where the customer will be, and is still a pickup', () => {
    const order = pickup(B3);
    expect(order.handover).toEqual({ kind: 'pickup', destination: B3 });
    expect(order.number).toBeUndefined(); // The API gives the number (`assignNumber`).
    expect(order.status).toBe('placed');
  });
});

describe('bringing a pickup', () => {
  it('turns it into a delivery to its own location, with who and when, and nothing else moves', () => {
    const order = pickup(B3);
    const brought = run(order, { kind: 'bring', memberId: MEMBER });
    expect(brought.order.handover).toEqual({
      kind: 'delivery',
      destination: B3,
      fromPickup: { memberId: MEMBER, at: LATER },
    });
    expect(logs(brought.effects)).toEqual(['order.handover_changed']);
    expect(brought.effects.some((effect) => effect.kind === 'assignNumber')).toBe(false);
    expect(brought.order.status).toBe('placed');
    expect(brought.order.paymentChoice).toBe('atHandover');
    expect(brought.order.lines).toEqual(order.lines);
    expect(brought.order.version).toBe(order.version + 1);
  });

  it('works straight away, before anything is ready, and the take follows once it is', () => {
    const brought = run(pickup(B3), { kind: 'bring', memberId: MEMBER, take: true });
    // Nothing ready: only switched, nobody carries anything yet.
    expect(logs(brought.effects)).toEqual(['order.handover_changed']);
    expect(brought.order.taken).toBeUndefined();
    const bar = run(brought.order, { kind: 'markTicketReady', stationId: BAR }).order;
    const taken = run(bar, { kind: 'take', memberId: MEMBER });
    expect(logs(taken.effects)).toEqual(['order.taken']);
  });

  it('after it waited ready, takes what’s ready in the same step when asked', () => {
    const bar = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    const brought = run(bar, { kind: 'bring', memberId: MEMBER, take: true });
    expect(logs(brought.effects)).toEqual(['order.handover_changed', 'order.taken']);
    expect(brought.order.lines.map((each) => lineStage(brought.order, each))).toEqual(['taken', 'preparing']);
    expect(brought.order.taken).toEqual({ memberId: MEMBER, at: LATER });
  });

  it('works on a ready order, which stays ready', () => {
    let order = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    order = run(order, { kind: 'markTicketReady', stationId: KITCHEN }, context(NOW)).order;
    expect(order.status).toBe('ready');
    const brought = run(order, { kind: 'bring', memberId: MEMBER });
    expect(brought.order.status).toBe('ready');
    expect(brought.order.readyAt).toBe(NOW);
  });

  it('goes where the member says when the pickup had no location, or replaces it', () => {
    expect(run(pickup(), { kind: 'bring', memberId: MEMBER, destination: BAR_STOOL }).order.handover).toMatchObject({
      kind: 'delivery',
      destination: BAR_STOOL,
    });
    expect(run(pickup(B3), { kind: 'bring', memberId: MEMBER, destination: BAR_STOOL }).order.handover).toMatchObject({
      destination: BAR_STOOL,
    });
  });

  it('refuses a pickup with nowhere to go', () => {
    const result = applyOrderCommand(pickup(), { kind: 'bring', memberId: MEMBER }, context());
    expect(result).toEqual({
      ok: false,
      error: { code: 'validation', issues: [{ path: ['destination'], message: expect.any(String) as string }] },
    });
  });

  it('is a no-op once brought, whoever asks again', () => {
    const brought = run(pickup(B3), { kind: 'bring', memberId: MEMBER }).order;
    const again = run(brought, { kind: 'bring', memberId: OTHER_MEMBER, take: true }, context(minutesAfter(LATER, 1)));
    expect(again.effects).toEqual([]);
    expect(again.order).toBe(brought);
  });

  it('refuses a delivery placed as one, an order on the spot, and a closed order', () => {
    const delivery = placeOrder([cervesa], [line(cervesa)], { handover: { kind: 'delivery', destination: B3 } });
    const onTheSpot = placeOrder([cervesa], [line(cervesa)], { handover: { kind: 'onTheSpot' } });
    const handedOver = run(run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }).order, {
      kind: 'markTicketReady',
      stationId: KITCHEN,
    }).order;
    const closed = run(handedOver, { kind: 'handOver' }).order;
    for (const order of [delivery, onTheSpot, closed]) {
      const result = applyOrderCommand(order, { kind: 'bring', memberId: MEMBER }, context());
      expect(result.ok ? undefined : result.error.code).toBe('invalidTransition');
    }
  });

  it('is everyday work for any member, as taking is, and never a customer’s', () => {
    const order = pickup(B3);
    const command: OrderCommand = { kind: 'bring', memberId: MEMBER };
    const money = { payments: [], refunds: [] };
    expect(actionForOrderCommand(order, command, money)).toBe('order.bring');
    expect(checkOrderActor(order, command, anna, money)).toEqual({ ok: true, value: 'member' });
    expect(checkOrderActor(order, command, { kind: 'customer', customerId: CUSTOMER }, money).ok).toBe(false);
  });

  it('reaches members, the customer, webhooks as order.updated, and the ready board', () => {
    expect(ENTRY_AUDIENCES['order.handover_changed']).toEqual({
      members: true,
      customer: true,
      public: true,
      webhook: 'order.updated',
    });
  });
});

describe('«No t’hem vist»', () => {
  it('when something waited ready a minute or more before it was brought', () => {
    const bar = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    expect(
      broughtAfterWaiting(run(bar, { kind: 'bring', memberId: MEMBER }, context(minutesAfter(NOW, 5))).order),
    ).toBe(true);
    expect(broughtAfterWaiting(run(bar, { kind: 'bring', memberId: MEMBER }, context(NOW)).order)).toBe(false);
  });

  it('not when brought straight away, nor when it was never a pickup', () => {
    expect(broughtAfterWaiting(run(pickup(B3), { kind: 'bring', memberId: MEMBER }).order)).toBe(false);
    expect(broughtAfterWaiting(pickup(B3))).toBe(false);
  });

  it('not for a part the customer did collect', () => {
    const bar = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    const collected = run(bar, { kind: 'handOver' }, context(minutesAfter(NOW, 1))).order;
    const brought = run(collected, { kind: 'bring', memberId: MEMBER }, context(minutesAfter(NOW, 10))).order;
    expect(broughtAfterWaiting(brought)).toBe(false);
  });
});

describe('waiting pickups', () => {
  it('waits about five minutes before asking members to bring one', () => {
    expect(PICKUP_WAIT_BEFORE_BRINGING_MS).toBe(5 * 60 * 1000);
  });

  it('counts from the first part that got ready, and only while something waits to be collected', () => {
    const order = pickup(B3);
    expect(pickupWaitingSince(order)).toBeUndefined();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    const both = run(bar, { kind: 'markTicketReady', stationId: KITCHEN }, context(LATER)).order;
    expect(pickupWaitingSince(both)).toBe(NOW);
    const collected = run(both, { kind: 'handOver' }, context(LATER)).order;
    expect(pickupWaitingSince(collected)).toBeUndefined();
  });

  it('lists pickups that waited long enough, longest first, with or without a location', () => {
    const early = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    const later = run(pickup(), { kind: 'markTicketReady', stationId: BAR }, context(minutesAfter(NOW, 2))).order;
    const fresh = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(minutesAfter(NOW, 6))).order;
    const notReady = pickup(B3);
    const delivery = run(
      placeOrder([cervesa], [line(cervesa)], { handover: { kind: 'delivery', destination: B3 } }),
      { kind: 'markTicketReady', stationId: BAR },
      context(NOW),
    ).order;
    const now = minutesAfter(NOW, 7);
    expect(waitingPickups([fresh, later, notReady, delivery, early], now)).toEqual([early, later]);
    // Exactly at the threshold counts.
    expect(waitingPickups([early], minutesAfter(NOW, 5))).toEqual([early]);
    expect(waitingPickups([early], minutesAfter(NOW, 4))).toEqual([]);
  });

  it('a brought pickup is a delivery, so it no longer waits', () => {
    const bar = run(pickup(B3), { kind: 'markTicketReady', stationId: BAR }, context(NOW)).order;
    const brought = run(bar, { kind: 'bring', memberId: MEMBER }, context(minutesAfter(NOW, 6))).order;
    expect(waitingPickups([brought], minutesAfter(NOW, 10))).toEqual([]);
  });
});
