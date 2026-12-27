import { describe, expect, it } from 'vitest';

import type { Order } from '../src/api/types.ts';
import {
  linesToHandOut,
  nonPreparingStations,
  readyShelf,
  stationQueue,
  withHandedOver,
  withTicketReady,
} from '../src/features/bar/model.ts';
import { BAR, CACTUS, fixtureId, makeOrder, MARC, type OrderSpec } from '../src/features/orders/dev/fixtures.ts';
import { optimisticTake } from '../src/features/orders/model.ts';

/**
 * The bingo cards at the bar (screens.md › Sidebar): what a station that prepares nothing («Cartrons») sells is ready
 * as the order is placed and handed out wherever the order is collected, so every preparing station's shelf lists it
 * with the order, and «Recollida» hands it over with the station's own ready part.
 */

const CARDS = fixtureId('station', 7);
const KITCHEN = fixtureId('station', 8);
const NOW = '2026-12-27T20:30:00.000Z';

const QUINA = [
  { id: BAR, prepares: true },
  { id: CARDS, prepares: false },
] as const;
const TWO_PREPARING = [...QUINA, { id: KITCHEN, prepares: true }] as const;

const CARD_NAME = { one: 'Cartró normal', other: 'Cartrons normals' };

type LineSpec = OrderSpec['lines'][number];
/** A line of the order, and where it goes: the bar (the default), «Cartrons» or the kitchen. */
type Spec = LineSpec & { readonly at?: 'cards' | 'kitchen' };

/**
 * An order as the API places it: the card lines at «Cartrons», ready at once (the domain's `startingLines`), and the
 * rest still to prepare.
 */
function order(n: number, where: OrderSpec['where'], specs: readonly Spec[]): Order {
  const base = makeOrder({ n, number: n, status: 'placed', where, lines: specs, minutes: 20 });
  const lines = base.lines.map((line, index) => {
    const spec = specs[index];
    if (line.kind !== 'menuEntry' || spec?.at === undefined) return line;
    if (spec.at === 'kitchen') return { ...line, stationId: KITCHEN };
    return { ...line, stationId: CARDS, lineName: CARD_NAME, otherPicks: [], alcohol: false };
  });
  const placed: Order = { ...base, lines };
  return specs.some((spec) => spec.at === 'cards') ? withTicketReady(placed, CARDS, placed.placedAt ?? NOW) : placed;
}

function lineId(of: Order, index: number): Order['lines'][number]['id'] {
  const line = of.lines[index];
  if (line === undefined) throw new Error(`line ${String(index)}`);
  return line.id;
}

const card: Spec = { entry: 'Aigua', qty: 2, at: 'cards' };

describe('cards at the bar', () => {
  it('puts a card-only pickup on the shelf at once, to collect, with the cards to give', () => {
    const cards = order(31, 'pickup', [card]);
    expect(cards.status).toBe('ready');
    const [item, ...rest] = readyShelf([cards], BAR, QUINA);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({
      number: 31,
      collectable: true,
      waitingStations: [],
      lineIds: [lineId(cards, 0)],
      readyAt: cards.placedAt,
    });
    expect(item?.toGive.map((line) => [line.title, line.quantity, line.id])).toEqual([
      ['2 Cartrons normals', 2, lineId(cards, 0)],
    ]);
    // «Recollida» hands them over, and the order is done.
    const collected = withHandedOver(cards, NOW, item?.lineIds);
    expect(collected.status).toBe('handedOver');
    expect(readyShelf([collected], BAR, QUINA)).toEqual([]);
  });

  it('has nothing to give before it knows which stations prepare nothing', () => {
    expect(readyShelf([order(32, 'pickup', [card])], BAR)).toEqual([]);
  });

  it('gives the cards with the bar’s ready part, and «Recollida» hands over both', () => {
    const placed = order(33, 'pickup', [{ entry: 'Cervesa' }, card]);
    const ready = withTicketReady(placed, BAR, NOW);
    expect(ready.status).toBe('ready');
    const [item] = readyShelf([ready], BAR, QUINA);
    expect(item?.lineIds).toEqual([lineId(ready, 0), lineId(ready, 1)]);
    // The beer is on the counter; only the cards are listed.
    expect(item?.toGive.map((line) => line.title)).toEqual(['2 Cartrons normals']);
    expect(item?.readyAt).toBe(NOW);
    const collected = withHandedOver(ready, NOW, item?.lineIds);
    expect(collected.status).toBe('handedOver');
  });

  it('gives the cards while the bar still prepares the rest, which stays in the queue', () => {
    const placed = order(34, 'pickup', [{ entry: 'Cervesa' }, card]);
    // The cards are ready: the number is on the board, so the customer may come for them now.
    const [item] = readyShelf([placed], BAR, QUINA);
    expect(item).toMatchObject({ collectable: true, lineIds: [lineId(placed, 1)], waitingStations: [BAR] });
    // The queue's ticket holds only what the bar prepares.
    const [ticket] = stationQueue([placed], BAR);
    expect(ticket?.lines.map((line) => line.id)).toEqual([lineId(placed, 0)]);
    expect(ticket?.otherStations).toEqual([]);

    const collected = withHandedOver(placed, NOW, item?.lineIds);
    expect(collected.status).toBe('placed');
    expect(readyShelf([collected], BAR, QUINA)).toEqual([]);
    expect(stationQueue([collected], BAR).map((other) => other.number)).toEqual([34]);
    // When the beer is ready, it's on the shelf with nothing left to give.
    const [beer] = readyShelf([withTicketReady(collected, BAR, NOW)], BAR, QUINA);
    expect(beer).toMatchObject({ lineIds: [lineId(placed, 0)], toGive: [] });
  });

  it('lists the cards on every preparing station’s shelf, until one hands them over', () => {
    const placed = order(35, 'pickup', [{ entry: 'Cervesa' }, { entry: 'Patates xips', at: 'kitchen' }, card]);
    const atBar = readyShelf([placed], BAR, TWO_PREPARING);
    const atKitchen = readyShelf([placed], KITCHEN, TWO_PREPARING);
    expect(atBar.map((item) => item.lineIds)).toEqual([[lineId(placed, 2)]]);
    expect(atKitchen.map((item) => item.lineIds)).toEqual([[lineId(placed, 2)]]);
    expect(atBar[0]?.waitingStations).toEqual([BAR, KITCHEN]);

    const kitchenReady = withTicketReady(placed, KITCHEN, NOW);
    const [crisps] = readyShelf([kitchenReady], KITCHEN, TWO_PREPARING);
    expect(crisps?.lineIds).toEqual([lineId(placed, 1), lineId(placed, 2)]);
    // The kitchen hands the cards over with the crisps: the bar no longer has them to give.
    const collected = withHandedOver(kitchenReady, NOW, crisps?.lineIds);
    expect(readyShelf([collected], BAR, TWO_PREPARING)).toEqual([]);
    expect(stationQueue([collected], BAR).map((ticket) => ticket.number)).toEqual([35]);
  });

  it('shows the age reminder, collection method and ready extras on the final preparation ticket', () => {
    const table = { table: CACTUS, label: '🌵' };
    const placed = order(45, table, [{ entry: 'Cervesa' }, card]);
    const [ticket] = stationQueue([{ ...placed, handoverPayment: { method: 'card' } }], BAR);
    expect(ticket).toMatchObject({
      dispatchable: true,
      alcohol: true,
      payment: { method: 'card' },
      paymentPending: false,
    });
    expect(ticket?.toGive.map((line) => line.title)).toEqual(['2 Cartrons normals']);
    expect(stationQueue([order(46, 'pickup', [{ entry: 'Cervesa' }])], BAR)[0]?.dispatchable).toBe(false);
    const mixed = order(47, table, [{ entry: 'Cervesa' }, { entry: 'Patates xips', at: 'kitchen' }]);
    expect(stationQueue([mixed], BAR)[0]?.dispatchable).toBe(false);
    const kitchen = withTicketReady(mixed, KITCHEN, NOW);
    expect(stationQueue([kitchen], BAR)[0]?.dispatchable).toBe(true);
    expect(stationQueue([optimisticTake(kitchen, MARC, NOW)], BAR)[0]?.dispatchable).toBe(false);
  });

  it('lists the cards on a delivery, for whoever takes it, until a member carries them', () => {
    const table = { table: CACTUS, label: '🌵' };
    const placed = withTicketReady(order(36, table, [{ entry: 'Cervesa' }, card]), BAR, NOW);
    const [item] = readyShelf([placed], BAR, QUINA);
    expect(item).toMatchObject({ collectable: false, takenBy: undefined });
    expect(item?.toGive.map((line) => line.title)).toEqual(['2 Cartrons normals']);
    // Marc takes all of it: he has the cards, so the bar has nothing more to give.
    const taken = optimisticTake(placed, MARC, NOW);
    const [carried] = readyShelf([taken], BAR, QUINA);
    expect(carried).toMatchObject({ takenBy: MARC, toGive: [] });
    // «Lliurar» still names the cards he carries: they're delivered with the rest.
    expect(carried?.lineIds).toEqual(taken.lines.map((line) => line.id));
    // A card-only delivery that a member carries has nothing left at the bar.
    const cardsOnly = optimisticTake(order(37, table, [card]), MARC, NOW);
    expect(readyShelf([cardsOnly], BAR, QUINA)).toEqual([]);
  });

  it('lists a station’s own cards when it prepares nothing itself', () => {
    const cards = order(38, 'pickup', [card]);
    const [item] = readyShelf([cards], CARDS, QUINA);
    expect(item?.toGive.map((line) => line.id)).toEqual([lineId(cards, 0)]);
    expect(item?.lineIds).toEqual([lineId(cards, 0)]);
  });

  it('hands out only what’s still to hand over, ready, at a station that prepares nothing', () => {
    expect([...nonPreparingStations(TWO_PREPARING)]).toEqual([CARDS]);
    const handedOut = nonPreparingStations(QUINA);
    const placed = order(39, 'pickup', [{ entry: 'Cervesa' }, card, { entry: 'Aigua', at: 'cards', removed: 'other' }]);
    expect(linesToHandOut(placed, handedOut).map((line) => line.id)).toEqual([lineId(placed, 1)]);
    const handed = withHandedOver(placed, NOW, [lineId(placed, 1)]);
    expect(linesToHandOut(handed, handedOut)).toEqual([]);
    expect(linesToHandOut(placed, new Set())).toEqual([]);
  });
});
