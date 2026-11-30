import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import {
  applyCustomerEvent,
  NO_ORDERS,
  openUnpaidBalances,
  orderList,
  orderSummary,
  orderView,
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

  it('a ready pickup: come and collect, with the ID reminder for alcohol', () => {
    const view = orderView(order({ status: 'ready' }));
    expect(view.headline).toBe('Llesta, passa a recollir-la');
    expect(view.detail).toContain('Porta el DNI');
    expect(view.canCancel).toBe(false);
    expect(view.tone).toBe('ok');
  });

  it('a delivery taken by a member: on its way to the table', () => {
    const view = orderView(
      order({
        status: 'ready',
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: tableId('k7m2q'), tableLabel: '🌵' } },
        taken: { memberId: id('member', 1), at },
      }),
    );
    expect(view.headline).toBe('De camí');
    expect(view.detail).toContain('a la taula 🌵');
    expect(view.steps.map((step) => step.state)).toEqual(['done', 'done', 'current', 'todo']);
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

  it('awaiting payment: no number yet', () => {
    const view = orderView(order({ status: 'awaitingPayment', paymentChoice: 'payNow' }));
    expect(view.headline).toBe('Confirmant el pagament…');
    expect(view.steps.every((step) => step.state === 'todo')).toBe(true);
  });

  it('summarises the lines', () => {
    expect(orderSummary(order())).toBe('2 × Cervesa');
  });
});

describe('the unpaid limits input', () => {
  it('counts only open orders paid at handover that still owe something', () => {
    const balances = openUnpaidBalances([
      order(),
      order({ id: id('order', 2), paymentChoice: 'payNow' }),
      order({ id: id('order', 3), status: 'handedOver' }),
    ]);
    expect(balances).toEqual([500]);
  });
});
