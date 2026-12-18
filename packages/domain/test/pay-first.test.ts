import { describe, expect, it } from 'vitest';

import {
  actionForOrderCommand,
  allDayCounts,
  applyOrderCommand,
  asksCashAmount,
  cents,
  changeToBring,
  checkOrderActor,
  collectorOf,
  type CommandContext,
  DEFAULT_PAY_FIRST,
  ENTRY_AUDIENCES,
  holdReminderAt,
  isOnHold,
  likelyCash,
  type Order,
  type OrderActor,
  type OrderCommand,
  type OrderEffect,
  type PaymentRecord,
  queuedSince,
  releasesOnPayment,
  startsOnHold,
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
  payment,
  pizza,
  placeOrder,
  table,
} from './fixtures.ts';

/** Collecting before preparing (ADR 0018), paying later, and how the customer says they'll pay. */

const anna: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false };
const system: OrderActor = { kind: 'system' };
const CUSTOMER = id('customer');
const laia: OrderActor = { kind: 'customer', customerId: CUSTOMER };
const B3 = { kind: 'table', tableId: table('b3b3b'), tableLabel: 'B3' } as const;

const cervesa = beer();
const slice = pizza();

function context(actor: OrderActor = anna, payments: readonly PaymentRecord[] = []): CommandContext {
  return { now: LATER, actor, payments, refunds: [] };
}

function run(order: Order, command: OrderCommand, ctx: CommandContext = context()) {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

function logs(effects: readonly OrderEffect[]): string[] {
  return effects.flatMap((effect) => (effect.kind === 'log' ? [effect.type] : []));
}

/** Two beers (6 €) and a slice (2,50 €) to table B3. */
function delivery(options: Parameters<typeof placeOrder>[2] = {}): Order {
  return placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)], {
    channel: 'customer',
    paymentChoice: 'atHandover',
    customerId: CUSTOMER,
    handover: { kind: 'delivery', destination: B3 },
    ...options,
  });
}

describe('which orders start on hold', () => {
  it('above what the event lets a customer owe, 50 € by default', () => {
    expect(startsOnHold(DEFAULT_PAY_FIRST, { totalCents: cents(5000), openUnpaidBalances: [] })).toBe(false);
    expect(startsOnHold(DEFAULT_PAY_FIRST, { totalCents: cents(5001), openUnpaidBalances: [] })).toBe(true);
  });

  it('a big order split into small ones waits too', () => {
    const openUnpaidBalances = [cents(3000), cents(1500)];
    expect(startsOnHold(DEFAULT_PAY_FIRST, { totalCents: cents(500), openUnpaidBalances })).toBe(false);
    expect(startsOnHold(DEFAULT_PAY_FIRST, { totalCents: cents(501), openUnpaidBalances })).toBe(true);
  });

  it('none, or every one that costs something', () => {
    const never = { mode: 'never', aboveCents: cents(3000) } as const;
    const always = { mode: 'always', aboveCents: cents(3000) } as const;
    expect(startsOnHold(never, { totalCents: cents(90_000), openUnpaidBalances: [] })).toBe(false);
    expect(startsOnHold(always, { totalCents: cents(1), openUnpaidBalances: [] })).toBe(true);
    expect(startsOnHold(always, { totalCents: cents(0), openUnpaidBalances: [] })).toBe(false);
  });
});

describe('an order on hold', () => {
  it('is placed, and in no count until it’s let through', () => {
    const order = delivery({ onHold: true });
    expect(order).toMatchObject({ status: 'placed', hold: { at: NOW } });
    expect(isOnHold(order)).toBe(true);
    expect(allDayCounts([order], BAR).size).toBe(0);
    const { order: released, effects } = run(order, { kind: 'release' });
    expect(released.hold).toBeUndefined();
    expect(logs(effects)).toEqual(['order.released']);
    expect([...allDayCounts([released], BAR).values()]).toEqual([{ name: 'Cervesa', quantity: 2 }]);
  });

  it('queues from when it was let through, not from when it was placed', () => {
    const order = delivery({ onHold: true });
    expect(queuedSince(order)).toBe(NOW);
    expect(queuedSince(run(order, { kind: 'release' }).order)).toBe(LATER);
  });

  it('undone straight away, keeps its place in the queue', () => {
    const held = run(delivery(), { kind: 'hold' }, { ...context(), now: NOW }).order;
    const soon = new Date(Date.parse(NOW) + 20_000).toISOString();
    const undone = run(held, { kind: 'release' }, { ...context(), now: soon }).order;
    expect(undone.releasedAt).toBeUndefined();
    expect(queuedSince(undone)).toBe(NOW);
    // Paid as soon, it's let through all the same, whoever took the money: the customer sees it paid.
    expect(run(held, { kind: 'release', paid: true }, { ...context(), now: soon }).order.releasedAt).toBe(soon);
    expect(run(held, { kind: 'release' }, { ...context(system), now: soon }).order.releasedAt).toBe(soon);
  });

  it('is never one with nothing to prepare, nor one paid now', () => {
    expect(delivery({ onHold: true, nonPreparingStations: [BAR, KITCHEN] }).hold).toBeUndefined();
    expect(delivery({ onHold: true, paymentChoice: 'payNow' }).hold).toBeUndefined();
  });

  it('is let through by the payment that settles it', () => {
    const order = delivery({ onHold: true });
    expect(releasesOnPayment(order, { balanceCents: cents(100) })).toBe(false);
    expect(releasesOnPayment(order, { balanceCents: cents(0) })).toBe(true);
    expect(releasesOnPayment(delivery(), { balanceCents: cents(0) })).toBe(false);
    expect(run(order, { kind: 'release' }, context(system)).order.releasedAt).toBe(LATER);
  });

  it('is let through when what it owed is given away', () => {
    const order = placeOrder([cervesa], [line(cervesa)], {
      channel: 'customer',
      paymentChoice: 'atHandover',
      customerId: CUSTOMER,
      onHold: true,
    });
    const lineId = order.lines[0]?.id;
    if (lineId === undefined) throw new Error('No line');
    const { order: given, effects } = run(order, { kind: 'giveAwayLine', lineId, reason: 'customer' });
    expect(given.hold).toBeUndefined();
    expect(logs(effects)).toEqual(['order.line_given_away', 'order.released']);
  });

  it('can’t be made, nor taken: a «Llest» sent before the hold is refused', () => {
    const order = delivery({ onHold: true });
    expect(applyOrderCommand(order, { kind: 'markTicketReady', stationId: BAR }, context())).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition', command: 'markTicketReady' },
    });
    const ready = run(delivery(), { kind: 'markTicketReady', stationId: BAR }).order;
    const held = run(ready, { kind: 'hold' }).order;
    expect(applyOrderCommand(held, { kind: 'take', memberId: MEMBER }, context()).ok).toBe(false);
  });

  it('ends when what’s left is handed over anyway, by whoever collects it', () => {
    const order = delivery({ onHold: true });
    const { order: all } = run(order, { kind: 'handOver', lineIds: order.lines.map((line) => line.id) });
    expect(all).toMatchObject({ status: 'handedOver' });
    expect(all.hold).toBeUndefined();
  });

  it('keeps nothing of it once it’s cancelled or closed', () => {
    const order = delivery({ onHold: true });
    expect(run(order, { kind: 'reject', reason: 'No t’hem trobat' }).order.hold).toBeUndefined();
    expect(run(order, { kind: 'autoClose' }, context(system)).order.hold).toBeUndefined();
  });
});

describe('«Cobrar abans», by a member', () => {
  it('puts an unpaid order on hold, with who did it', () => {
    const { order, effects } = run(delivery(), { kind: 'hold' });
    expect(order.hold).toEqual({ at: LATER, memberId: MEMBER });
    expect(logs(effects)).toEqual(['order.held']);
    expect(run(order, { kind: 'hold' }).effects).toEqual([]);
  });

  it('works again after it was let through', () => {
    const released = run(delivery({ onHold: true }), { kind: 'release' }).order;
    expect(isOnHold(run(released, { kind: 'hold' }).order)).toBe(true);
  });

  it('is refused when it’s paid, ready, or on the spot', () => {
    const order = delivery();
    const paid = applyOrderCommand(order, { kind: 'hold' }, context(anna, [payment(850)]));
    expect(paid).toMatchObject({ ok: false, error: { code: 'invalidTransition' } });
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const ready = run(bar, { kind: 'markTicketReady', stationId: KITCHEN }).order;
    expect(applyOrderCommand(ready, { kind: 'hold' }, context()).ok).toBe(false);
    const here = placeOrder([cervesa], [line(cervesa)], { handover: { kind: 'onTheSpot' }, stationsDoneAtOnce: [] });
    expect(applyOrderCommand(here, { kind: 'hold' }, context()).ok).toBe(false);
  });

  it('is everyday work, and letting it through too; never the customer’s', () => {
    const order = delivery({ onHold: true });
    const money = { payments: [], refunds: [] };
    expect(checkOrderActor(order, { kind: 'release' }, anna, money).ok).toBe(true);
    expect(checkOrderActor(order, { kind: 'release' }, laia, money).ok).toBe(false);
    expect(checkOrderActor(order, { kind: 'hold' }, laia, money).ok).toBe(false);
    expect(actionForOrderCommand(order, { kind: 'hold' }, money)).toBe('order.hold');
    expect(actionForOrderCommand(order, { kind: 'release' }, money)).toBe('order.release');
  });

  it('tells the customer and the webhooks', () => {
    for (const type of ['order.held', 'order.released'] as const) {
      expect(ENTRY_AUDIENCES[type]).toEqual({ members: true, customer: true, public: true, webhook: 'order.updated' });
    }
  });
});

describe('«Hi vaig» and the reminder', () => {
  const minutes = (count: number) => new Date(Date.parse(NOW) + count * 60_000).toISOString();
  const at = (now: string, actor: OrderActor = anna): CommandContext => ({ now, actor, payments: [], refunds: [] });

  it('says who goes, for five minutes; another member takes over', () => {
    const order = run(delivery({ onHold: true }), { kind: 'goCollect', memberId: MEMBER }, at(minutes(1))).order;
    expect(collectorOf(order, minutes(5))).toEqual({ memberId: MEMBER, at: minutes(1) });
    expect(collectorOf(order, minutes(6))).toBeUndefined();
    expect(run(order, { kind: 'goCollect', memberId: MEMBER }, at(minutes(2))).effects).toEqual([]);
    const other = run(order, { kind: 'goCollect', memberId: OTHER_MEMBER }, at(minutes(2)));
    expect(collectorOf(other.order, minutes(3))?.memberId).toBe(OTHER_MEMBER);
    expect(logs(other.effects)).toEqual(['order.hold_claimed']);
    expect(applyOrderCommand(delivery(), { kind: 'goCollect', memberId: MEMBER }, context()).ok).toBe(false);
  });

  it('tells the floor again once, four minutes on, or when who was going lapsed', () => {
    const order = delivery({ onHold: true });
    expect(holdReminderAt(order)).toBe(minutes(4));
    expect(run(order, { kind: 'remindHold' }, at(minutes(3), system)).effects).toEqual([]);
    const reminded = run(order, { kind: 'remindHold' }, at(minutes(4), system));
    expect(logs(reminded.effects)).toEqual(['order.hold_reminded']);
    expect(holdReminderAt(reminded.order)).toBeUndefined();
    const going = run(order, { kind: 'goCollect', memberId: MEMBER }, at(minutes(3))).order;
    expect(holdReminderAt(going)).toBe(minutes(8));
  });

  it('never for a pickup with no location, nor once it’s let through', () => {
    expect(holdReminderAt(delivery({ onHold: true, handover: { kind: 'pickup' } }))).toBeUndefined();
    expect(holdReminderAt(run(delivery({ onHold: true }), { kind: 'release' }).order)).toBeUndefined();
  });
});

describe('paying at handover instead of now', () => {
  const waiting = () => delivery({ paymentChoice: 'payNow' });

  it('places the order, with its number, and gives up the open try', () => {
    const { order, effects } = run(waiting(), { kind: 'payAtHandover', onHold: false }, context(laia));
    expect(order).toMatchObject({ status: 'placed', paymentChoice: 'atHandover', placedAt: LATER });
    expect(order.expiresAt).toBeUndefined();
    expect(order.hold).toBeUndefined();
    expect(effects).toEqual([
      { kind: 'cancelPendingPayments' },
      { kind: 'assignNumber' },
      { kind: 'log', type: 'order.placed' },
    ]);
  });

  it('keeps how they’ll pay, and waits on hold when the event says so', () => {
    const handoverPayment = { method: 'cash', cashCents: cents(2000) } as const;
    const { order } = run(waiting(), { kind: 'payAtHandover', onHold: true, handoverPayment }, context(laia));
    expect(order).toMatchObject({ handoverPayment, hold: { at: LATER } });
  });

  it('changes nothing asked twice, or once it was paid', () => {
    const { order } = run(waiting(), { kind: 'payAtHandover', onHold: false }, context(laia));
    expect(run(order, { kind: 'payAtHandover', onHold: true }, context(laia))).toEqual({ order, effects: [] });
    const paid = run(waiting(), { kind: 'settlePayment' }, context(system)).order;
    expect(run(paid, { kind: 'payAtHandover', onHold: false }, context(laia)).order.paymentChoice).toBe('payNow');
  });

  it('is refused once it expired, and only the customer’s to ask', () => {
    const expired = run(waiting(), { kind: 'expire' }, context(system)).order;
    expect(applyOrderCommand(expired, { kind: 'payAtHandover', onHold: false }, context(laia))).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition', orderStatus: 'expired' },
    });
    const money = { payments: [], refunds: [] };
    expect(checkOrderActor(waiting(), { kind: 'payAtHandover', onHold: false }, laia, money).ok).toBe(true);
    expect(checkOrderActor(waiting(), { kind: 'payAtHandover', onHold: false }, anna, money).ok).toBe(false);
  });
});

describe('how they’ll pay at handover', () => {
  it('can be said, changed and taken back while it’s open', () => {
    const said = run(delivery(), { kind: 'setHandoverPayment', handoverPayment: { method: 'card' } }, context(laia));
    expect(said.order.handoverPayment).toEqual({ method: 'card' });
    expect(logs(said.effects)).toEqual(['order.handover_payment_changed']);
    const again = { kind: 'setHandoverPayment', handoverPayment: { method: 'card' } } as const;
    expect(run(said.order, again, context(laia)).effects).toEqual([]);
    expect(run(said.order, { kind: 'setHandoverPayment' }, context(laia)).order.handoverPayment).toBeUndefined();
  });

  it('means nothing on an order paid now', () => {
    const paid = run(delivery({ paymentChoice: 'payNow' }), { kind: 'settlePayment' }, context(system)).order;
    const command = { kind: 'setHandoverPayment', handoverPayment: { method: 'card' } } as const;
    expect(applyOrderCommand(paid, command, context(laia)).ok).toBe(false);
  });

  it('offers the notes they’d likely pay with', () => {
    expect(likelyCash(cents(750))).toEqual([1000, 2000, 5000]);
    expect(likelyCash(cents(1350))).toEqual([2000, 5000]);
    expect(likelyCash(cents(2000))).toEqual([3000, 4000, 5000]);
    expect(likelyCash(cents(2200))).toEqual([3000, 4000, 5000]);
    expect(likelyCash(cents(3000))).toEqual([4000, 5000]);
    expect(likelyCash(cents(5200))).toEqual([6000, 7000, 10_000]);
    expect(likelyCash(cents(10_000))).toEqual([]);
  });

  it('gives the change to bring', () => {
    expect(changeToBring({ method: 'cash', cashCents: cents(2000) }, cents(1350))).toBe(650);
    expect(changeToBring({ method: 'cash', cashCents: cents(1350) }, cents(1350))).toBe(0);
    expect(changeToBring({ method: 'cash', cashCents: cents(1000) }, cents(1350))).toBeUndefined();
    expect(changeToBring({ method: 'cash' }, cents(1350))).toBeUndefined();
    expect(changeToBring({ method: 'card' }, cents(1350))).toBeUndefined();
    expect(changeToBring(undefined, cents(1350))).toBeUndefined();
  });

  it('asks what cash they’ll hand over where the event says: in the cart too, only once ordered, or never', () => {
    expect(asksCashAmount('always', 'beforeOrdering')).toBe(true);
    expect(asksCashAmount('always', 'afterOrdering')).toBe(true);
    expect(asksCashAmount('afterOrdering', 'beforeOrdering')).toBe(false);
    expect(asksCashAmount('afterOrdering', 'afterOrdering')).toBe(true);
    expect(asksCashAmount('never', 'beforeOrdering')).toBe(false);
    expect(asksCashAmount('never', 'afterOrdering')).toBe(false);
  });
});

describe('«Canviar destí»', () => {
  const C4 = { kind: 'table', tableId: table('c4c4c'), tableLabel: 'C4' } as const;

  it('moves a delivery to another table, and only once', () => {
    const { order, effects } = run(delivery(), {
      kind: 'changeHandover',
      handover: { kind: 'delivery', destination: C4 },
    });
    expect(order.handover).toEqual({ kind: 'delivery', destination: C4 });
    expect(logs(effects)).toEqual(['order.handover_changed']);
    const again = { kind: 'changeHandover', handover: { kind: 'delivery', destination: C4 } } as const;
    expect(run(order, again).effects).toEqual([]);
  });

  it('brings a pickup to a table, and lets a delivery be collected', () => {
    const pickup = delivery({ handover: { kind: 'pickup' } });
    const seated = run(pickup, { kind: 'changeHandover', handover: { kind: 'delivery', destination: C4 } }).order;
    expect(seated.handover).toEqual({ kind: 'delivery', destination: C4 });

    const bar = run(delivery(), { kind: 'markTicketReady', stationId: BAR }).order;
    const taken = run(bar, { kind: 'take', memberId: MEMBER }).order;
    expect(taken.taken).toBeDefined();
    const collected = run(taken, { kind: 'changeHandover', handover: { kind: 'pickup' } }).order;
    expect(collected.handover).toEqual({ kind: 'pickup' });
    expect(collected.taken).toBeUndefined();
  });

  it('is refused on the spot, and once it’s handed over', () => {
    const here = placeOrder([cervesa], [line(cervesa)], { handover: { kind: 'onTheSpot' }, stationsDoneAtOnce: [] });
    const command = { kind: 'changeHandover', handover: { kind: 'pickup' } } as const;
    expect(applyOrderCommand(here, command, context()).ok).toBe(false);
    const done = run(delivery(), { kind: 'autoClose' }, context(system)).order;
    expect(applyOrderCommand(done, command, context()).ok).toBe(false);
  });
});
