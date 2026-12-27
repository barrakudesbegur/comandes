import { describe, expect, it } from 'vitest';

import { canCustomerCancel, customerReadyIds, scenarioEntries } from '../lib/scenario.ts';
import { MenuEntry, StreamMessage } from '../lib/schemas.ts';

function entry(name: string) {
  return MenuEntry.parse({
    id: `entry-${name}`,
    name,
    stationId: 'bar',
    customerVisible: true,
    alcohol: false,
    availability: { kind: 'available' },
    variants: [{ id: 'one', priceCents: 150 }],
    optionGroups: [],
  });
}

describe('Quina night', () => {
  const menu = ['Bikini', 'Clara', 'Aigua', 'Birra'].map(entry);
  it('resolves the kitchen, stock change and calibration entries from the seeded products', () => {
    expect(scenarioEntries(menu)).toMatchObject({
      kitchen: { id: 'entry-Bikini' },
      soldOut: { id: 'entry-Clara' },
      water: { id: 'entry-Aigua' },
      beer: { id: 'entry-Birra' },
    });
  });
  it.each(['Bikini', 'Clara', 'Birra', 'Aigua'])('stops at setup if %s is missing', (name) => {
    expect(() => scenarioEntries(menu.filter((item) => item.name !== name))).toThrow(name);
  });
});

describe('customer stream', () => {
  const envelope = { seq: 10, at: '2026-12-27T00:00:00.000Z' };
  const ready = { id: 'card', status: 'ready', version: 1 };

  it('finds an instantly ready card among other orders on the initial snapshot', () => {
    const orders = [{ ...ready, id: 'old', status: 'handedOver' }, ready, { ...ready, id: 'drink', status: 'placed' }];
    expect(customerReadyIds(StreamMessage.parse({ ...envelope, type: 'snapshot', orders }))).toEqual(['card']);
  });
  it('still observes individual ready events and ignores other states', () => {
    expect(customerReadyIds(StreamMessage.parse({ ...envelope, type: 'order.ready', order: ready }))).toEqual(['card']);
    const order = { ...ready, status: 'placed' };
    expect(customerReadyIds(StreamMessage.parse({ ...envelope, type: 'order.placed', order }))).toEqual([]);
  });
  it('rejects malformed snapshot orders without requiring orders on public snapshots', () => {
    const snapshot = { ...envelope, type: 'snapshot' };
    expect(StreamMessage.safeParse({ ...snapshot, orders: [{ status: 'ready' }] }).success).toBe(false);
    expect(customerReadyIds(StreamMessage.parse(snapshot))).toEqual([]);
  });
});

describe('customer cancellation at the time of the tap', () => {
  it('allows cancellation until ready, including a placed order waiting on its second ticket', () => {
    expect(canCustomerCancel({ status: 'placed', lines: [{ id: 'beer' }, { id: 'toast' }] })).toBe(true);
    expect(canCustomerCancel({ status: 'awaitingPayment', lines: [] })).toBe(true);
  });
  it('excludes orders that are already ready or partially handed over', () => {
    expect(canCustomerCancel({ status: 'ready', lines: [{ id: 'card' }] })).toBe(false);
    const lines = [{ id: 'beer', handedOver: { at: '2026-12-27T00:00:00.000Z' } }, { id: 'toast' }];
    expect(canCustomerCancel({ status: 'placed', lines })).toBe(false);
  });
});
