import { describe, expect, it } from 'vitest';

import { DEFAULT_VAT_RATE, PICKUP_WAIT_BEFORE_BRINGING_MS, type MenuEntry } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { waitedTooLong } from '../src/features/bar/model.ts';
import { assignments, LAIA, orders, T0, table } from '../src/features/orders/dev/fixtures.ts';
import {
  badgeCounts,
  canBring,
  deliveryBoard,
  destinationOf,
  groupByDestination,
  linesICarry,
  optimisticBring,
  pickupSpot,
  pickupsToBring,
  wasPickup,
} from '../src/features/orders/model.ts';
import { s } from '../src/features/orders/strings.ts';
import { INITIAL_CHECKOUT, validateCheckout, type CheckoutState } from '../src/features/selling/checkout/checkout.ts';
import { fakeMenu, tableIdOf } from '../src/features/selling/fake/fake-menu.ts';
import { quickPick } from '../src/features/selling/menu/product-pick.ts';

/** A pickup can be brought (ADR 0014): where it says the customer is, the waiting ones, and «Portar-la». */

const all = orders();
const open = all.filter((order) => order.status === 'placed' || order.status === 'ready');
const assigned = assignments().assignments;
/** The fixtures' «now»: 21:12. */
const NOW = T0 + 12 * 60_000;
const AT = new Date(NOW).toISOString();

function byNumber(number: number): Order {
  const found = all.find((order) => order.number === number);
  if (found === undefined) throw new Error(`No fixture order ${String(number)}`);
  return found;
}

/** 27: a pickup for table 12, ready at 21:05 and nobody came. 18: a pickup that didn't say where, ready at 21:08. */
const atTable = byNumber(27);
const nowhere = byNumber(18);

describe('a pickup’s location', () => {
  it('reads «Recollida · taula 12», and pickups still group together', () => {
    expect(pickupSpot(atTable)).toEqual({ kind: 'table', tableId: table(12), label: '12' });
    expect(s.where(destinationOf(atTable))).toBe('Recollida · taula 12');
    expect(s.where(destinationOf(nowhere))).toBe('Recollida');
    expect(s.where({ kind: 'pickup', spot: { kind: 'place', place: 'Escenari' } })).toBe('Recollida · Escenari');
    const pickups = groupByDestination([atTable, nowhere], (order) => order).filter(
      (group) => group.destination.kind === 'pickup',
    );
    expect(pickups).toEqual([{ key: 'pickup', destination: { kind: 'pickup' }, items: [atTable, nowhere] }]);
  });

  it('can be brought while open, and a delivery can’t', () => {
    expect(canBring(atTable)).toBe(true);
    expect(canBring(nowhere)).toBe(true);
    expect(open.filter((order) => order.handover.kind === 'delivery').some(canBring)).toBe(false);
  });
});

describe('«Ningú l’ha vinguda a buscar»', () => {
  it('lists pickups with a location that waited ready five minutes or more', () => {
    expect(pickupsToBring(open, NOW)).toEqual([atTable]);
    // 21:09: 27 has waited four minutes only.
    expect(pickupsToBring(open, T0 + 9 * 60_000)).toEqual([]);
    expect(pickupsToBring(open, T0 + 5 * 60_000 + PICKUP_WAIT_BEFORE_BRINGING_MS)).toEqual([atTable]);
    // 18 has nowhere to go: it stays at the bar, however long it waits.
    expect(pickupsToBring(open, T0 + 60 * 60_000)).not.toContain(nowhere);
  });

  it('counts in Per portar’s badge', () => {
    const before = badgeCounts(open, LAIA, assigned, T0 + 9 * 60_000).perPortar;
    expect(badgeCounts(open, LAIA, assigned, NOW).perPortar).toBe(before + 1);
  });

  it('shows on the bar’s shelf once it has waited long enough', () => {
    const since = new Date(T0 + 5 * 60_000).toISOString();
    expect(waitedTooLong({ waitingSince: since }, T0 + 9 * 60_000)).toBe(false);
    expect(waitedTooLong({ waitingSince: since }, T0 + 10 * 60_000)).toBe(true);
    expect(waitedTooLong({ waitingSince: undefined }, NOW)).toBe(false);
  });
});

describe('«Portar-la»', () => {
  it('turns it into a delivery that I carry, out of the waiting ones and into «Les que portes»', () => {
    const brought = optimisticBring(atTable, LAIA, AT);
    expect(brought.handover).toEqual({
      kind: 'delivery',
      destination: { kind: 'table', tableId: table(12), tableLabel: '12' },
      fromPickup: { memberId: LAIA, at: AT },
    });
    expect(wasPickup(brought)).toBe(true);
    expect(brought.number).toBe(27);
    expect(brought.version).toBe(atTable.version + 1);
    expect(linesICarry(brought, LAIA).map((line) => line.id)).toEqual(atTable.lines.map((line) => line.id));
    const after = open.map((order) => (order.id === brought.id ? brought : order));
    expect(pickupsToBring(after, NOW)).toEqual([]);
    expect(deliveryBoard(after, LAIA, assigned).carrying.map((order) => order.number)).toContain(27);
  });

  it('needs somewhere to go when the pickup didn’t say', () => {
    expect(optimisticBring(nowhere, LAIA, AT)).toBe(nowhere);
    const brought = optimisticBring(nowhere, LAIA, AT, { kind: 'place', place: 'Escenari' });
    expect(brought.handover).toMatchObject({ kind: 'delivery', destination: { kind: 'place', place: 'Escenari' } });
  });

  it('changes nothing once brought', () => {
    const brought = optimisticBring(atTable, LAIA, AT);
    expect(optimisticBring(brought, LAIA, AT)).toBe(brought);
  });
});

describe('checkout: «Recollida» may say where («On serà?»)', () => {
  const menu = fakeMenu();
  const byId = new Map(menu.entries.map((entry) => [entry.id, entry]));
  const context = { entryOf: (id: MenuEntry['id']) => byId.get(id), defaultVatRate: DEFAULT_VAT_RATE };
  const entry = menu.entries.find((candidate) => candidate.name === 'Aigua');
  if (entry === undefined) throw new Error('Aigua');
  const picked = quickPick(entry, DEFAULT_VAT_RATE);
  if (!picked.ok) throw new Error(picked.message);
  const cart = [picked.line];
  const pickup: CheckoutState = { ...INITIAL_CHECKOUT, handover: 'pickup' };

  it('sends the table or place it was given, and nothing when it wasn’t', () => {
    const tableId = tableIdOf(0);
    expect(validateCheckout(pickup, cart, context)).toMatchObject({ ok: true, handover: { kind: 'pickup' } });
    expect(
      validateCheckout({ ...pickup, pickupDestination: { kind: 'table', tableId, label: '12' } }, cart, context),
    ).toMatchObject({ ok: true, handover: { kind: 'pickup', destination: { kind: 'table', tableId } } });
    expect(
      validateCheckout({ ...pickup, pickupDestination: { kind: 'place', place: ' Barra ' } }, cart, context),
    ).toMatchObject({ ok: true, handover: { kind: 'pickup', destination: { kind: 'place', place: 'Barra' } } });
    const blank = validateCheckout({ ...pickup, pickupDestination: { kind: 'place', place: '  ' } }, cart, context);
    expect(blank.ok ? blank.handover : undefined).toEqual({ kind: 'pickup' });
    const long = { ...pickup, pickupDestination: { kind: 'place', place: 'x'.repeat(81) } } as const;
    expect(validateCheckout(long, cart, context)).toMatchObject({ ok: false, issue: { kind: 'placeTooLong' } });
  });

  it('leaves «A taula»’s table alone, and the other way round', () => {
    const tableId = tableIdOf(1);
    const state: CheckoutState = { ...pickup, destination: { kind: 'table', tableId, label: '2' } };
    const result = validateCheckout(state, cart, context);
    expect(result.ok ? result.handover : undefined).toEqual({ kind: 'pickup' });
  });
});
