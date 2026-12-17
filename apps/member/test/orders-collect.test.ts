import { describe, expect, it } from 'vitest';

import { cents, formatEur, isOnHold } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { groupOrders, type GroupNames } from '../src/features/orders/arrange.ts';
import { goingTo, pushedFirst } from '../src/features/orders/collect.ts';
import {
  assignments,
  at,
  BAR,
  fixtureId,
  LAIA,
  makeOrder,
  MARC,
  orders,
  PAU,
  roster,
  T0,
  table,
  unpaidOrders,
} from '../src/features/orders/dev/fixtures.ts';
import { nowSentence, orderNow, type NowNames } from '../src/features/orders/find.ts';
import { historyLabel } from '../src/features/orders/history.ts';
import {
  badgeCounts,
  canChangeHandover,
  canHold,
  collectBoard,
  collectSpot,
  deliveryBoard,
  isReadyDelivery,
  linesToGiveOnCollect,
  optimisticBring,
  optimisticChangeHandover,
  optimisticGoCollect,
  optimisticHold,
  optimisticRelease,
  optimisticTake,
  pickupsToBring,
  waitsToBeCollected,
} from '../src/features/orders/model.ts';
import { orderPaying, payingText, saidTender } from '../src/features/orders/paying.ts';
import { s } from '../src/features/orders/strings.ts';
import { tableSummaries } from '../src/features/orders/tables.ts';
import { applyGiveAway, applyPayment } from '../src/features/selling/charge/order-patch.ts';
import { isStaleNotice, needsAttention } from '../src/platform/notice-rules.ts';

/** Collecting before preparing (ADR 0018) on a phone: who's to collect, the words, and what each change does. */

const held = unpaidOrders();
const assigned = assignments().assignments;
const minute = (count: number): number => T0 + count * 60_000;
const NOW = minute(12);
const AT = new Date(NOW).toISOString();
const names: NowNames = {
  station: (id) => (id === BAR ? 'Barra' : undefined),
  member: (id) => roster.find((member) => member.id === id)?.shortName,
};

function byNumber(number: number): Order {
  const found = held.find((order) => order.number === number);
  if (found === undefined) throw new Error(`No fixture order ${String(number)}`);
  return found;
}

/** 37: held by the rule at 21:07, table 10 (Laia's), 50 € in cash, its «Fruits secs» ready (as a bingo card is). 38: held by Pau, Marc going since 21:11. */
const byRule = byNumber(37);
const marcGoes = byNumber(38);
/** 39: unpaid and being prepared, it'll be by card. */
const byCard = byNumber(39);

describe('«Cobrar abans de preparar»: the board', () => {
  it('puts what I go for first, then what nobody does, then the others’', () => {
    const board = collectBoard(held, LAIA, assigned, NOW);
    expect(board.going).toEqual([]);
    expect(board.waiting.map((order) => order.number)).toEqual([37]);
    expect(board.taken.map((order) => order.number)).toEqual([38]);
    expect(board.announced).toBe(1);

    const mine = optimisticGoCollect(byRule, LAIA, AT);
    const after = collectBoard([mine, marcGoes, byCard], LAIA, assigned, NOW);
    expect(after.going.map((order) => order.number)).toEqual([37]);
    expect(after.waiting).toEqual([]);
  });

  it('puts my tables before the others, however long they wait', () => {
    const elsewhere = makeOrder({
      n: 60,
      number: 60,
      status: 'placed',
      where: { table: table(4), label: '4' },
      minutes: 1,
      hold: { minutes: 1 },
      lines: [{ entry: 'Cervesa', qty: 20 }],
    });
    const numbers = collectBoard([elsewhere, byRule], LAIA, assigned, NOW).waiting.map((order) => order.number);
    expect(numbers).toEqual([37, 60]);
    // Told to Marc, who has table 4, and not to Laia.
    expect(collectBoard([elsewhere], LAIA, assigned, NOW).announced).toBe(0);
    expect(collectBoard([elsewhere], MARC, assigned, NOW).announced).toBe(1);
  });

  it('gives an order back when who was going takes more than five minutes', () => {
    expect(collectBoard([marcGoes], LAIA, assigned, minute(15)).taken).toHaveLength(1);
    expect(collectBoard([marcGoes], LAIA, assigned, minute(16)).waiting).toHaveLength(1);
    expect(goingTo(marcGoes, LAIA, minute(12))).toEqual({ kind: 'other', memberId: MARC, since: at(11) });
    expect(goingTo(marcGoes, MARC, minute(12))).toEqual({ kind: 'me', since: at(11) });
    expect(goingTo(marcGoes, MARC, minute(16))).toEqual({ kind: 'nobody' });
  });

  it('leaves a pickup that doesn’t say where to the bar', () => {
    const atBar: Order = { ...byRule, handover: { kind: 'pickup' } };
    expect(collectSpot(atBar)).toBeUndefined();
    const board = collectBoard([atBar], LAIA, assigned, NOW);
    expect([...board.going, ...board.waiting, ...board.taken]).toEqual([]);
    const seated: Order = {
      ...byRule,
      handover: { kind: 'pickup', destination: { kind: 'place', place: 'Escenari' } },
    };
    expect(collectBoard([seated], LAIA, assigned, NOW).waiting).toHaveLength(1);
  });

  it('warns after four minutes with nobody going', () => {
    expect(waitsToBeCollected(byRule, minute(10))).toBe(false);
    expect(waitsToBeCollected(byRule, minute(11))).toBe(true);
    expect(waitsToBeCollected(marcGoes, minute(13))).toBe(false);
    expect(waitsToBeCollected(byCard, minute(60))).toBe(false);
  });

  it('counts in Per portar’s badge', () => {
    const open = orders().filter((order) => order.status === 'placed' || order.status === 'ready');
    const before = badgeCounts(open, LAIA, assigned, NOW).perPortar;
    expect(badgeCounts([...open, byRule, marcGoes], LAIA, assigned, NOW).perPortar).toBe(before + 1);
  });

  it('opens on the order a push named', () => {
    expect(pushedFirst([byRule, marcGoes], marcGoes.id)).toEqual([marcGoes, byRule]);
    expect(pushedFirst([byRule, marcGoes], undefined)).toEqual([byRule, marcGoes]);
  });
});

describe('what’s ready of an order on hold', () => {
  it('isn’t offered to carry: it goes with whoever collects', () => {
    expect(isReadyDelivery(byRule)).toBe(false);
    expect(isReadyDelivery(optimisticRelease(byRule, LAIA, AT))).toBe(true);
    const board = deliveryBoard([byRule], LAIA, assigned);
    expect([...board.mine, ...board.others, ...board.carrying]).toEqual([]);
    expect(s.collect.bring(linesToGiveOnCollect(byRule))).toBe('Porta-li: Fruits secs');
    expect(linesToGiveOnCollect(marcGoes)).toEqual([]);
    // Let through, it's carried like any other part.
    expect(linesToGiveOnCollect(optimisticRelease(byRule, LAIA, AT))).toEqual([]);
  });

  it('nor brought as a pickup nobody came for', () => {
    const pickup: Order = {
      ...byRule,
      handover: { kind: 'pickup', destination: { kind: 'table', tableId: table(10), tableLabel: '10' } },
    };
    expect(pickupsToBring([pickup], minute(30))).toEqual([]);
    expect(pickupsToBring([optimisticRelease(pickup, LAIA, AT)], minute(30))).toHaveLength(1);
  });

  it('stays mine when I had it in hand before it was held', () => {
    const carried = optimisticTake(optimisticRelease(byRule, LAIA, AT), LAIA, AT);
    const heldAgain = optimisticHold(carried, PAU, AT);
    expect(isOnHold(heldAgain)).toBe(true);
    expect(deliveryBoard([heldAgain], LAIA, assigned).carrying).toHaveLength(1);
  });
});

describe('the changes', () => {
  it('holds an unpaid order with something to prepare, and nothing else', () => {
    expect(canHold(byCard)).toBe(true);
    const next = optimisticHold(byCard, LAIA, AT);
    expect(next.hold).toEqual({ at: AT, memberId: LAIA });
    expect(next.version).toBe(byCard.version + 1);
    expect(canHold(next)).toBe(false);
    const paid = applyPayment(byCard, byCard.money.balanceCents);
    expect(canHold(paid)).toBe(false);
    expect(canHold({ ...byCard, handover: { kind: 'onTheSpot' } })).toBe(false);
    const ready = orders().find((order) => order.number === 19);
    if (ready === undefined) throw new Error('19');
    expect(canHold(ready)).toBe(false);
  });

  it('lets it through by hand, once it’s paid, or once what it owed is given away', () => {
    const released = optimisticRelease(byRule, LAIA, AT);
    expect(released.hold).toBeUndefined();
    expect(released.releasedAt).toBe(AT);
    expect(applyPayment(byRule, cents(1000)).hold).toBeDefined();
    expect(applyPayment(byRule, byRule.money.balanceCents).hold).toBeUndefined();
    expect(applyGiveAway(byRule, { reason: 'customer', memberId: LAIA, at: AT }).hold).toBeUndefined();
  });

  it('«Canviar destí»: to another table, or to the bar', () => {
    expect(canChangeHandover(byCard)).toBe(true);
    expect(canChangeHandover({ ...byCard, status: 'handedOver' })).toBe(false);
    expect(canChangeHandover({ ...byCard, handover: { kind: 'onTheSpot' } })).toBe(false);
    const destination = { kind: 'table', tableId: table(3), tableLabel: '3' } as const;
    const moved = optimisticChangeHandover(byCard, { kind: 'delivery', destination }, LAIA, AT);
    expect(moved.handover).toEqual({ kind: 'delivery', destination });
    const collected = optimisticChangeHandover(byCard, { kind: 'pickup' }, LAIA, AT);
    expect(collected.handover).toEqual({ kind: 'pickup' });
  });
});

describe('how they’ll pay', () => {
  it('reads with the change to bring', () => {
    expect(byRule.money.balanceCents).toBe(4300);
    expect(orderPaying(byRule)).toBe(`En efectiu amb 50\u00a0€ · porta ${formatEur(cents(700))} de canvi`);
    expect(orderPaying(byCard)).toBe('Amb targeta');
    expect(payingText({ method: 'cash' }, cents(1200))).toBe('En efectiu');
    expect(payingText({ method: 'cash', cashCents: cents(1200) }, cents(1200))).toBe('En efectiu, import just');
    // It no longer covers it: the member asks.
    expect(payingText({ method: 'cash', cashCents: cents(1000) }, cents(1200))).toBe('En efectiu');
  });

  it('says nothing when they didn’t, or once it’s paid', () => {
    expect(orderPaying(marcGoes)).toBeUndefined();
    expect(orderPaying(applyPayment(byCard, byCard.money.balanceCents))).toBeUndefined();
  });

  it('is a quick amount in «Efectiu», unless it’s exact or too little', () => {
    const fifty = { method: 'cash', cashCents: cents(5000) } as const;
    expect(saidTender(fifty, cents(4300))).toBe(5000);
    expect(saidTender(fifty, cents(5000))).toBeUndefined();
    expect(saidTender(fifty, cents(6000))).toBeUndefined();
    expect(saidTender({ method: 'cash' }, cents(4300))).toBeUndefined();
    expect(saidTender({ method: 'card' }, cents(4300))).toBeUndefined();
    expect(saidTender(undefined, cents(4300))).toBeUndefined();
  });
});

describe('where it is now', () => {
  it('says it waits to be collected, and who goes', () => {
    expect(nowSentence(orderNow(byRule), minute(12), names)).toBe('Esperant el cobrament · fa 5 min');
    expect(nowSentence(orderNow(marcGoes), minute(13), names)).toBe('Marc la va a cobrar · fa 2 min');
    expect(nowSentence(orderNow(marcGoes), minute(17), names)).toBe('Esperant el cobrament · fa 8 min');
  });

  it('counts the bar’s time from when it was let through', () => {
    const released = optimisticRelease(marcGoes, LAIA, AT);
    expect(nowSentence(orderNow(released), minute(14), names)).toBe('Es prepara a Barra · fa 2 min');
  });

  it('has its own group and its own state on the map', () => {
    const groupNames: GroupNames = { stationRank: () => 1, memberName: names.member };
    const groups = groupOrders([byCard, byRule], (order) => order, 'status', groupNames);
    expect(groups.map((group) => group.title)).toEqual([
      { kind: 'status', stage: 'held' },
      { kind: 'status', stage: 'preparing' },
    ]);
    expect(tableSummaries([byRule, byCard]).get(table(10))?.stage).toBe('held');
    expect(tableSummaries([byRule, byCard]).get(table(11))?.stage).toBe('preparing');
  });
});

describe('its history', () => {
  const step = (order: Order, type: NonNullable<Order['history']>[number]['type']) =>
    historyLabel(order, { seq: 9, type, at: AT });

  it('has words for each step', () => {
    expect(step(byRule, 'order.held')).toBe('Primer es cobra');
    expect(step(byRule, 'order.released')).toBe('Ja es pot preparar');
    expect(step(byRule, 'order.hold_claimed')).toBe('Van a cobrar-la');
    expect(step(byRule, 'order.hold_reminded')).toBe('Segon avís per cobrar-la');
    expect(step(byRule, 'order.handover_payment_changed')).toBe('Com pagarà');
  });

  it('tells «Portar-la» from «Canviar destí»', () => {
    const pickup = orders().find((order) => order.number === 27);
    if (pickup === undefined) throw new Error('27');
    const brought = optimisticBring(pickup, LAIA, AT);
    expect(step(brought, 'order.handover_changed')).toBe('Es porta al client');
    expect(historyLabel(brought, { seq: 10, type: 'order.handover_changed', at: at(20) })).toBe('Destí canviat');
    expect(step(byCard, 'order.handover_changed')).toBe('Destí canviat');
  });
});

describe('«Cobra la 23», the notice', () => {
  const knowing = (order: Order) => ({ order, heardAt: NOW, dropped: false });

  it('stays while it’s on hold and nobody has said «Hi vaig»', () => {
    expect(needsAttention('order.collect', knowing(byRule))).toBe(true);
    expect(needsAttention('order.collect', knowing(marcGoes))).toBe(false);
    expect(needsAttention('order.collect', knowing(optimisticRelease(byRule, LAIA, AT)))).toBe(false);
  });

  it('isn’t a new order for the bar until it’s let through', () => {
    expect(needsAttention('order.placed', knowing(byRule), BAR)).toBe(false);
    expect(needsAttention('order.placed', knowing(optimisticRelease(byRule, LAIA, AT)), BAR)).toBe(true);
    const notice = { identifier: `order:${byRule.id}`, date: minute(8), data: undefined };
    const target = { orderId: byRule.id, eventId: undefined, kind: undefined };
    expect(isStaleNotice(notice, target, knowing(byRule))).toBe(false);
    expect(isStaleNotice(notice, target, knowing(marcGoes))).toBe(true);
  });
});

describe('the fixtures', () => {
  it('are orders from customers, whose ids are their own', () => {
    const ids = [...orders(), ...held].map((order) => order.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(held.every((order) => order.channel === 'customer')).toBe(true);
    expect(byRule.id).toBe(fixtureId('order', 16));
  });
});
