import { describe, expect, it } from 'vitest';

import { Order as OrderSchema } from '@comandes/contract';
import { cents, createIdFactory, type LineId } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { at, BAR, fixtureId, LAIA, makeOrder, type OrderSpec } from '../src/features/orders/dev/fixtures.ts';
import { withMoney } from '../src/features/orders/model.ts';
import {
  bodyCents,
  canRefund,
  cashOut,
  checkPick,
  optimisticRefund,
  pickedCents,
  pickedSummary,
  REFUND_NOTE_MAX,
  refundableCents,
  refundableLines,
  refundBody,
  refundRoutesFor,
  unitsCents,
  type RefundBody,
  type RefundPick,
} from '../src/features/orders/refund.ts';

const newId = createIdFactory({ now: () => Date.parse(at(30)), randomBytes: (length) => new Uint8Array(length) });

/** A sale at the bar: 2 × Cervesa (5,00 €) and a Refresc (2,00 €), handed over, paid as given. */
function sale(
  payments: NonNullable<OrderSpec['payments']>,
  lines: OrderSpec['lines'] = [
    { entry: 'Cervesa', qty: 2 },
    { entry: 'Refresc', variant: 'Coca-Cola' },
  ],
): Order {
  return makeOrder({ n: 90, status: 'handedOver', where: 'onTheSpot', by: LAIA, minutes: 1, lines, payments });
}

function lineOf(order: Order, index: number) {
  const line = order.lines[index];
  if (line === undefined) throw new Error(`No line ${String(index)}`);
  return line;
}

const units = (...entries: [LineId, number][]): RefundPick => ({ kind: 'lines', units: new Map(entries) });
const amount = (value: number): RefundPick => ({ kind: 'amount', amountCents: cents(value) });

const cashSale = sale([{ method: 'cash', amount: 700, minutes: 2 }]);
const beer = lineOf(cashSale, 0);
const soda = lineOf(cashSale, 1);

function refund(order: Order, body: RefundBody, approverId = fixtureId('member', 6)): Order {
  return optimisticRefund(order, { body, memberId: LAIA, approverId, now: at(30), newId: () => newId('refund') });
}

describe('what can go back', () => {
  it('is what the succeeded payments took, less the refunds that have not failed', () => {
    expect(refundableCents(cashSale)).toBe(700);
    expect(canRefund(cashSale)).toBe(true);
    const unpaid = sale([]);
    expect(refundableCents(unpaid)).toBe(0);
    expect(canRefund(unpaid)).toBe(false);
    const pendingCard = {
      ...cashSale,
      payments: cashSale.payments.map((payment) => ({ ...payment, status: 'pending' as const })),
    };
    expect(canRefund(pendingCard)).toBe(false);
  });

  it('counts a failed refund as money still there, so it can be tried again', () => {
    const tried = refund(cashSale, { kind: 'amount', amountCents: cents(700), reason: 'mistake' });
    expect(refundableCents(tried)).toBe(0);
    const failed = { ...tried, refunds: tried.refunds.map((entry) => ({ ...entry, status: 'failed' as const })) };
    expect(refundableCents(failed)).toBe(700);
  });

  it('offers lines that still cost something, and none on a cancelled order', () => {
    expect(refundableLines(cashSale).map((line) => line.id)).toStrictEqual([beer.id, soda.id]);
    const withGift = sale(
      [{ method: 'cash', amount: 500, minutes: 2 }],
      [
        { entry: 'Cervesa', qty: 2 },
        { entry: 'Refresc', variant: 'Coca-Cola', giveAway: 'member' },
      ],
    );
    expect(refundableLines(withGift)).toHaveLength(1);
    const refunded = refund(cashSale, { kind: 'lines', lineIds: [soda.id], reason: 'mistake' });
    expect(refundableLines(refunded).map((line) => line.id)).toStrictEqual([beer.id]);
    const cancelled = withMoney({ ...cashSale, status: 'cancelled' });
    expect(refundableLines(cancelled)).toStrictEqual([]);
    expect(canRefund(cancelled)).toBe(true);
  });
});

describe('amounts by line', () => {
  it('prices some of a line’s units in proportion, and all of them at exactly the line’s total', () => {
    expect(unitsCents(beer, 1)).toBe(250);
    expect(unitsCents(beer, 2)).toBe(500);
    expect(unitsCents(beer, 5)).toBe(500);
    expect(unitsCents({ quantity: 3, totalCents: cents(100) }, 1)).toBe(33);
    expect(unitsCents({ quantity: 3, totalCents: cents(100) }, 3)).toBe(100);
  });

  it('adds up the picked units, capped at each line’s quantity', () => {
    expect(pickedCents(cashSale, units([beer.id, 1]))).toBe(250);
    expect(pickedCents(cashSale, units([beer.id, 9], [soda.id, 1]))).toBe(700);
    expect(pickedCents(cashSale, amount(120))).toBe(120);
    expect(pickedSummary(cashSale, units([beer.id, 2], [soda.id, 1]))).toBe('2 × Cervesa · Refresc');
  });
});

describe('caps', () => {
  it('needs something picked', () => {
    expect(checkPick(cashSale, units())).toStrictEqual({ kind: 'empty' });
    expect(checkPick(cashSale, amount(0))).toStrictEqual({ kind: 'empty' });
  });

  it('refuses more than the payments still hold', () => {
    const partly = withMoney({ ...cashSale, status: 'ready' as const });
    const half = { ...partly, payments: partly.payments.map((payment) => ({ ...payment, amountCents: cents(300) })) };
    expect(checkPick(half, units([beer.id, 2]))).toStrictEqual({ kind: 'tooHigh', maxCents: 300 });
    expect(checkPick(half, units([beer.id, 1]))).toBeUndefined();
    expect(checkPick(cashSale, amount(701))).toStrictEqual({ kind: 'tooHigh', maxCents: 700 });
    expect(checkPick(cashSale, amount(700))).toBeUndefined();
    const done = refund(cashSale, { kind: 'amount', amountCents: cents(500), reason: 'complaint' });
    expect(checkPick(done, amount(300))).toStrictEqual({ kind: 'tooHigh', maxCents: 200 });
  });
});

describe('the request', () => {
  it('sends whole lines as lines, so they stop counting', () => {
    expect(refundBody(cashSale, units([beer.id, 2], [soda.id, 1]), 'mistake', '')).toStrictEqual({
      kind: 'lines',
      lineIds: [beer.id, soda.id],
      reason: 'mistake',
    });
  });

  it('sends some of a line’s units as an amount, naming them in the note', () => {
    expect(refundBody(cashSale, units([beer.id, 1]), 'other', "s'ha vessat")).toStrictEqual({
      kind: 'amount',
      amountCents: 250,
      reason: 'other',
      note: "1 de 2 × Cervesa: s'ha vessat",
    });
    expect(refundBody(cashSale, units([beer.id, 1], [soda.id, 1]), 'mistake', '')).toStrictEqual({
      kind: 'amount',
      amountCents: 450,
      reason: 'mistake',
      note: '1 de 2 × Cervesa, 1 × Refresc',
    });
  });

  it('sends an amount as it is, with the note trimmed and kept within the API’s limit', () => {
    expect(refundBody(cashSale, amount(50), 'complaint', '  fred  ')).toStrictEqual({
      kind: 'amount',
      amountCents: 50,
      reason: 'complaint',
      note: 'fred',
    });
    const long = refundBody(cashSale, amount(50), 'other', 'x'.repeat(300));
    expect(long?.note?.length).toBe(REFUND_NOTE_MAX);
  });

  it('sends nothing while the pick can’t go', () => {
    expect(refundBody(cashSale, units(), 'mistake', '')).toBeUndefined();
    expect(refundBody(cashSale, amount(900), 'mistake', '')).toBeUndefined();
  });

  it('gives back what the request covers', () => {
    expect(bodyCents(cashSale, { kind: 'lines', lineIds: [beer.id], reason: 'mistake' })).toBe(500);
    expect(bodyCents(cashSale, { kind: 'amount', amountCents: cents(80), reason: 'mistake' })).toBe(80);
    const gone = refund(cashSale, { kind: 'lines', lineIds: [beer.id], reason: 'mistake' });
    expect(bodyCents(gone, { kind: 'lines', lineIds: [beer.id], reason: 'mistake' })).toBeUndefined();
  });
});

describe('by method', () => {
  const split = sale([
    { method: 'cash', amount: 300, minutes: 2 },
    { method: 'tapToPay', amount: 400, minutes: 3 },
  ]);

  it('goes back by the methods it was paid with, newest payment first', () => {
    expect(refundRoutesFor(split, cents(300))).toStrictEqual([{ route: 'stripe', amountCents: 300 }]);
    expect(refundRoutesFor(split, cents(600))).toStrictEqual([
      { route: 'cashBox', amountCents: 200 },
      { route: 'stripe', amountCents: 400 },
    ]);
    expect(cashOut(refundRoutesFor(split, cents(600)))).toBe(200);
    expect(cashOut(refundRoutesFor(split, cents(100)))).toBe(0);
    const terminal = sale([{ method: 'externalTerminal', amount: 700, minutes: 2 }]);
    expect(refundRoutesFor(terminal, cents(100))).toStrictEqual([{ route: 'externalTerminal', amountCents: 100 }]);
    expect(refundRoutesFor(split, cents(800))).toStrictEqual([]);
  });

  it('shows cash as gone at once and a card refund as pending, as the API records them', () => {
    const after = refund(split, { kind: 'amount', amountCents: cents(600), reason: 'complaint' });
    expect(OrderSchema.safeParse(after).success).toBe(true);
    expect(after.version).toBe(split.version + 1);
    expect(after.refunded).toBe(true);
    const added = after.refunds.map((entry) => ({
      route: entry.route,
      amountCents: entry.amountCents,
      status: entry.status,
      approverId: entry.approverId,
    }));
    expect(added).toStrictEqual([
      { route: 'stripe', amountCents: 400, status: 'pending', approverId: fixtureId('member', 6) },
      { route: 'cashBox', amountCents: 200, status: 'succeeded', approverId: fixtureId('member', 6) },
    ]);
    // Only the cash has gone back so far; the card's comes once Stripe confirms it.
    expect(after.money.refundedCents).toBe(200);
    expect(after.money.paidCents).toBe(500);
    expect(after.money.dueCents).toBe(100);
  });

  it('takes refunded lines off what the order costs', () => {
    const after = refund(cashSale, { kind: 'lines', lineIds: [soda.id], reason: 'mistake' });
    expect(after.refunds).toHaveLength(1);
    expect(after.refunds[0]?.lineIds).toStrictEqual([soda.id]);
    expect(after.money.dueCents).toBe(500);
    expect(after.money.paidCents).toBe(500);
    expect(after.paymentState).toBe('paid');
    expect(after.tickets[0]?.stationId).toBe(BAR);
  });

  it('leaves the order as it was when the request can’t go', () => {
    expect(refund(cashSale, { kind: 'amount', amountCents: cents(900), reason: 'mistake' })).toBe(cashSale);
  });
});
