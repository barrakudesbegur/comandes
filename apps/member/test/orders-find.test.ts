import { describe, expect, it } from 'vitest';

import type { MemberId, OrderId, StationId } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import {
  BAR,
  CACTUS,
  fixtureId,
  LAIA,
  makeOrder,
  orders,
  PAU,
  roster,
  T0,
} from '../src/features/orders/dev/fixtures.ts';
import {
  findOrders,
  inScope,
  matchHints,
  minuteOfDay,
  nowSentence,
  orderNow,
  RECENT_ORDERS,
  searchableOrder,
  typeOnPad,
  withRecent,
  type NowNames,
} from '../src/features/orders/find.ts';

const all = orders();
const nameOf = (memberId: MemberId): string | undefined => roster.find((member) => member.id === memberId)?.shortName;
const describeOrder = (order: Order) => searchableOrder(order, nameOf);
const names: NowNames = {
  station: (stationId: StationId) => (stationId === BAR ? 'Barra' : undefined),
  member: nameOf,
};
const numbers = (query: string, scope: Parameters<typeof findOrders>[2] = 'all'): (number | undefined)[] =>
  findOrders(all, query, scope, describeOrder).found.map((found) => found.order.number);

function byNumber(number: number): Order {
  const found = all.find((order) => order.number === number);
  if (found === undefined) throw new Error(`No fixture order ${String(number)}`);
  return found;
}

const minutes = (n: number): number => T0 + n * 60_000;

describe('describing an order for search', () => {
  it('carries its number, table, customer, lines, people, references and amounts', () => {
    const carla = searchableOrder(byNumber(23), nameOf);
    expect(carla.number).toBe(23);
    expect(carla.tableLabel).toBe('10');
    expect(carla.customerName).toBe('Carla');
    expect(carla.references).toContain('cmd2a1');
    expect(carla.amounts).toContain(800);
    expect(carla.open).toBe(true);

    const taken = searchableOrder(byNumber(26), nameOf);
    expect(taken.people).toContainEqual({ name: 'Pau', role: 'carried' });
    expect(taken.references).toContain('1005FIXTURE0');

    const laias = searchableOrder(byNumber(12), nameOf);
    expect(laias.people).toContainEqual({ name: 'Laia', role: 'placed' });
    expect(laias.people).toContainEqual({ name: 'Laia', role: 'charged' });
    expect(laias.lines).toEqual(expect.arrayContaining(['Vi blanc', 'Clara', 'Aigua']));
  });

  it('gives each moment as a minute of the day in Europe/Madrid', () => {
    // 20:00 UTC on 27 December is 21:00 in Begur.
    expect(minuteOfDay('2026-12-27T20:00:00.000Z')).toBe(21 * 60);
    // And in summer time, 20:00 UTC is 22:00.
    expect(minuteOfDay('2026-07-01T20:00:00.000Z')).toBe(22 * 60);
    expect(minuteOfDay('not a time')).toBeUndefined();
    const placed = searchableOrder(
      makeOrder({ n: 90, number: 90, status: 'placed', where: 'pickup', minutes: 15, lines: [{ entry: 'Aigua' }] }),
      nameOf,
    );
    expect(placed.moments).toEqual([{ kind: 'placed', minute: 21 * 60 + 15 }]);
  });
});

describe('finding orders', () => {
  it('finds an order by its number, a customer by name, a table by its label', () => {
    expect(numbers('23')).toEqual([23]);
    expect(numbers('carla')).toEqual([23]);
    expect(numbers('taula 10')).toEqual([23]);
    expect(numbers('🌵')).toEqual(expect.arrayContaining([12, 31]));
  });

  it('finds a payment by its bank reference, and says so', () => {
    const result = findOrders(all, '1005', 'all', describeOrder);
    expect(result.found.map((found) => found.order.number)).toEqual([26]);
    expect(matchHints(result.found[0]?.matches ?? [])).toEqual([{ kind: 'reference', reference: '1005FIXTURE0' }]);
  });

  it('finds what a member did, and says who and how', () => {
    const result = findOrders(all, 'pau', 'all', describeOrder);
    expect(result.found.map((found) => found.order.number)).toContain(26);
    const pau = result.found.find((found) => found.order.number === 26);
    expect(matchHints(pau?.matches ?? [])).toEqual([{ kind: 'person', person: { name: 'Pau', role: 'carried' } }]);
  });

  it('keeps to the filter, and counts what it hides', () => {
    const laia = findOrders(all, 'laia', 'handedOver', describeOrder);
    expect(laia.found.every((found) => found.order.status === 'handedOver')).toBe(true);
    expect(laia.hidden).toBeGreaterThan(0);
    expect(numbers('23', 'cancelled')).toEqual([]);
    expect(findOrders(all, '23', 'cancelled', describeOrder).hidden).toBe(1);
  });

  it('lists the filter’s orders, newest first, with nothing typed', () => {
    const result = findOrders(all, '  ', 'live', describeOrder);
    expect(result.browsing).toBe(true);
    expect(result.found.every((found) => inScope(found.order, 'live'))).toBe(true);
    const placed = result.found.map((found) => found.order.placedAt ?? '');
    expect(placed).toEqual([...placed].sort().reverse());
  });
});

describe('the filters', () => {
  it('put every order in «Totes», and each one in its own', () => {
    for (const order of all) expect(inScope(order, 'all')).toBe(true);
    const handed = all.find((order) => order.status === 'handedOver');
    expect(handed && inScope(handed, 'handedOver')).toBe(true);
    expect(handed && inScope(handed, 'live')).toBe(false);
    const cancelled: Order = { ...byNumber(23), status: 'cancelled' };
    expect(inScope(cancelled, 'cancelled')).toBe(true);
    expect(inScope({ ...cancelled, status: 'expired' }, 'cancelled')).toBe(true);
    expect(inScope(cancelled, 'unpaid')).toBe(false);
  });
});

describe('where an order is now', () => {
  it('says what is being prepared, and since when', () => {
    const order = makeOrder({
      n: 91,
      number: 4,
      status: 'placed',
      where: 'pickup',
      minutes: 0,
      lines: [{ entry: 'Aigua' }],
    });
    expect(orderNow(order)).toMatchObject({ kind: 'preparing', stations: [BAR], partReady: false });
    expect(nowSentence(orderNow(order), minutes(6), names)).toBe('Es prepara a Barra · fa 6 min');
    expect(nowSentence(orderNow(order), minutes(0), names)).toBe('Es prepara a Barra · ara mateix');
    expect(nowSentence(orderNow(order), minutes(65), names)).toBe('Es prepara a Barra · fa 1 h 5 min');
  });

  it('says a ready pickup waits to be collected, and a ready delivery waits to be brought', () => {
    const pickup = makeOrder({
      n: 92,
      number: 5,
      status: 'ready',
      where: 'pickup',
      minutes: 0,
      readyMinutes: 4,
      lines: [{ entry: 'Aigua' }],
    });
    expect(nowSentence(orderNow(pickup), minutes(7), names)).toBe('Llesta a Barra, per recollir · fa 3 min');
    const delivery = makeOrder({
      n: 93,
      number: 6,
      status: 'ready',
      where: { table: CACTUS, label: '🌵' },
      minutes: 0,
      readyMinutes: 4,
      lines: [{ entry: 'Aigua' }],
    });
    expect(nowSentence(orderNow(delivery), minutes(5), names)).toBe('Llesta a Barra, per portar · fa 1 min');
  });

  it('says who carries it', () => {
    expect(orderNow(byNumber(26))).toMatchObject({ kind: 'taken', memberId: PAU });
    expect(nowSentence(orderNow(byNumber(26)), minutes(14), names)).toBe('La porta Pau · fa 3 min');
  });

  it('says when it was handed over and by whom, or why it was cancelled', () => {
    const handed = makeOrder({
      n: 94,
      status: 'handedOver',
      where: 'onTheSpot',
      by: LAIA,
      minutes: 11,
      lines: [{ entry: 'Clara' }],
    });
    expect(nowSentence(orderNow(handed), minutes(20), names)).toBe('Lliurada a les 21:11 · Laia');
    const rejected: Order = {
      ...byNumber(23),
      status: 'cancelled',
      closedAt: new Date(minutes(9)).toISOString(),
      cancellation: { kind: 'rejected', by: 'member', memberId: LAIA, reason: 'Sense gel' },
    };
    expect(nowSentence(orderNow(rejected), minutes(20), names)).toBe('Rebutjada a les 21:09: Sense gel');
    expect(nowSentence(orderNow({ ...byNumber(23), status: 'expired' }), minutes(20), names)).toBe(
      'Caducada: no es va pagar a temps',
    );
  });
});

describe('the bar’s number pad', () => {
  it('types digits into the number, after a space when a word is there, and takes one back', () => {
    expect(typeOnPad('', '2')).toBe('2');
    expect(typeOnPad('2', '3')).toBe('23');
    expect(typeOnPad('laia', '2')).toBe('laia 2');
    expect(typeOnPad('laia ', '2')).toBe('laia 2');
    expect(typeOnPad('7,', '5')).toBe('7,5');
    expect(typeOnPad('23', 'backspace')).toBe('2');
    expect(typeOnPad('laia 2', 'backspace')).toBe('laia');
    expect(typeOnPad('', 'backspace')).toBe('');
    expect(typeOnPad('2', ',')).toBe('2');
  });
});

describe('«Vistes fa poc»', () => {
  it('puts the last one first, once, and keeps a few', () => {
    const id = (n: number): OrderId => fixtureId('order', n);
    expect(withRecent([id(1), id(2)], id(2))).toEqual([id(2), id(1)]);
    let list: OrderId[] = [];
    for (let n = 1; n <= RECENT_ORDERS + 3; n += 1) list = withRecent(list, id(n));
    expect(list).toHaveLength(RECENT_ORDERS);
    expect(list[0]).toBe(id(RECENT_ORDERS + 3));
  });
});
