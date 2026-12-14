import { describe, expect, it } from 'vitest';

import { cents, parseOrderQuery, type MemberId, type StationId } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import {
  DEFAULT_ARRANGEMENT,
  groupOrders,
  isDefaultArrangement,
  paymentGroup,
  sortItems,
  sortOrders,
  tableOf,
  type GroupNames,
} from '../src/features/orders/arrange.ts';
import {
  BAR,
  CACTUS,
  fixtureId,
  LAIA,
  makeOrder,
  MARC,
  orders,
  roster,
  table,
} from '../src/features/orders/dev/fixtures.ts';
import { emptyTable, tableForQuery, tableSummaries } from '../src/features/orders/tables.ts';

const all = orders();
const KITCHEN = fixtureId('station', 2);
const names: GroupNames = {
  stationRank: (stationId: StationId) => (stationId === BAR ? 1 : 2),
  memberName: (memberId: MemberId) => roster.find((member) => member.id === memberId)?.shortName,
};
const numbers = (list: readonly Order[]): (number | undefined)[] => list.map((order) => order.number);

function byNumber(number: number): Order {
  const found = all.find((order) => order.number === number);
  if (found === undefined) throw new Error(`No fixture order ${String(number)}`);
  return found;
}

describe('the default', () => {
  it('is newest first, in one list', () => {
    expect(DEFAULT_ARRANGEMENT).toEqual({ sort: 'newest', group: 'none' });
    expect(isDefaultArrangement({ sort: 'newest', group: 'none' })).toBe(true);
    expect(isDefaultArrangement({ sort: 'number', group: 'none' })).toBe(false);
    expect(isDefaultArrangement({ sort: 'newest', group: 'table' })).toBe(false);
  });
});

describe('sorting', () => {
  it('puts the newest or the oldest first', () => {
    const placed = (list: readonly Order[]) => list.map((order) => order.placedAt ?? '');
    expect(placed(sortOrders(all, 'newest'))).toEqual([...placed(all)].sort().reverse());
    expect(placed(sortOrders(all, 'oldest'))).toEqual([...placed(all)].sort());
  });

  it('puts the lowest number first, and a sale on the spot (no number) last', () => {
    const sorted = numbers(sortOrders(all, 'number'));
    expect(sorted.at(-1)).toBeUndefined();
    const withNumbers = sorted.filter((number) => number !== undefined);
    expect(withNumbers).toEqual([...withNumbers].sort((a, b) => a - b));
  });

  it('puts the open orders waiting longest first, then the closed ones', () => {
    const sorted = sortOrders(all, 'waiting');
    const firstClosed = sorted.findIndex((order) => order.status === 'handedOver');
    expect(firstClosed).toBeGreaterThan(0);
    expect(sorted.slice(firstClosed).every((order) => order.status === 'handedOver')).toBe(true);
    const open = sorted.slice(0, firstClosed).map((order) => order.placedAt ?? '');
    expect(open).toEqual([...open].sort());
  });

  it('puts the biggest total first', () => {
    const totals = sortOrders(all, 'amount').map((order) => order.money.dueCents);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
  });

  it('keeps a search’s order when asked to', () => {
    const given = [byNumber(23), byNumber(12), byNumber(31)];
    expect(numbers(sortItems(given, (order) => order, 'number', true))).toEqual([23, 12, 31]);
    expect(numbers(sortItems(given, (order) => order, 'number'))).toEqual([12, 23, 31]);
  });
});

describe('grouping', () => {
  it('by table: tables by label, then places, pickups and on the spot; a pickup that said where goes to its table', () => {
    const groups = groupOrders(all, (order) => order, 'table', names);
    const keys = groups.map((group) => group.title.kind === 'destination' && group.title.destination.kind);
    expect(keys.indexOf('table')).toBe(0);
    expect(keys.lastIndexOf('table')).toBeLessThan(keys.indexOf('place'));
    expect(keys.indexOf('pickup')).toBeGreaterThan(keys.indexOf('place'));
    // Order 27 is a pickup whose customer said they'd be at table 12: it's under table 12.
    const twelve = groups.find((group) => group.tableId === table(12));
    expect(numbers(twelve?.items ?? [])).toContain(27);
    expect(tableOf(byNumber(27))?.tableId).toBe(table(12));
  });

  it('by status: preparing, ready, on its way, handed over', () => {
    const groups = groupOrders(all, (order) => order, 'status', names);
    const stages = groups.map((group) => (group.title.kind === 'status' ? group.title.stage : undefined));
    expect(stages).toEqual(['preparing', 'ready', 'taken', 'handedOver']);
    expect(groups[2]?.items.every((order) => order.taken !== undefined)).toBe(true);
  });

  it('by station: an order with lines at two stations is under both; custom amounts have none', () => {
    const base = byNumber(32);
    const twoStations: Order = {
      ...base,
      lines: base.lines.map((line, index) =>
        index === 0 && line.kind === 'menuEntry' ? { ...line, stationId: KITCHEN } : line,
      ),
    };
    const groups = groupOrders([twoStations, byNumber(12)], (order) => order, 'station', names);
    expect(groups.map((group) => group.key)).toEqual([BAR, KITCHEN]);
    expect(numbers(groups[0]?.items ?? [])).toEqual([32, 12]);
    expect(numbers(groups[1]?.items ?? [])).toEqual([32]);
  });

  it('by member: by name, and customers’ own orders last', () => {
    const groups = groupOrders(all, (order) => order, 'member', names);
    const titles = groups.map((group) =>
      group.title.kind === 'member'
        ? group.title.memberId === undefined
          ? 'customers'
          : names.memberName(group.title.memberId)
        : '',
    );
    expect(titles.at(-1)).toBe('customers');
    const members = titles.slice(0, -1);
    expect(members).toEqual([...members].sort((a, b) => (a ?? '').localeCompare(b ?? '', 'ca')));
    expect(groups.find((group) => group.key === LAIA)?.items.every((order) => order.placedBy?.memberId === LAIA)).toBe(
      true,
    );
  });

  it('by payment: still to charge first', () => {
    const groups = groupOrders(all, (order) => order, 'payment', names);
    expect(groups[0]?.key).toBe('owing');
    expect(groups[0]?.items.every((order) => order.money.balanceCents > 0)).toBe(true);
    expect(paymentGroup({ ...byNumber(12), refunded: true })).toBe('refunded');
  });

  it('keeps each group’s orders in the order given', () => {
    const sorted = sortOrders(all, 'number');
    for (const group of groupOrders(sorted, (order) => order, 'status', names)) {
      expect(group.items).toEqual(sorted.filter((order) => group.items.includes(order)));
    }
  });
});

describe('tables', () => {
  it('summarizes a table: what is at it now, what it had earlier, what it owes, and its state', () => {
    const served = makeOrder({
      n: 70,
      number: 70,
      status: 'handedOver',
      where: { table: CACTUS, label: '🌵' },
      by: MARC,
      minutes: -30,
      lines: [{ entry: 'Aigua' }],
      payments: [{ method: 'cash', amount: 150, minutes: -30 }],
    });
    const summaries = tableSummaries([...all, served]);
    const cactus = summaries.get(CACTUS);
    // 12 is ready, 31 is being prepared: ready wins.
    expect(cactus?.stage).toBe('ready');
    expect(numbers(cactus?.now ?? [])).toEqual([31, 12]);
    expect(numbers(cactus?.earlier ?? [])).toEqual([70]);
    expect(cactus?.owedCents).toBe(0);
    expect(cactus?.lastPlacedAt).toBe(byNumber(31).placedAt);
  });

  it('says a table is on its way when everything ready is carried, and adds up what it owes', () => {
    expect(tableSummaries(all).get(table(4))?.stage).toBe('taken');
    const seven = tableSummaries(all).get(table(7));
    expect(seven?.stage).toBe('preparing');
    expect(seven?.owedCents).toBe(byNumber(32).money.balanceCents);
  });

  it('keeps a table that only had orders as served, and one with none as idle', () => {
    const served = makeOrder({
      n: 71,
      number: 71,
      status: 'handedOver',
      where: { table: table(30), label: '30' },
      by: LAIA,
      minutes: -10,
      lines: [{ entry: 'Aigua' }],
      payments: [{ method: 'cash', amount: 150, minutes: -10 }],
    });
    expect(tableSummaries([served]).get(table(30))?.stage).toBe('done');
    expect(emptyTable(table(31))).toEqual({
      tableId: table(31),
      now: [],
      earlier: [],
      owedCents: cents(0),
      stage: 'idle',
    });
  });

  it('finds the table a search names', () => {
    const tables = [
      { id: table(12), label: '12' },
      { id: CACTUS, label: '🌵' },
      { id: table(3), label: 'B3' },
    ];
    expect(tableForQuery(parseOrderQuery('taula 12'), tables)?.id).toBe(table(12));
    // A lone number is an order's number first.
    expect(tableForQuery(parseOrderQuery('12'), tables)).toBeUndefined();
    expect(tableForQuery(parseOrderQuery('b3'), tables)?.id).toBe(table(3));
    expect(tableForQuery(parseOrderQuery('🌵'), tables)?.id).toBe(CACTUS);
    expect(tableForQuery(parseOrderQuery('13'), tables)).toBeUndefined();
    expect(tableForQuery(parseOrderQuery('12 laia'), tables)).toBeUndefined();
  });
});
