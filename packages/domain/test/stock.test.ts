import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type Availability, groupStockRequests, reserveStock, restoreStock, takeStock } from '../src/index.ts';
import { id } from './fixtures.ts';

const entry = id('menuEntry');
const other = id('menuEntry');

describe('takeStock', () => {
  it('leaves available entries alone', () => {
    expect(takeStock(entry, { kind: 'available' }, 50)).toEqual({
      ok: true,
      value: { menuEntryId: entry, before: { kind: 'available' }, after: { kind: 'available' }, notifications: [] },
    });
  });

  it('counts a limited entry down, and sells it out at 0', () => {
    expect(takeStock(entry, { kind: 'limited', remaining: 10 }, 3)).toMatchObject({
      ok: true,
      value: { after: { kind: 'limited', remaining: 7 }, notifications: [] },
    });
    expect(takeStock(entry, { kind: 'limited', remaining: 3 }, 3)).toMatchObject({
      ok: true,
      value: { after: { kind: 'soldOut', cause: 'stock' }, notifications: ['soldOut'] },
    });
  });

  it('tells managers when it reaches 5 left, once', () => {
    expect(takeStock(entry, { kind: 'limited', remaining: 6 }, 1)).toMatchObject({
      value: { notifications: ['lowStock'] },
    });
    expect(takeStock(entry, { kind: 'limited', remaining: 20 }, 17)).toMatchObject({
      value: { notifications: ['lowStock'] },
    });
    expect(takeStock(entry, { kind: 'limited', remaining: 5 }, 1)).toMatchObject({ value: { notifications: [] } });
    expect(takeStock(entry, { kind: 'limited', remaining: 7 }, 1)).toMatchObject({ value: { notifications: [] } });
  });

  it('refuses more than is left, saying how many are', () => {
    expect(takeStock(entry, { kind: 'limited', remaining: 2 }, 3)).toEqual({
      ok: false,
      error: { code: 'soldOut', menuEntryId: entry, remaining: 2, requested: 3 },
    });
    expect(takeStock(entry, { kind: 'soldOut', cause: 'manual' }, 1)).toEqual({
      ok: false,
      error: { code: 'soldOut', menuEntryId: entry, remaining: 0, requested: 1 },
    });
    expect(takeStock(entry, { kind: 'unavailable', reason: 'Durant la quina' }, 1)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: entry, reason: 'Durant la quina' },
    });
  });
});

describe('takeStock for an entry off sale to customers only', () => {
  const customersOnly = { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' } as const;

  it('lets members take it as an available one, changing nothing', () => {
    expect(takeStock(entry, customersOnly, 4, 'member')).toEqual({
      ok: true,
      value: { menuEntryId: entry, before: customersOnly, after: customersOnly, notifications: [] },
    });
  });

  it('refuses customers, and any order without a channel', () => {
    const refused = { ok: false, error: { code: 'unavailable', menuEntryId: entry, reason: 'Durant la quina' } };
    expect(takeStock(entry, customersOnly, 1, 'customer')).toEqual(refused);
    expect(takeStock(entry, customersOnly, 1)).toEqual(refused);
  });

  it('refuses members when it is off sale to everyone', () => {
    expect(takeStock(entry, { kind: 'unavailable' }, 1, 'member')).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: entry },
    });
  });

  it('is given back to as it was', () => {
    expect(restoreStock(customersOnly, 3)).toBe(customersOnly);
  });

  it('reserves for members with the channel', () => {
    const stock = new Map<string, Availability>([
      [entry, customersOnly],
      [other, { kind: 'limited', remaining: 2 }],
    ]);
    const requests = [
      { menuEntryId: entry, quantity: 3 },
      { menuEntryId: other, quantity: 1 },
    ];
    expect(reserveStock((menuEntryId) => stock.get(menuEntryId), requests, 'member')).toMatchObject({
      ok: true,
      value: [{ after: customersOnly }, { after: { kind: 'limited', remaining: 1 } }],
    });
    expect(reserveStock((menuEntryId) => stock.get(menuEntryId), requests, 'customer')).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
  });
});

describe('reserveStock', () => {
  it('is all or nothing', () => {
    const stock = new Map<string, Availability>([
      [entry, { kind: 'limited', remaining: 5 }],
      [other, { kind: 'limited', remaining: 1 }],
    ]);
    const result = reserveStock(
      (menuEntryId) => stock.get(menuEntryId),
      [
        { menuEntryId: entry, quantity: 2 },
        { menuEntryId: other, quantity: 2 },
      ],
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'soldOut', menuEntryId: other, remaining: 1 } });
  });

  it('gives the last unit to the first of two orders, and soldOut to the second', () => {
    let availability: Availability = { kind: 'limited', remaining: 1 };
    const order = () => {
      const result = reserveStock(() => availability, [{ menuEntryId: entry, quantity: 1 }]);
      if (result.ok) availability = result.value[0]?.after ?? availability;
      return result;
    };
    expect(order().ok).toBe(true);
    expect(order()).toEqual({ ok: false, error: { code: 'soldOut', menuEntryId: entry, remaining: 0, requested: 1 } });
  });

  it('treats an entry not on the menu as unavailable', () => {
    expect(reserveStock(() => undefined, [{ menuEntryId: entry, quantity: 1 }])).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: entry },
    });
  });

  it('groups requests by entry, keeping their first order', () => {
    expect(
      groupStockRequests([
        { menuEntryId: other, quantity: 1 },
        { menuEntryId: entry, quantity: 2 },
        { menuEntryId: other, quantity: 3 },
      ]),
    ).toEqual([
      { menuEntryId: other, quantity: 4 },
      { menuEntryId: entry, quantity: 2 },
    ]);
  });

  it('never oversells, however orders arrive', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 50 }),
        fc.array(fc.integer({ min: 1, max: 10 }), { maxLength: 30 }),
        (start, orders) => {
          let availability: Availability =
            start === 0 ? { kind: 'soldOut', cause: 'stock' } : { kind: 'limited', remaining: start };
          let sold = 0;
          for (const quantity of orders) {
            const result = reserveStock(() => availability, [{ menuEntryId: entry, quantity }]);
            if (result.ok) {
              sold += quantity;
              availability = result.value[0]?.after ?? availability;
            }
          }
          expect(sold).toBeLessThanOrEqual(start);
          const left = availability.kind === 'limited' ? availability.remaining : 0;
          expect(left + sold).toBe(start);
        },
      ),
    );
  });
});

describe('restoreStock', () => {
  it('gives units back to limited entries, and brings stock-sold-out ones back', () => {
    expect(restoreStock({ kind: 'limited', remaining: 2 }, 3)).toEqual({ kind: 'limited', remaining: 5 });
    expect(restoreStock({ kind: 'soldOut', cause: 'stock' }, 2)).toEqual({ kind: 'limited', remaining: 2 });
  });

  it('leaves alone what nobody counted', () => {
    expect(restoreStock({ kind: 'soldOut', cause: 'manual' }, 2)).toEqual({ kind: 'soldOut', cause: 'manual' });
    expect(restoreStock({ kind: 'available' }, 2)).toEqual({ kind: 'available' });
    expect(restoreStock({ kind: 'unavailable', reason: 'Durant la quina' }, 2)).toEqual({
      kind: 'unavailable',
      reason: 'Durant la quina',
    });
    expect(restoreStock({ kind: 'limited', remaining: 2 }, 0)).toEqual({ kind: 'limited', remaining: 2 });
  });

  it('undoes a reservation exactly', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 1, max: 100 }), (remaining, quantity) => {
        const before: Availability = { kind: 'limited', remaining };
        const taken = takeStock(entry, before, quantity);
        if (!taken.ok) return;
        expect(restoreStock(taken.value.after, quantity)).toEqual(before);
      }),
    );
  });
});
