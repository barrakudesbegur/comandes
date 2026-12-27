import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { keys } from '../src/api/keys.ts';
import { placeInOrderLists } from '../src/api/live-apply.ts';
import type { Order } from '../src/api/types.ts';
import { readyShelf, stationQueue, withHandedOver, withTicketReady } from '../src/features/bar/model.ts';
import { BAR, CACTUS, EVENT_ID, LAIA, makeOrder, MARC } from '../src/features/orders/dev/fixtures.ts';
import {
  defaultPick,
  deliveryBoard,
  handoverPlan,
  isReadyDelivery,
  lineProgress,
  linesLeft,
  linesToBring,
  onlyPartReady,
  optimisticHandOver,
  optimisticTicketReady,
  optimisticTicketUnready,
  partlyHandedOver,
  withMoney,
} from '../src/features/orders/model.ts';
import { cartToOrderLines, type CartLine } from '../src/features/selling/cart/cart.ts';
import {
  handedNowKeys,
  INITIAL_CHECKOUT,
  offersTray,
  toggleHandedNow,
} from '../src/features/selling/checkout/checkout.ts';

/** Handing an order over in parts (ADR 0010), as the member app shows and predicts it. */

const NOW = '2026-12-27T20:30:00.000Z';
const LATER = '2026-12-27T20:40:00.000Z';

/** Drinks and a bite, all prepared at the bar, to table 🌵, nothing ready yet. */
function drinksAndBite(): Order {
  return withMoney(
    makeOrder({
      n: 901,
      number: 41,
      status: 'placed',
      where: { table: CACTUS, label: '🌵' },
      lines: [{ entry: 'Vi blanc' }, { entry: 'Aigua' }, { entry: 'Tall de pizza', variant: 'Formatges' }],
      by: LAIA,
      minutes: 20,
    }),
  );
}

function ids(order: Order): [Order['lines'][number]['id'], Order['lines'][number]['id'], Order['lines'][number]['id']] {
  const [wine, water, slice] = order.lines;
  if (wine === undefined || water === undefined || slice === undefined) throw new Error('lines');
  return [wine.id, water.id, slice.id];
}

describe('a part ready, from any device', () => {
  it('marks only the lines named ready, and the order stays placed with a part to bring', () => {
    const order = drinksAndBite();
    const [wine, water, slice] = ids(order);
    const part = optimisticTicketReady(order, BAR, NOW, [wine, water]);
    expect(part.status).toBe('placed');
    expect(part.version).toBe(order.version + 1);
    expect(linesToBring(part).map((line) => line.id)).toEqual([wine, water]);
    expect(part.tickets).toEqual([{ stationId: BAR, status: 'preparing', lineIds: [wine, water, slice] }]);
    expect(onlyPartReady(part)).toBe(true);
    expect(isReadyDelivery(part)).toBe(true);

    const all = optimisticTicketReady(part, BAR, LATER);
    expect(all).toMatchObject({ status: 'ready', readyAt: LATER });
    const undone = optimisticTicketUnready(all, BAR, LATER);
    expect(undone.status).toBe('placed');
    expect(undone).not.toHaveProperty('readyAt');
    expect(linesToBring(undone)).toEqual([]);
  });

  it('shows the bar only what’s left to prepare, and the ready part on the shelf', () => {
    const order = drinksAndBite();
    const [wine, water, slice] = ids(order);
    const part = withTicketReady(order, BAR, NOW, [wine, water]);
    expect(stationQueue([part], BAR)[0]?.lines.map((line) => line.id)).toEqual([slice]);
    expect(readyShelf([part], BAR)[0]).toMatchObject({ lineIds: [wine, water], readyAt: NOW });
  });
});

describe('handing over a part', () => {
  it('picks what’s ready by default, asks for ID only for alcohol picked, and says it’s a part', () => {
    const order = optimisticTicketReady(drinksAndBite(), BAR, NOW, ids(drinksAndBite()).slice(0, 1));
    const [wine, water, slice] = ids(order);
    expect(defaultPick(order)).toEqual([wine]);
    const plan = handoverPlan(order);
    expect(plan).toMatchObject({ askId: true, canHandOver: true, partial: true });
    expect(handoverPlan(order, [water])).toMatchObject({ askId: false, partial: true });
    expect(handoverPlan(order, [wine, water, slice])).toMatchObject({ partial: false });
    expect(handoverPlan(order, [])).toMatchObject({ canHandOver: false });
  });

  it('hands over the lines picked and keeps the order open, holding its number, until the last part', () => {
    const order = optimisticTicketReady(drinksAndBite(), BAR, NOW, ids(drinksAndBite()).slice(0, 2));
    const [wine, water, slice] = ids(order);
    const taken = { ...order, taken: { memberId: MARC, at: NOW } };
    const part = optimisticHandOver(taken, NOW, undefined, MARC);
    expect(part).toMatchObject({ status: 'placed', number: 41 });
    expect(part).not.toHaveProperty('taken');
    expect(part.lines.map((line) => lineProgress(part, line))).toEqual(['handedOver', 'handedOver', 'preparing']);
    expect(part.lines[0]?.handedOver).toEqual({ memberId: MARC, at: NOW });
    expect(partlyHandedOver(part)).toBe(true);
    expect(linesLeft(part).map((line) => line.id)).toEqual([slice]);
    expect(part.tickets).toEqual([{ stationId: BAR, status: 'preparing', lineIds: [slice] }]);

    const rest = optimisticHandOver(part, LATER, [slice], LAIA);
    expect(rest).toMatchObject({ status: 'handedOver', handedOverAt: LATER, tickets: [] });
    expect(wine).not.toBe(water);
  });

  it('names the lines unless everything left is ready, so what nobody marked «Llest» is handed over too', () => {
    const order = drinksAndBite();
    const [wine, water, slice] = ids(order);
    const all = [wine, water, slice];
    // Nothing ready, everything ticked: without names the server has nothing to hand over, and refuses it.
    expect(optimisticHandOver(order, NOW, undefined, MARC)).toBe(order);
    expect(handoverPlan(order, all).lineIds).toEqual(all);
    expect(optimisticHandOver(order, NOW, handoverPlan(order, all).lineIds, MARC)).toMatchObject({
      status: 'handedOver',
    });
    // Half ready, everything ticked: all of it goes, not just the ready half.
    const half = optimisticTicketReady(order, BAR, NOW, [wine]);
    expect(handoverPlan(half, all).lineIds).toEqual(all);
    expect(optimisticHandOver(half, LATER, handoverPlan(half, all).lineIds, MARC)).toMatchObject({
      status: 'handedOver',
    });
    // Everything ready and picked needs no names; a part always does.
    const ready = optimisticTicketReady(order, BAR, NOW);
    expect(handoverPlan(ready, all).lineIds).toBeUndefined();
    expect(handoverPlan(ready, [water]).lineIds).toEqual([water]);
  });

  it('leaves an order that can’t change as it is', () => {
    const order = drinksAndBite();
    expect(optimisticHandOver(order, NOW)).toBe(order);
    expect(withHandedOver(order, NOW)).toBe(order);
  });

  it('lists a ready part in Per portar, without what’s still prepared', () => {
    const order = optimisticTicketReady(drinksAndBite(), BAR, NOW, ids(drinksAndBite()).slice(0, 1));
    const board = deliveryBoard([order], MARC, []);
    expect(board.others.flatMap((group) => group.items).map((item) => item.id)).toEqual([order.id]);
    expect(board.announced).toBe(1);
  });
});

describe('the tray at checkout', () => {
  const lines: CartLine[] = [
    { kind: 'customAmount', key: 'a', description: 'Gots', amountCents: cents(100), quantity: 1 },
  ];

  it('is offered with «A taula» and «Recollida», not «Ara», and keeps only lines still in the cart', () => {
    expect(offersTray(INITIAL_CHECKOUT)).toBe(false);
    const table = { ...INITIAL_CHECKOUT, handover: 'table' as const };
    expect(offersTray(table)).toBe(true);
    const ticked = toggleHandedNow(toggleHandedNow(table, 'a'), 'gone');
    expect(handedNowKeys(ticked, [{ key: 'a' }])).toEqual(['a']);
    expect(handedNowKeys({ ...ticked, handover: 'now' }, [{ key: 'a' }])).toEqual([]);
    expect(handedNowKeys(toggleHandedNow(ticked, 'a'), [{ key: 'a' }])).toEqual([]);
  });

  it('sends the ticked lines with `handOverNow`', () => {
    expect(cartToOrderLines(lines, undefined, ['a'])[0]).toMatchObject({ handOverNow: true });
    expect(cartToOrderLines(lines)[0]).not.toHaveProperty('handOverNow');
  });
});

describe('the lists that outlive the open one', () => {
  it('keep a handed-over order that still owes, live, wherever the app is', () => {
    const client = new QueryClient();
    client.setQueryData(keys.orders.owing(EVENT_ID), []);
    client.setQueryData(keys.orders.list(EVENT_ID, {}), []);
    const owing = withMoney({ ...drinksAndBite(), status: 'handedOver' });
    expect(owing.money.balanceCents).toBeGreaterThan(0);
    placeInOrderLists(client, owing);
    expect(client.getQueryData<Order[]>(keys.orders.owing(EVENT_ID))?.map((order) => order.id)).toEqual([owing.id]);
    expect(client.getQueryData<Order[]>(keys.orders.list(EVENT_ID, {}))?.map((order) => order.id)).toEqual([owing.id]);
    // An older copy never replaces it.
    placeInOrderLists(client, { ...owing, status: 'placed', seq: owing.seq - 1 });
    expect(client.getQueryData<Order[]>(keys.orders.owing(EVENT_ID))).toHaveLength(1);
  });
});
