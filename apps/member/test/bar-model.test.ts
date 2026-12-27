import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';

import { createFakeBar } from '../src/features/bar/fake.ts';
import {
  DEMO_BARRA,
  DEMO_CUINA,
  DEMO_EVENT_ID,
  demoOrder,
  demoOrders,
  type DemoOrder,
} from '../src/features/bar/fixtures.ts';
import {
  AGE_LATE_MINUTES,
  AGE_WARN_MINUTES,
  ageLevel,
  ageMinutes,
  completesOrder,
  allDayCounts,
  applyIntents,
  arrivals,
  isNewTicket,
  readyShelf,
  stationQueue,
  withHandedOver,
  withTicketReady,
  withTicketUnready,
} from '../src/features/bar/model.ts';
import { allStruck, pruneStrikes, toggleStrike } from '../src/features/bar/strikes.ts';

const NOW = Date.parse('2026-12-27T22:00:00.000Z');
const at = new Date(NOW).toISOString();

function order(spec: Partial<DemoOrder> & Pick<DemoOrder, 'n' | 'lines'>, seq = 1) {
  return demoOrder({ number: spec.n, handover: { kind: 'pickup' }, paid: true, minutesAgo: 1, ...spec }, NOW, seq);
}

describe('the station queue', () => {
  it('has one ticket per order still preparing here, oldest first', () => {
    const queue = stationQueue(demoOrders(NOW), DEMO_BARRA);
    expect(queue.map((ticket) => ticket.number)).toEqual([14, 17, 19, undefined, 23, 24]);
    expect(queue.every((ticket) => ticket.stationId === DEMO_BARRA)).toBe(true);
  });

  it('shows only this station’s lines, by their line names, with the other picks and notes', () => {
    const [ticket] = stationQueue(demoOrders(NOW), DEMO_BARRA);
    expect(ticket?.lines.map((line) => [line.quantity, line.title, line.otherPicks, line.note])).toEqual([
      [3, '3 Cerveses', [], undefined],
      [1, 'Gintònic', [], undefined],
      [1, 'Fanta de taronja', [], 'Sense gel'],
    ]);
    // The pizza is the kitchen's: «També a Cuina».
    expect(ticket?.otherStations).toEqual([DEMO_CUINA]);
    expect(stationQueue(demoOrders(NOW), DEMO_CUINA).map((other) => other.number)).toEqual([14, 16]);
  });

  it('says what an unpaid ticket still owes', () => {
    const jordi = stationQueue(demoOrders(NOW), DEMO_BARRA).find((ticket) => ticket.number === 17);
    expect(jordi?.paymentState).toBe('unpaid');
    expect(jordi?.owedCents).toBe(750);
    expect(jordi?.handover).toEqual({ kind: 'pickup' });
    expect(jordi?.customerName).toBe('Jordi');
  });

  it('leaves out removed lines, and tickets with nothing left to prepare', () => {
    const base = order({
      n: 40,
      lines: [
        { product: 'Cervesa', quantity: 1 },
        { product: 'Aigua', quantity: 1 },
      ],
    });
    const removal = { reason: 'cancelled' as const, memberId: exampleId('member'), at };
    const [beer, water] = base.lines;
    if (beer === undefined || water === undefined) throw new Error('two lines');
    const oneRemoved = { ...base, lines: [{ ...beer, removed: removal }, water] };
    expect(stationQueue([oneRemoved], DEMO_BARRA)[0]?.lines.map((line) => line.title)).toEqual(['Aigua']);
    const allRemoved = {
      ...base,
      lines: [
        { ...beer, removed: removal },
        { ...water, removed: removal },
      ],
    };
    expect(stationQueue([allRemoved], DEMO_BARRA)).toEqual([]);
  });
});

describe('ticket state', () => {
  const two = order({
    n: 41,
    lines: [
      { product: 'Cervesa', quantity: 2 },
      { product: 'Tall de pizza', quantity: 1, variant: 'Formatges' },
    ],
  });

  it('«Llest» makes the ticket ready; the order once every station is', () => {
    const barReady = withTicketReady(two, DEMO_BARRA, at);
    expect(barReady.status).toBe('placed');
    expect(barReady.tickets.find((ticket) => ticket.stationId === DEMO_BARRA)).toMatchObject({
      status: 'ready',
      readyAt: at,
    });
    const allReady = withTicketReady(barReady, DEMO_CUINA, at);
    expect(allReady.status).toBe('ready');
    expect(allReady.readyAt).toBe(at);
  });

  it('«Desfer» puts the ticket back, and a ready order back to placed', () => {
    const ready = withTicketReady(withTicketReady(two, DEMO_BARRA, at), DEMO_CUINA, at);
    const undone = withTicketUnready(ready, DEMO_BARRA);
    expect(undone.status).toBe('placed');
    expect(undone.readyAt).toBeUndefined();
    expect(undone.tickets.find((ticket) => ticket.stationId === DEMO_BARRA)?.status).toBe('preparing');
    expect(undone.tickets.find((ticket) => ticket.stationId === DEMO_CUINA)?.status).toBe('ready');
  });

  it('hands an on-the-spot order over by itself when its last ticket is ready', () => {
    const spot = demoOrder(
      {
        n: 42,
        handover: { kind: 'now', member: 'Pau' },
        paid: true,
        minutesAgo: 2,
        lines: [
          { product: 'Cervesa', quantity: 2 },
          { product: 'Tall de pizza', quantity: 1, variant: 'Formatges' },
        ],
      },
      NOW,
      1,
    );
    const [ticket] = stationQueue([spot], DEMO_BARRA);
    expect(ticket?.number).toBeUndefined();
    expect(ticket?.placedBy).toBe(spot.placedBy?.memberId);
    expect(completesOrder(spot, DEMO_BARRA)).toBe(false);
    const barReady = withTicketReady(spot, DEMO_BARRA, at);
    expect(barReady.status).toBe('placed');
    // While the kitchen works, the bar's shelf shows who waits; never a «Recollida».
    expect(readyShelf([barReady], DEMO_BARRA)).toMatchObject([{ waitingStations: [DEMO_CUINA], collectable: false }]);
    expect(completesOrder(barReady, DEMO_CUINA)).toBe(true);
    const done = withTicketReady(barReady, DEMO_CUINA, at);
    expect(done.status).toBe('handedOver');
    expect(done.handedOverAt).toBe(at);
    expect(readyShelf([done], DEMO_BARRA)).toEqual([]);
  });

  it('undoes only this tap’s lines and never projects a stale undo over a later change', () => {
    const original = order({
      n: 41,
      lines: [
        { product: 'Aigua', quantity: 1 },
        { product: 'Cervesa', quantity: 1 },
      ],
    });
    const ready = withTicketReady(original, DEMO_BARRA, at);
    const lineIds = original.lines.slice(0, 1).map((line) => line.id);
    const undo = {
      kind: 'unready' as const,
      orderId: original.id,
      stationId: DEMO_BARRA,
      lineIds,
      version: ready.version,
    };
    const updated = applyIntents([ready], [undo], at);
    expect(stationQueue(updated, DEMO_BARRA)[0]?.lines.map((line) => line.id)).toEqual(lineIds);
    const changed = { ...ready, version: ready.version + 1 };
    expect(applyIntents([changed], [undo], at)[0]).toBe(changed);
  });

  it('ignores changes that don’t apply', () => {
    expect(withTicketUnready(two, DEMO_BARRA)).toBe(two);
    expect(withHandedOver(two, at)).toBe(two);
    const handed = withHandedOver(withTicketReady(withTicketReady(two, DEMO_BARRA, at), DEMO_CUINA, at), at);
    expect(handed.status).toBe('handedOver');
    expect(withTicketReady(handed, DEMO_BARRA, at)).toBe(handed);
  });

  it('lays pending changes over the server’s orders, in the order they were made', () => {
    const orders = demoOrders(NOW);
    const ticket = stationQueue(orders, DEMO_BARRA).find((candidate) => candidate.number === 17);
    if (ticket === undefined) throw new Error('ticket 17');
    const ready = { kind: 'ready' as const, orderId: ticket.orderId, stationId: DEMO_BARRA };
    const unready = { kind: 'unready' as const, orderId: ticket.orderId, stationId: DEMO_BARRA };

    const afterReady = applyIntents(orders, [ready], at);
    expect(stationQueue(afterReady, DEMO_BARRA).map((candidate) => candidate.number)).not.toContain(17);
    expect(readyShelf(afterReady, DEMO_BARRA).map((item) => item.number)).toContain(17);

    // «Llest» then «Desfer» while both are still on their way: the ticket is back in the queue.
    const afterUndo = applyIntents(orders, [ready, unready], at);
    expect(stationQueue(afterUndo, DEMO_BARRA).map((candidate) => candidate.number)).toContain(17);

    // «Recollida» on the shelf takes it out of the open orders.
    const collected = applyIntents(orders, [ready, { kind: 'handOver', orderId: ticket.orderId }], at);
    expect(collected.some((candidate) => candidate.id === ticket.orderId)).toBe(false);
    expect(applyIntents(orders, [], at)).toBe(orders);
  });
});

describe('the ready shelf', () => {
  it('has ready pickups to collect, deliveries waiting for a member, oldest ready first', () => {
    const shelf = readyShelf(demoOrders(NOW), DEMO_BARRA);
    expect(shelf.map((item) => item.number)).toEqual([10, 11, 13, 16]);
    const [ten, eleven, thirteen, sixteen] = shelf;
    expect(ten?.takenBy).toBe(exampleId('member', 2));
    expect(ten?.collectable).toBe(false);
    expect(eleven?.collectable).toBe(true);
    expect(thirteen?.paymentState).toBe('unpaid');
    // The bar's part of 16 is ready; the kitchen's isn't yet.
    expect(sixteen?.waitingStations).toEqual([DEMO_CUINA]);
    expect(sixteen?.collectable).toBe(false);
  });

  it('says what each order costs, and what is still to charge of it', () => {
    const [ten, , thirteen] = readyShelf(demoOrders(NOW), DEMO_BARRA);
    expect(ten).toMatchObject({ dueCents: 400, owedCents: 0, paymentState: 'paid' });
    expect(thirteen).toMatchObject({ dueCents: 400, owedCents: 400, paymentState: 'unpaid' });
  });
});

describe('all-day counts', () => {
  it('adds up what’s left to prepare by line name, without struck lines', () => {
    const queue = stationQueue(demoOrders(NOW), DEMO_BARRA);
    const counts = allDayCounts(queue);
    expect(counts[0]).toMatchObject({ name: 'Cerveses', quantity: 14 });
    expect(counts.map((row) => [row.name, row.quantity])).toEqual(expect.arrayContaining([['Combinats de rom', 2]]));
    const firstBeer = queue[0]?.lines[0];
    if (firstBeer === undefined) throw new Error('a line');
    const struck = new Set([firstBeer.key]);
    expect(allDayCounts(queue, struck)[0]).toMatchObject({ name: 'Cerveses', quantity: 11 });
  });
});

describe('age timers', () => {
  it('turn amber at 5 minutes and red after 10', () => {
    expect(ageLevel(0)).toBe('ok');
    expect(ageLevel(AGE_WARN_MINUTES - 1)).toBe('ok');
    expect(ageLevel(AGE_WARN_MINUTES)).toBe('warn');
    expect(ageLevel(AGE_LATE_MINUTES)).toBe('warn');
    expect(ageLevel(AGE_LATE_MINUTES + 1)).toBe('late');
  });

  it('count whole minutes since the order was placed', () => {
    const placed = new Date(NOW - 7 * 60_000 - 59_000).toISOString();
    expect(ageMinutes(placed, NOW)).toBe(7);
    expect(ageMinutes(new Date(NOW + 5000).toISOString(), NOW)).toBe(0);
    expect(ageMinutes('not a date', NOW)).toBe(0);
  });

  it('mark a ticket new for its first minute', () => {
    expect(isNewTicket(new Date(NOW - 30_000).toISOString(), NOW)).toBe(true);
    expect(isNewTicket(new Date(NOW - 61_000).toISOString(), NOW)).toBe(false);
  });
});

describe('arrivals', () => {
  it('announce only tickets that weren’t there before, and not the first queue', () => {
    const first = arrivals(new Set(), ['a', 'b'], false);
    expect(first.fresh).toEqual([]);
    const next = arrivals(first.seen, ['a', 'b', 'c'], true);
    expect(next.fresh).toEqual(['c']);
    // «b» was marked ready and came back: no sound.
    expect(arrivals(next.seen, ['a', 'c', 'b'], true).fresh).toEqual([]);
  });
});

describe('struck lines', () => {
  it('toggle, prune to what’s still in the queue, and tell when a ticket is all done', () => {
    const one = toggleStrike(new Set(), 'o:1');
    expect([...one]).toEqual(['o:1']);
    expect([...toggleStrike(one, 'o:1')]).toEqual([]);
    const both = toggleStrike(one, 'o:2');
    expect(allStruck(both, ['o:1', 'o:2'])).toBe(true);
    expect(allStruck(both, ['o:1', 'o:3'])).toBe(false);
    expect(allStruck(both, [])).toBe(false);
    expect([...pruneStrikes(both, new Set(['o:2']))]).toEqual(['o:2']);
    expect(pruneStrikes(both, new Set(['o:1', 'o:2']))).toBe(both);
  });
});

describe('the demo’s fake API', () => {
  it('answers «Llest» and «Desfer» with the order as the server would', async () => {
    const fake = createFakeBar({ now: () => NOW, delayMs: 0 });
    const seventeen = fake.orders().find((candidate) => candidate.number === 17);
    if (seventeen === undefined) throw new Error('order 17');
    const params = { eventId: DEMO_EVENT_ID, orderId: seventeen.id, stationId: DEMO_BARRA };
    const ready = await fake.client.orders.markTicketReady({ params });
    expect(ready.status).toBe('ready');
    expect(ready.version).toBe(seventeen.version + 1);
    expect(ready.seq).toBeGreaterThan(seventeen.seq);
    const undone = await fake.client.orders.undoTicketReady({ params });
    expect(undone.status).toBe('placed');
    const arrived = fake.arrive();
    expect(arrived.number).toBe(25);
    expect(stationQueue(fake.orders(), DEMO_BARRA).at(-1)?.orderId).toBe(arrived.id);
  });
});
