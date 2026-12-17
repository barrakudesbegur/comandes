import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import type { Order } from '../src/lib/api/index.ts';
import {
  applyCustomerEvent,
  lineProgress,
  lineProgressTag,
  NO_ORDERS,
  onItsWayCount,
  openUnpaidBalances,
  orderList,
  lineDetail,
  lineTitle,
  orderSummary,
  orderView,
  readyCount,
  upsertOrder,
} from '../src/lib/orders.ts';
import { id, order, tableId } from './fixtures.ts';

const at = '2026-12-27T20:05:00.000Z';

describe("the customer stream's reducer", () => {
  it('takes a snapshot as the whole truth', () => {
    const state = applyCustomerEvent(upsertOrder(NO_ORDERS, order({ id: id('order', 9), version: 1 })), {
      type: 'snapshot',
      seq: 40,
      at,
      orders: [order()],
    });
    expect(Object.keys(state.byId)).toEqual([id('order', 1), id('order', 9)]);
    expect(state.seq).toBeGreaterThanOrEqual(40);
  });

  it('applies newer versions and drops late, older ones', () => {
    let state = applyCustomerEvent(NO_ORDERS, { type: 'snapshot', seq: 10, at, orders: [order()] });
    state = applyCustomerEvent(state, {
      type: 'order.ready',
      seq: 11,
      at,
      order: order({ status: 'ready', version: 2, seq: 11 }),
    });
    expect(state.byId[id('order', 1)]?.status).toBe('ready');
    // A REST answer that crossed the stream: version 1 again.
    state = upsertOrder(state, order({ status: 'placed', version: 1 }));
    expect(state.byId[id('order', 1)]?.status).toBe('ready');
    expect(state.seq).toBe(11);
  });

  it('lists newest first', () => {
    const state = [order({ id: id('order', 2), createdAt: '2026-12-27T21:00:00.000Z' }), order()].reduce(
      upsertOrder,
      NO_ORDERS,
    );
    expect(orderList(state).map((o) => o.id)).toEqual([id('order', 2), id('order', 1)]);
  });
});

describe('what the order page says', () => {
  it('a placed pickup: received, and the number to listen for', () => {
    const view = orderView(order());
    expect(view.headline).toBe('Rebuda');
    expect(view.detail).toContain('Et cridarem pel 12');
    expect(view.detail).toContain('La pagues en rebre-la: 5,00');
    expect(view.steps.map((step) => step.state)).toEqual(['current', 'todo', 'todo']);
    expect(view.canCancel).toBe(true);
    expect(view.payment).toEqual({ label: 'Per pagar', tone: 'warn' });
  });

  it('a ready pickup: come and collect, with no word about ID (the no-under-18 sign on the line says it)', () => {
    const view = orderView(order({ status: 'ready' }));
    expect(view.headline).toBe('Llesta, passa a recollir-la');
    expect(view.detail).toBe('A la barra, digues el número 12. La pagues en rebre-la: 5,00\u00a0€.');
    expect(view.detail).not.toContain('DNI');
    expect(view.canCancel).toBe(false);
    expect(view.tone).toBe('ok');
  });

  it('a delivery taken by a member: on its way to the table', () => {
    const taken = { memberId: id('member', 1), at };
    const base = order();
    const view = orderView(
      order({
        status: 'ready',
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: tableId('k7m2q'), tableLabel: '🌵' } },
        lines: base.lines.map((line) => ({ ...line, readyAt: at, taken })),
        taken,
      }),
    );
    expect(view.headline).toBe('De camí');
    expect(view.detail).toContain('a la taula 🌵');
    expect(view.detail).not.toContain('DNI');
    expect(view.steps.map((step) => step.state)).toEqual(['done', 'done', 'current', 'todo']);
  });

  it('a pickup with a location says a member brings it if they don’t come', () => {
    const view = orderView(
      order({
        handover: {
          kind: 'pickup',
          destination: { kind: 'table', tableId: tableId('b3b3b'), tableLabel: 'B3' },
        },
      }),
    );
    expect(view.handoverLine).toBe('La recolliràs a la barra. Si no passes, te la portem a la taula B3.');
    expect(view.broughtNote).toBe('');
    expect(orderView(order()).handoverLine).toBe('La recolliràs a la barra');
  });

  it('a pickup brought straight away (ADR 0014): «Te la portem», then the delivery’s stages', () => {
    const view = orderView(
      order({
        handover: {
          kind: 'delivery',
          destination: { kind: 'table', tableId: tableId('b3b3b'), tableLabel: 'B3' },
          fromPickup: { memberId: id('member', 1), at },
        },
      }),
    );
    expect(view.broughtNote).toBe('Te la portem a la taula B3');
    expect(view.headline).toBe('Rebuda');
    expect(view.detail).toContain('Te la portem a la taula B3.');
    expect(view.steps.map((step) => step.label)).toEqual(['Rebuda', 'Llesta', 'De camí', 'Lliurada']);
  });

  it('a pickup brought after it waited ready: «No t’hem vist», and nothing once it’s handed over', () => {
    const base = order();
    const brought = order({
      status: 'ready',
      readyAt: '2026-12-27T20:00:00.000Z',
      handover: {
        kind: 'delivery',
        destination: { kind: 'table', tableId: tableId('b3b3b'), tableLabel: 'B3' },
        fromPickup: { memberId: id('member', 1), at },
      },
      lines: base.lines.map((line) => ({ ...line, readyAt: '2026-12-27T20:00:00.000Z' })),
    });
    const view = orderView(brought);
    expect(view.broughtNote).toBe("No t'hem vist: te la portem a la taula B3");
    expect(view.headline).toBe('Llesta');
    expect(orderView({ ...brought, status: 'handedOver' }).broughtNote).toBe('');
  });

  it('cancelled by the customer after paying: says the money comes back', () => {
    const view = orderView(
      order({
        status: 'cancelled',
        cancellation: { kind: 'cancelled', by: 'customer' },
        paymentState: 'paid',
        refunded: true,
        money: { ...order().money, paidCents: cents(0), refundedCents: cents(500) },
      }),
    );
    expect(view.headline).toBe('Cancel·lada');
    // Amounts carry a non-breaking space before the euro sign.
    expect(view.detail).toBe("L'has cancel·lada tu. Et tornem 5,00\u00a0€.");
    expect(view.live).toBe(false);
  });

  it('rejected by the bar: shows its reason', () => {
    const view = orderView(
      order({ status: 'cancelled', cancellation: { kind: 'rejected', by: 'member', reason: "S'ha acabat el gel" } }),
    );
    expect(view.detail).toBe("La barra l'ha cancel·lada: S'ha acabat el gel. No has de pagar res.");
  });

  it('on hold: a member comes wherever they said they’d be, else they pay at the bar', () => {
    const hold = { at: '2026-12-27T20:00:00.000Z' };
    const spot = { kind: 'table', tableId: tableId('k7m2q'), tableLabel: '12' } as const;
    expect(orderView(order({ hold, handover: { kind: 'pickup', destination: spot } })).headline).toBe(
      'Ara passem a cobrar-te',
    );
    expect(orderView(order({ hold, handover: { kind: 'pickup' } })).headline).toBe('Paga-la a la barra');
  });

  it('collected first: «Pagada» is a step, current once paid; not when the bar trusted them', () => {
    const hold = { at: '2026-12-27T20:00:00.000Z' };
    const held = orderView(order({ hold, handover: { kind: 'pickup' } }));
    expect(held.steps.map((step) => `${step.label}:${step.state}`)).toEqual([
      'Rebuda:current',
      'Pagada:todo',
      'Llesta:todo',
      'Lliurada:todo',
    ]);
    const paid = orderView(
      order({
        releasedAt: '2026-12-27T20:04:00.000Z',
        paymentState: 'paid',
        handover: { kind: 'pickup' },
      }),
    );
    expect(paid.headline).toBe('Pagada');
    expect(paid.steps.map((step) => `${step.label}:${step.state}`)).toEqual([
      'Rebuda:done',
      'Pagada:current',
      'Llesta:todo',
      'Lliurada:todo',
    ]);
    const trusted = orderView(order({ releasedAt: '2026-12-27T20:04:00.000Z', handover: { kind: 'pickup' } }));
    expect(trusted.steps.map((step) => step.label)).toEqual(['Rebuda', 'Llesta', 'Lliurada']);
  });

  it('rejected with a reason that ends its sentence: one full stop', () => {
    const reason = "Hem vingut a cobrar-te i no t'hem trobat.";
    const view = orderView(order({ status: 'cancelled', cancellation: { kind: 'rejected', by: 'member', reason } }));
    expect(view.detail).toBe(
      "La barra l'ha cancel·lada: Hem vingut a cobrar-te i no t'hem trobat. No has de pagar res.",
    );
  });

  it('awaiting payment with none on its way: still to pay, and until when it’s kept', () => {
    const view = orderView(
      order({ status: 'awaitingPayment', paymentChoice: 'payNow', expiresAt: '2026-12-27T20:15:00.000Z' }),
    );
    expect(view).toMatchObject({
      headline: 'Falta pagar-la',
      detail: 'Te la guardem fins a les 21:15.',
      payment: { label: 'Per pagar', tone: 'warn' },
      canCancel: true,
    });
    expect(view.steps.every((step) => step.state === 'todo')).toBe(true);
  });

  it('on hold: what happens next, and never that it’s being prepared', () => {
    const hold = { at };
    const delivery = { kind: 'delivery', destination: { kind: 'place', place: 'Al costat de l’escenari' } } as const;
    const brought = orderView(order({ hold, handover: delivery }));
    expect(brought).toMatchObject({
      headline: 'Ara passem a cobrar-te',
      detail: 'Quan estigui pagada, la preparem.',
      payment: { label: 'Per pagar' },
    });
    expect(orderView(order({ hold })).headline).toBe('Paga-la a la barra');
    // Let through: the usual.
    expect(orderView(order({ releasedAt: at })).detail).toContain('La barra ja la prepara.');
  });

  it('summarises the lines by their line names, with the plural', () => {
    expect(orderSummary(order())).toBe('2 Cerveses');
  });

  it('names a line in one go, with the other picks and the note after it', () => {
    const [beer] = order().lines;
    if (beer?.kind !== 'menuEntry') throw new Error('No line');
    const gintonic = {
      ...beer,
      productName: 'Combinat',
      variantName: 'Gin',
      options: [
        { optionId: id('option', 1), optionGroupId: id('optionGroup', 1), name: 'Tònica', priceDeltaCents: cents(0) },
      ],
      lineName: { one: 'Gintònic', other: 'Gintònics' },
      otherPicks: [],
      quantity: 1,
      note: 'Poc gel',
    };
    expect(lineTitle(gintonic)).toBe('Gintònic');
    expect(lineDetail(gintonic)).toBe('Poc gel');
    const rum = {
      ...gintonic,
      lineName: { one: 'Combinat de rom', other: 'Combinats de rom' },
      otherPicks: ['Coca-Cola'],
    };
    expect(lineTitle({ ...rum, quantity: 3 })).toBe('3 Combinats de rom');
    expect(lineDetail(rum)).toBe('Coca-Cola · Poc gel');
    const chips = { ...beer, lineName: { one: 'Patates xips', other: 'Patates xips' }, quantity: 2 };
    expect(lineTitle(chips)).toBe('2 × Patates xips');
  });
});

describe('what a customer owes already', () => {
  it('counts only open orders paid at handover that still owe something', () => {
    const balances = openUnpaidBalances([
      order(),
      order({ id: id('order', 2), paymentChoice: 'payNow' }),
      order({ id: id('order', 3), status: 'handedOver' }),
    ]);
    expect(balances).toEqual([500]);
  });
});

describe('an order handed over in parts', () => {
  const base = order();
  const beer = base.lines[0];
  if (beer?.kind !== 'menuEntry') throw new Error('No line');
  const bikini = { ...beer, id: id('line', 2), productName: 'Bikini', alcohol: false };
  const by = { memberId: id('member', 1), at };
  interface Marks {
    readonly readyAt?: string;
    readonly taken?: typeof by;
    readonly handedOver?: typeof by;
  }
  const twoLines = (beerMarks: Marks, bikiniMarks: Marks, overrides: Partial<Order> = {}): Order =>
    order({
      lines: [
        { ...beer, ...beerMarks },
        { ...bikini, ...bikiniMarks },
      ],
      ...overrides,
    });
  const table: Order['handover'] = {
    kind: 'delivery',
    destination: { kind: 'table', tableId: tableId('k7m2q'), tableLabel: '🌵' },
  };

  it('says a part is ready to collect while the rest is made, and shows where each line is', () => {
    const partly = twoLines({ readyAt: at }, {});
    const view = orderView(partly);
    expect(view.headline).toBe('Una part llesta');
    expect(view.detail).toContain('Passa a recollir-la: digues el número 12. La resta, de seguida.');
    expect(view.showLineProgress).toBe(true);
    expect(view.partNote).toBe('');
    expect(readyCount(partly)).toBe(1);
    const [first, second] = partly.lines;
    if (first === undefined || second === undefined) throw new Error('No lines');
    expect(lineProgressTag(partly, lineProgress(partly, first))).toEqual({ label: 'Passa a recollir-ho', tone: 'ok' });
    expect(lineProgressTag(partly, lineProgress(partly, second))).toEqual({ label: 'En preparació', tone: 'neutral' });
  });

  it('says what was brought and what is still coming, and no longer offers to cancel', () => {
    const partly = twoLines({ readyAt: at, handedOver: by }, {}, { handover: table });
    const view = orderView(partly);
    expect(view.headline).toBe('Rebuda');
    expect(view.partNote).toBe('Ja tens una part. La resta, de seguida.');
    expect(view.canCancel).toBe(false);
    const [first] = partly.lines;
    if (first === undefined) throw new Error('No line');
    expect(lineProgressTag(partly, lineProgress(partly, first))).toEqual({ label: 'Lliurat', tone: 'ok' });
  });

  it('shows a ready part on its way once a member takes it', () => {
    const mark = { memberId: id('member', 1), at };
    const taken = twoLines({ readyAt: at, taken: mark }, {}, { handover: table, taken: mark });
    expect(orderView(taken).headline).toBe('Una part de camí');
    expect(orderView(taken).detail).toContain('La resta, de seguida.');
    const [first, second] = taken.lines;
    if (first === undefined || second === undefined) throw new Error('No lines');
    expect(lineProgress(taken, first)).toBe('onItsWay');
    expect(lineProgress(taken, second)).toBe('preparing');
  });

  it('says «De camí» only of what the member carries: a line ready after they left reads ready', () => {
    const mark = { memberId: id('member', 1), at };
    // The beer left with a member; the bikini got ready afterwards and waits at the bar.
    const split = twoLines(
      { readyAt: at, taken: mark },
      { readyAt: at },
      { status: 'ready', handover: table, taken: mark },
    );
    const view = orderView(split);
    expect(view.headline).toBe('Una part de camí');
    expect(view.detail).toBe('Arriba ara a la taula 🌵. La resta, de seguida. La pagues en rebre-la: 5,00\u00a0€.');
    expect(view.steps.map((step) => step.state)).toEqual(['done', 'current', 'todo', 'todo']);
    expect(view.showLineProgress).toBe(true);
    const [beerLine, bikiniLine] = split.lines;
    if (beerLine === undefined || bikiniLine === undefined) throw new Error('No lines');
    expect(lineProgressTag(split, lineProgress(split, beerLine))).toEqual({ label: 'De camí', tone: 'info' });
    expect(lineProgressTag(split, lineProgress(split, bikiniLine))).toEqual({ label: 'Llest', tone: 'ok' });
    expect(onItsWayCount(split)).toBe(1);
  });

  it('does not read a handed-over line as on its way, though it keeps who brought it', () => {
    const mark = { memberId: id('member', 1), at };
    const partly = twoLines({ readyAt: at, taken: mark, handedOver: by }, {}, { handover: table });
    const [first] = partly.lines;
    if (first === undefined) throw new Error('No line');
    expect(lineProgress(partly, first)).toBe('handedOver');
    expect(orderView(partly).headline).toBe('Rebuda');
  });

  it('calls a collected pickup line «Recollit», and keeps whole orders as they were', () => {
    const partly = twoLines({ readyAt: at, handedOver: by }, { readyAt: at }, { status: 'ready' });
    const [first] = partly.lines;
    if (first === undefined) throw new Error('No line');
    expect(lineProgressTag(partly, lineProgress(partly, first))).toEqual({ label: 'Recollit', tone: 'ok' });
    expect(orderView(partly).headline).toBe('Llesta, passa a recollir-la');
    expect(orderView(order()).showLineProgress).toBe(false);
  });

  it('applies a part’s change from the stream like any other', () => {
    let state = applyCustomerEvent(NO_ORDERS, { type: 'snapshot', seq: 10, at, orders: [order()] });
    state = applyCustomerEvent(state, {
      type: 'order.updated',
      seq: 11,
      at,
      order: twoLines({ readyAt: at }, {}, { version: 2, seq: 11 }),
    });
    expect(state.byId[id('order', 1)]?.lines[0]?.readyAt).toBe(at);
  });
});
