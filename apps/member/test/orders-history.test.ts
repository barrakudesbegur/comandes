import { describe, expect, it } from 'vitest';

import { cents, createIdFactory } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { at, makeOrder } from '../src/features/orders/dev/fixtures.ts';
import { historyLabel } from '../src/features/orders/history.ts';

type Entry = NonNullable<Order['history']>[number];
type Payment = Order['payments'][number];
type Refund = Order['refunds'][number];

const newId = createIdFactory({ now: () => Date.parse(at(30)), randomBytes: (length) => new Uint8Array(length) });

const base = makeOrder({
  n: 92,
  status: 'handedOver',
  where: 'pickup',
  minutes: 1,
  lines: [{ entry: 'Cervesa', qty: 1 }],
  payments: [{ method: 'customerPhone', amount: 250, minutes: 2 }],
});

function payment(status: Payment['status'], minutes?: number): Payment {
  const [first] = base.payments;
  if (first === undefined) throw new Error('The fixture has one payment');
  const { succeededAt: _succeededAt, ...rest } = first;
  return { ...rest, status, ...(minutes === undefined ? {} : { succeededAt: at(minutes) }) };
}

function refund(status: Refund['status'], minutes?: number): Refund {
  return {
    id: newId('refund'),
    orderId: base.id,
    paymentId: payment('succeeded').id,
    method: 'customerPhone',
    lineIds: [],
    route: 'redsys',
    reason: 'mistake',
    amountCents: cents(250),
    status,
    createdAt: at(4),
    ...(minutes === undefined ? {} : { succeededAt: at(minutes) }),
  };
}

const entry = (type: Entry['type'], minutes: number): Entry => ({ seq: 9, type, at: at(minutes) });
const label = (order: Partial<Order>, step: Entry): string => historyLabel({ ...base, ...order }, step);

describe('a payment’s step in the history', () => {
  it('reads «Cobrada» when that’s when it was paid', () => {
    expect(label({ payments: [payment('succeeded', 3)] }, entry('payment.updated', 3))).toBe('Cobrada');
  });

  it('never reads «Cobrada» when the try failed or was cancelled', () => {
    for (const status of ['failed', 'cancelled'] as const) {
      expect(label({ payments: [payment(status)] }, entry('payment.updated', 3))).toBe('Cobrament no fet');
    }
  });

  it('tells a failed try from the one that paid after it', () => {
    const payments = [payment('failed'), payment('succeeded', 5)];
    expect(label({ payments }, entry('payment.updated', 3))).toBe('Cobrament no fet');
    expect(label({ payments }, entry('payment.updated', 5))).toBe('Cobrada');
  });

  it('says only that something changed when it can’t tell', () => {
    expect(label({ payments: [payment('succeeded', 3)] }, entry('payment.updated', 8))).toBe('Canvi');
  });
});

describe('a refund’s step in the history', () => {
  it('reads «Retornada» only when the money went back', () => {
    expect(label({ refunds: [refund('succeeded', 6)] }, entry('refund.updated', 6))).toBe('Retornada');
    expect(label({ refunds: [refund('failed')] }, entry('refund.updated', 6))).toBe('Retorn no fet');
  });
});

describe('the other steps', () => {
  it('keep their own label', () => {
    expect(label({}, entry('order.placed', 1))).toBe('Rebuda');
    expect(label({}, entry('payment.created', 2))).toBe('Cobrament');
  });
});
