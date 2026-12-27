import { describe, expect, it } from 'vitest';

import type { Order } from '../src/api/types.ts';
import { readyShelf, stillToHandOver } from '../src/features/bar/model.ts';
import { runnerOrder, runnersFor } from '../src/features/bar/runner.ts';
import {
  assignments,
  BAR,
  CACTUS,
  LAIA,
  makeOrder,
  MARC,
  PAU,
  roster,
  table,
} from '../src/features/orders/dev/fixtures.ts';
import {
  defaultPick,
  deliveryBoard,
  linesToBring,
  optimisticHandOver,
  optimisticTake,
} from '../src/features/orders/model.ts';

/**
 * «De camí» on the bar's shelf (screens.md › Sidebar): the bar marks a delivery on its way in the name of the member
 * who carries it, as their own «M'ho emporto» would. Their phone then has it as theirs; another member taking it moves
 * it to them; and with no phone at hand, the order's «Lliurar» at the bar still hands it over.
 */
const NOW = '2026-12-27T20:40:00.000Z';
const assigned = assignments().assignments;

const delivery = makeOrder({
  n: 41,
  number: 41,
  status: 'ready',
  where: { table: table(3), label: '3' },
  lines: [{ entry: 'Aigua', qty: 2 }],
  minutes: 10,
  readyMinutes: 4,
});
const pickup = makeOrder({
  n: 42,
  number: 42,
  status: 'ready',
  where: 'pickup',
  lines: [{ entry: 'Aigua' }],
  minutes: 8,
});

function shelfItem(order: Order) {
  const [item] = readyShelf([order], BAR);
  if (item === undefined) throw new Error(`order ${String(order.number)} isn't on the shelf`);
  return item;
}

describe('«De camí» on the shelf', () => {
  it('is offered on a delivery whose ready lines nobody carries, never on a pickup', () => {
    expect(shelfItem(delivery)).toMatchObject({ takeable: true, takenBy: undefined });
    expect(shelfItem(pickup)).toMatchObject({ takeable: false, collectable: true });
  });

  it('marks it as the runner’s: the row reads «De camí · Marc», and nothing is left to take', () => {
    const taken = optimisticTake(delivery, MARC, NOW);
    expect(shelfItem(taken)).toMatchObject({ takeable: false, takenBy: MARC });
  });

  it('shows on the runner’s phone as theirs, to hand over at the table', () => {
    const taken = optimisticTake(delivery, MARC, NOW);
    expect(deliveryBoard([taken], MARC, assigned).carrying.map((order) => order.id)).toEqual([delivery.id]);
    expect(deliveryBoard([taken], PAU, assigned).carrying).toEqual([]);
  });

  it('moves to another member who takes it on their phone (or picked at the bar instead)', () => {
    const moved = optimisticTake(optimisticTake(delivery, MARC, NOW), PAU, NOW);
    expect(shelfItem(moved)).toMatchObject({ takenBy: PAU });
    expect(deliveryBoard([moved], PAU, assigned).carrying.map((order) => order.id)).toEqual([delivery.id]);
    expect(deliveryBoard([moved], MARC, assigned).carrying).toEqual([]);
  });

  it('hands over at the bar with «Lliurar» when the runner has no phone: everything ready is picked', () => {
    const taken = optimisticTake(delivery, MARC, NOW);
    // Laia, at the tablet, carries nothing of it.
    expect(defaultPick(taken, LAIA)).toEqual(linesToBring(taken).map((line) => line.id));
    // Handed over as Laia, with nothing named: what Marc carried goes too, and the order is done.
    const handed = optimisticHandOver(taken, NOW, undefined, LAIA);
    expect(handed.status).toBe('handedOver');
    expect(readyShelf([handed], BAR)).toEqual([]);
  });
});

describe('«Enviar» on the shelf', () => {
  const ids = delivery.lines.map((line) => line.id);

  it('sends only an unclaimed ready delivery and shows its outstanding method', () => {
    expect(shelfItem({ ...delivery, handoverPayment: { method: 'card' } })).toMatchObject({
      dispatchable: true,
      version: delivery.version,
      payment: { method: 'card' },
    });
    expect(shelfItem({ ...delivery, handoverPayment: { method: 'cash' } }).payment?.method).toBe('cash');
    expect(shelfItem(optimisticTake(delivery, MARC, NOW)).dispatchable).toBe(false);
    expect(shelfItem(pickup).dispatchable).toBe(false);
    expect(
      shelfItem({
        ...delivery,
        money: { ...delivery.money, balanceCents: delivery.money.paidCents },
        handoverPayment: { method: 'card' },
      }).payment,
    ).toBeUndefined();
  });

  it('includes all the ready lines for delivery details, never a pickup', () => {
    expect(shelfItem(delivery)).toMatchObject({ lineIds: ids });
    expect(shelfItem(optimisticTake(delivery, MARC, NOW))).toMatchObject({ lineIds: ids });
    expect(shelfItem(pickup)).toMatchObject({ collectable: true });
  });

  it('hands over what another member carries, and the row goes', () => {
    const taken = optimisticTake(delivery, MARC, NOW);
    const handed = optimisticHandOver(taken, NOW, shelfItem(taken).lineIds, LAIA);
    expect(handed.status).toBe('handedOver');
    expect(readyShelf([handed], BAR)).toEqual([]);
  });

  it('names nothing twice: lines a payment or another device handed over are left out', () => {
    expect(stillToHandOver([delivery], delivery.id, ids)).toEqual(ids);
    expect(stillToHandOver([optimisticHandOver(delivery, NOW, ids, LAIA)], delivery.id, ids)).toEqual([]);
    // Handed over whole, it has left the open orders.
    expect(stillToHandOver([], delivery.id, ids)).toEqual([]);
  });
});

describe('«Qui se l’emporta?»', () => {
  it('puts whoever has the delivery’s table first', () => {
    expect(runnersFor({ kind: 'table', tableId: table(3) }, assigned)).toEqual([MARC]);
    expect(runnersFor({ kind: 'table', tableId: CACTUS }, assigned)).toEqual([LAIA]);
    expect(runnersFor({ kind: 'table', tableId: table(99) }, assigned)).toEqual([]);
    expect(runnersFor({ kind: 'place' }, assigned)).toEqual([]);
  });

  it('keeps everyone else in the roster’s order after them', () => {
    const ordered = runnerOrder(roster, [MARC]).map((member) => member.id);
    expect(ordered[0]).toBe(MARC);
    expect(ordered.slice(1)).toEqual(roster.map((member) => member.id).filter((id) => id !== MARC));
    expect(runnerOrder(roster, [])).toEqual(roster);
  });
});
