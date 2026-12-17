import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import type { Order } from '@/api';

import { DEMO_BARRA, DEMO_CUINA, demoMember, demoOrder, type DemoOrder } from '../src/features/bar/fixtures.ts';
import {
  allDayCounts,
  arrivalKey,
  heldOrders,
  heldTooLong,
  readyShelf,
  stationQueue,
} from '../src/features/bar/model.ts';
import { optimisticGoCollect, optimisticHold, optimisticRelease } from '../src/features/orders/model.ts';
import { applyPayment } from '../src/features/selling/charge/order-patch.ts';

/** Orders on hold at the bar (ADR 0018): apart from the queue and the counts until they're paid or let through. */

const NOW = Date.parse('2026-12-27T22:00:00.000Z');
const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const LAIA = demoMember('Laia');

function unpaid(spec: Partial<DemoOrder> = {}): Order {
  return demoOrder(
    {
      n: 30,
      number: 30,
      handover: { kind: 'pickup' },
      paid: false,
      minutesAgo: 2,
      lines: [{ product: 'Cervesa', quantity: 2 }],
      ...spec,
    },
    NOW,
    1,
  );
}

describe('an order on hold', () => {
  const held = optimisticHold(unpaid(), LAIA, at(0));

  it('leaves the queue and the counts, and waits apart', () => {
    expect(stationQueue([unpaid()], DEMO_BARRA)).toHaveLength(1);
    expect(stationQueue([held], DEMO_BARRA)).toEqual([]);
    expect(allDayCounts(stationQueue([held], DEMO_BARRA))).toEqual([]);
    expect(heldOrders([held], DEMO_BARRA, NOW)).toMatchObject([
      { number: 30, owedCents: held.money.balanceCents, heldAt: at(0), paysHere: true, summary: '2 Cerveses' },
    ]);
    // Nothing of it is prepared in the kitchen.
    expect(heldOrders([held], DEMO_CUINA, NOW)).toEqual([]);
  });

  it('says who goes to collect it, and turns red once nobody has for a while', () => {
    const [item] = heldOrders([held], DEMO_BARRA, NOW);
    if (item === undefined) throw new Error('Not held');
    expect(heldTooLong(item, NOW + 3 * 60_000)).toBe(false);
    expect(heldTooLong(item, NOW + 4 * 60_000)).toBe(true);
    const going = optimisticGoCollect(held, LAIA, at(3));
    expect(heldOrders([going], DEMO_BARRA, NOW + 5 * 60_000)[0]?.collector).toBe(LAIA);
    // «Hi vaig» lapses after five minutes.
    expect(heldOrders([going], DEMO_BARRA, NOW + 8 * 60_000)[0]?.collector).toBeUndefined();
  });

  it('is new to the queue once it’s let through, timed from then', () => {
    const before = stationQueue([unpaid()], DEMO_BARRA)[0];
    const after = stationQueue([optimisticRelease(held, LAIA, at(6))], DEMO_BARRA)[0];
    if (before === undefined || after === undefined) throw new Error('Not queued');
    expect(after.since).toBe(at(6));
    expect(after.orderedAt).toBe(at(-2));
    expect(before.orderedAt).toBeUndefined();
    // It sounds again: the bar hasn't seen it as something to prepare.
    expect(arrivalKey(after)).not.toBe(arrivalKey(before));
  });

  it('goes to the queue with the payment that settles it, and not before', () => {
    const half = applyPayment(held, cents(100));
    expect(stationQueue([half], DEMO_BARRA)).toEqual([]);
    const paid = applyPayment(half, half.money.balanceCents);
    expect(paid.hold).toBeUndefined();
    expect(stationQueue([paid], DEMO_BARRA)).toHaveLength(1);
  });

  it('isn’t on the shelf either, whatever of it is ready', () => {
    expect(readyShelf([held], DEMO_BARRA)).toEqual([]);
  });
});
