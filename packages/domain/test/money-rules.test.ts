import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  allocateOrderNumber,
  calculateChange,
  cashBoxOwnerFor,
  cents,
  checkNewPayment,
  countCash,
  EURO_DENOMINATIONS,
  expectedCash,
  isPageProvider,
  ONLINE_MINIMUM_CENTS,
  onlineProviderFor,
  orderMoney,
  overpaidCents,
  paymentStateOf,
  planIdCheckFailure,
  planRefund,
  quickTenders,
  refundAmountForLines,
  refundRouteFor,
  vatRate,
} from '../src/index.ts';
import { BAR, beer, id, line, MEMBER, payment, pizza, placeOrder, refund } from './fixtures.ts';

describe('order numbers', () => {
  it('count from 1 to 99 and go round', () => {
    expect(allocateOrderNumber(undefined, new Set())).toBe(1);
    expect(allocateOrderNumber(1, new Set())).toBe(2);
    expect(allocateOrderNumber(98, new Set())).toBe(99);
    expect(allocateOrderNumber(99, new Set())).toBe(1);
  });

  it('skip numbers that open orders still hold', () => {
    expect(allocateOrderNumber(4, new Set([5, 6, 8]))).toBe(7);
    expect(allocateOrderNumber(98, new Set([99, 1, 2]))).toBe(3);
  });

  it('carry on from 100 when all 99 are held, then go back round once one frees up', () => {
    const all = new Set(Array.from({ length: 99 }, (_, i) => i + 1));
    expect(allocateOrderNumber(42, all)).toBe(100);
    expect(allocateOrderNumber(100, new Set([...all, 100]))).toBe(101);
    all.delete(17);
    expect(allocateOrderNumber(101, new Set([...all, 100, 101]))).toBe(17);
  });

  it('never give out a number an open order holds', () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 1, max: 120 }), { nil: undefined }),
        fc.uniqueArray(fc.integer({ min: 1, max: 110 })),
        (last, held) => {
          const next = allocateOrderNumber(last, new Set(held));
          expect(held).not.toContain(next);
          expect(next).toBeGreaterThanOrEqual(1);
          const roundFull = held.filter((n) => n <= 99).length === 99;
          expect(next <= 99 || roundFull).toBe(true);
        },
      ),
    );
  });

  it('reuse the least recently issued number, as orders come and go', () => {
    const open = new Set<number>();
    let last: number | undefined;
    const issued: number[] = [];
    for (let i = 0; i < 250; i += 1) {
      const next = allocateOrderNumber(last, open);
      issued.push(next);
      open.add(next);
      last = next;
      if (open.size > 10) open.delete([...open][0] ?? 0);
    }
    expect(issued.slice(0, 3)).toEqual([1, 2, 3]);
    expect(issued[99]).toBe(1);
    expect(Math.max(...issued)).toBe(99);
  });
});

describe('what an order owes', () => {
  const cervesa = beer();
  const slice = pizza();

  it('has the payment states', () => {
    expect(paymentStateOf(cents(0), cents(0))).toBe('nothingDue');
    expect(paymentStateOf(cents(600), cents(0))).toBe('unpaid');
    expect(paymentStateOf(cents(600), cents(200))).toBe('partlyPaid');
    expect(paymentStateOf(cents(600), cents(600))).toBe('paid');
    expect(paymentStateOf(cents(0), cents(600))).toBe('nothingDue');
  });

  it('adds up split payments', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)]);
    const cash = payment(500, 'cash');
    expect(orderMoney(order, [cash], [])).toMatchObject({
      dueCents: 850,
      paidCents: 500,
      balanceCents: 350,
      paymentState: 'partlyPaid',
    });
    const card = payment(350, 'tapToPay');
    const failed = payment(350, 'tapToPay', { status: 'failed' });
    const pending = payment(100, 'customerPhone', { status: 'pending' });
    expect(orderMoney(order, [cash, failed, card, pending], [])).toMatchObject({
      paidCents: 850,
      balanceCents: 0,
      pendingCents: 100,
      paymentState: 'paid',
      refunded: false,
    });
  });

  it('leaves out give-aways and removed lines', () => {
    const order = placeOrder(
      [cervesa, slice],
      [line(cervesa, 2), line(slice, 1, { giveAway: { reason: 'invitation' } })],
    );
    expect(orderMoney(order, [], [])).toMatchObject({ itemsCents: 850, giveAwayCents: 250, dueCents: 600 });
    const allGiven = placeOrder([cervesa], [line(cervesa, 1, { giveAway: { reason: 'prize' } })]);
    expect(orderMoney(allGiven, [], [])).toMatchObject({ dueCents: 0, paymentState: 'nothingDue', vat: [] });
  });

  it('handles a split payment followed by a refund of one line', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)]);
    const cash = payment(500, 'cash', { createdAt: '2026-12-27T20:00:00.000Z' });
    const card = payment(350, 'tapToPay', { createdAt: '2026-12-27T20:01:00.000Z' });
    const sliceLine = order.lines[1];
    if (sliceLine === undefined) throw new Error('line');
    const amount = refundAmountForLines(order, [], [sliceLine.id]);
    expect(amount).toEqual({ ok: true, value: 250 });
    // The newest payment goes first: the card gives 2,50 €.
    expect(planRefund([cash, card], [], cents(250))).toEqual({
      ok: true,
      value: [{ paymentId: card.id, method: 'tapToPay', route: 'stripe', amountCents: 250 }],
    });
    const refunded = refund(card, 250, { lineIds: [sliceLine.id] });
    expect(orderMoney(order, [cash, card], [refunded])).toMatchObject({
      dueCents: 600,
      paidCents: 600,
      refundedCents: 250,
      paymentState: 'paid',
      refunded: true,
    });
    // That line can't be refunded twice.
    expect(refundAmountForLines(order, [refunded], [sliceLine.id]).ok).toBe(false);
    // What's left to refund spans both payments, newest first.
    expect(planRefund([cash, card], [refunded], cents(400))).toEqual({
      ok: true,
      value: [
        { paymentId: card.id, method: 'tapToPay', route: 'stripe', amountCents: 100 },
        { paymentId: cash.id, method: 'cash', route: 'cashBox', amountCents: 300 },
      ],
    });
    expect(planRefund([cash, card], [refunded], cents(601))).toEqual({
      ok: false,
      error: { code: 'refundTooHigh', refundableCents: 600 },
    });
  });

  it('sends a phone payment back through the provider that took it', () => {
    const stripe = payment(300, 'customerPhone', { createdAt: '2026-12-27T20:00:00.000Z' });
    const paycomet = payment(300, 'customerPhone', { provider: 'paycomet', createdAt: '2026-12-27T20:01:00.000Z' });
    expect(planRefund([stripe, paycomet], [], cents(400))).toEqual({
      ok: true,
      value: [
        { paymentId: paycomet.id, method: 'customerPhone', route: 'paycomet', amountCents: 300 },
        { paymentId: stripe.id, method: 'customerPhone', route: 'stripe', amountCents: 100 },
      ],
    });
  });

  it('takes a refund of an amount off what is due, so the order stays paid', () => {
    const order = placeOrder([cervesa], [line(cervesa, 2)]);
    const cash = payment(600);
    const goodwill = refund(cash, 200);
    expect(orderMoney(order, [cash], [goodwill])).toMatchObject({
      dueCents: 400,
      paidCents: 400,
      paymentState: 'paid',
      refunded: true,
    });
    const failedRefund = refund(cash, 200, { status: 'failed' });
    expect(orderMoney(order, [cash], [failedRefund])).toMatchObject({ dueCents: 600, paidCents: 600, refunded: false });
    // A pending refund already lowers what's due, but the money is still in until it succeeds.
    const pendingRefund = refund(cash, 200, { status: 'pending' });
    expect(orderMoney(order, [cash], [pendingRefund])).toMatchObject({
      dueCents: 400,
      paidCents: 600,
      paymentState: 'paid',
    });
  });

  it('owes nothing once cancelled', () => {
    const order = { ...placeOrder([cervesa], [line(cervesa)]), status: 'cancelled' as const };
    expect(orderMoney(order, [payment(300)], [])).toMatchObject({ dueCents: 0, paymentState: 'nothingDue' });
  });

  it('breaks VAT down per rate, sharing an amount refund between rates', () => {
    const wine = beer({ vatRate: vatRate(21), variants: [{ id: id('variant'), name: 'Vi', priceCents: cents(400) }] });
    const order = placeOrder([cervesa, wine], [line(cervesa, 2), line(wine)]);
    expect(orderMoney(order, [], []).vat).toEqual([
      { vatRate: 10, grossCents: 600, baseCents: 545, vatCents: 55 },
      { vatRate: 21, grossCents: 400, baseCents: 331, vatCents: 69 },
    ]);
    const cash = payment(1000);
    const money = orderMoney(order, [cash], [refund(cash, 101)]);
    expect(money.dueCents).toBe(899);
    expect(money.vat.reduce((total, row) => total + row.grossCents, 0)).toBe(899);
    expect(money.vat.map((row) => row.grossCents)).toEqual([539, 360]);
  });

  it('checks new payments against the balance, with change for cash', () => {
    expect(
      checkNewPayment(cents(750), { method: 'cash', amountCents: cents(750), tenderedCents: cents(2000) }),
    ).toEqual({
      ok: true,
      value: { amountCents: 750, tenderedCents: 2000, changeCents: 1250 },
    });
    expect(checkNewPayment(cents(750), { method: 'cash', amountCents: cents(750) })).toEqual({
      ok: true,
      value: { amountCents: 750, tenderedCents: 750, changeCents: 0 },
    });
    expect(
      checkNewPayment(cents(750), { method: 'cash', amountCents: cents(800), tenderedCents: cents(1000) }),
    ).toEqual({
      ok: false,
      error: { code: 'amountTooHigh', balanceCents: 750 },
    });
    expect(
      checkNewPayment(cents(750), { method: 'cash', amountCents: cents(750), tenderedCents: cents(500) }),
    ).toMatchObject({
      ok: false,
      error: { code: 'validation' },
    });
    expect(
      checkNewPayment(cents(750), { method: 'externalTerminal', amountCents: cents(300), tenderedCents: cents(300) }),
    ).toMatchObject({
      ok: false,
    });
    expect(checkNewPayment(cents(750), { method: 'tapToPay', amountCents: cents(40) })).toEqual({
      ok: false,
      error: { code: 'amountTooLow', minimumCents: 50 },
    });
    expect(checkNewPayment(cents(40), { method: 'cash', amountCents: cents(40) }).ok).toBe(true);
    expect(checkNewPayment(cents(750), { method: 'cash', amountCents: cents(0) })).toMatchObject({ ok: false });
  });

  it('holds the customer’s phone to the online minimum, whichever provider takes it', () => {
    expect(ONLINE_MINIMUM_CENTS).toBe(50);
    expect(checkNewPayment(cents(750), { method: 'customerPhone', amountCents: cents(49) })).toEqual({
      ok: false,
      error: { code: 'amountTooLow', minimumCents: ONLINE_MINIMUM_CENTS },
    });
    expect(checkNewPayment(cents(750), { method: 'customerPhone', amountCents: ONLINE_MINIMUM_CENTS })).toEqual({
      ok: true,
      value: { amountCents: 50 },
    });
  });

  it('refunds whatever two racing payments paid beyond what was due', () => {
    expect(overpaidCents({ dueCents: cents(600), paidCents: cents(900) })).toBe(300);
    expect(overpaidCents({ dueCents: cents(600), paidCents: cents(600) })).toBe(0);
  });

  it('gives back an overpayment without lowering what is due', () => {
    const order = placeOrder([cervesa], [line(cervesa, 2)]);
    const cash = payment(600);
    const phone = payment(600, 'customerPhone');
    const raced = orderMoney(order, [cash, phone], []);
    expect(raced).toMatchObject({ dueCents: 600, paidCents: 1200 });
    expect(overpaidCents(raced)).toBe(600);
    const back = refund(phone, 600, { reason: 'overpaid' });
    const settled = orderMoney(order, [cash, phone], [back]);
    expect(settled).toMatchObject({ dueCents: 600, paidCents: 600, balanceCents: 0, paymentState: 'paid' });
    expect(settled.vat).toEqual([{ vatRate: 10, grossCents: 600, baseCents: 545, vatCents: 55 }]);
    expect(overpaidCents(settled)).toBe(0);
    // Any other refund of an amount still takes it off what is due.
    const goodwill = refund(cash, 200, { reason: 'complaint' });
    expect(orderMoney(order, [cash, phone], [back, goodwill])).toMatchObject({ dueCents: 400, paidCents: 400 });
  });

  it('refunds by the method it was paid with', () => {
    expect(refundRouteFor('customerPhone')).toBe('stripe');
    expect(refundRouteFor('customerPhone', 'stripe')).toBe('stripe');
    expect(refundRouteFor('customerPhone', 'paycomet')).toBe('paycomet');
    expect(refundRouteFor('customerPhone', 'redsys')).toBe('redsys');
    expect(refundRouteFor('tapToPay', 'paycomet')).toBe('stripe');
    expect(refundRouteFor('tapToPay', 'redsys')).toBe('stripe');
    expect(refundRouteFor('tapToPay')).toBe('stripe');
    expect(refundRouteFor('cash')).toBe('cashBox');
    expect(refundRouteFor('externalTerminal')).toBe('externalTerminal');
  });
});

describe('a failed ID check', () => {
  it('removes the alcohol lines and plans the money back', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = { ...placeOrder([cervesa, slice], [line(cervesa, 2), line(slice)]), status: 'ready' as const };
    const terminal = payment(500, 'externalTerminal', { createdAt: '2026-12-27T20:00:00.000Z' });
    const cash = payment(350, 'cash', { createdAt: '2026-12-27T20:02:00.000Z' });
    const plan = planIdCheckFailure(order, [terminal, cash], []);
    expect(plan).toEqual({
      ok: true,
      value: {
        lineIds: [order.lines[0]?.id],
        removedCents: 600,
        refundCents: 600,
        refunds: [
          { paymentId: cash.id, method: 'cash', route: 'cashBox', amountCents: 350 },
          { paymentId: terminal.id, method: 'externalTerminal', route: 'externalTerminal', amountCents: 250 },
        ],
        linesLeft: 1,
      },
    });
  });

  it('gives nothing back when nothing was paid, or when the rest still covers it', () => {
    const cervesa = beer();
    const slice = pizza();
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)]);
    expect(planIdCheckFailure(order, [], [])).toMatchObject({ ok: true, value: { refundCents: 0, refunds: [] } });
    expect(planIdCheckFailure(order, [payment(250)], [])).toMatchObject({ ok: true, value: { refundCents: 0 } });
    const done = { ...order, status: 'handedOver' as const };
    expect(planIdCheckFailure(done, [], [])).toMatchObject({ ok: false, error: { code: 'invalidTransition' } });
  });
});

describe('change', () => {
  it('says which notes and coins to hand back', () => {
    expect(calculateChange(cents(750), cents(2000))).toEqual({
      changeCents: 1250,
      pieces: [
        { valueCents: 1000, kind: 'note', count: 1 },
        { valueCents: 200, kind: 'coin', count: 1 },
        { valueCents: 50, kind: 'coin', count: 1 },
      ],
    });
    expect(calculateChange(cents(330), cents(5000))?.pieces).toEqual([
      { valueCents: 2000, kind: 'note', count: 2 },
      { valueCents: 500, kind: 'note', count: 1 },
      { valueCents: 100, kind: 'coin', count: 1 },
      { valueCents: 50, kind: 'coin', count: 1 },
      { valueCents: 20, kind: 'coin', count: 1 },
    ]);
    expect(calculateChange(cents(750), cents(750))).toEqual({ changeCents: 0, pieces: [] });
    expect(calculateChange(cents(750), cents(500))).toBeUndefined();
  });

  it('always adds up, in the fewest pieces', () => {
    const values = EURO_DENOMINATIONS.map((d) => d.valueCents);
    const fewest = (amount: number): number => {
      const best = new Array<number>(amount + 1).fill(Number.POSITIVE_INFINITY);
      best[0] = 0;
      for (let a = 1; a <= amount; a += 1) {
        for (const v of values) if (v <= a) best[a] = Math.min(best[a] ?? Infinity, (best[a - v] ?? Infinity) + 1);
      }
      return best[amount] ?? Infinity;
    };
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 3000 }), (price, extra) => {
        const change = calculateChange(cents(price), cents(price + extra));
        expect(change?.pieces.reduce((total, p) => total + p.valueCents * p.count, 0)).toBe(extra);
        expect(change?.pieces.reduce((total, p) => total + p.count, 0)).toBe(fewest(extra));
      }),
      { numRuns: 200 },
    );
  });

  it('offers the exact amount and the notes that cover it', () => {
    expect(quickTenders(cents(750))).toEqual([750, 1000, 2000, 5000]);
    expect(quickTenders(cents(300))).toEqual([300, 500, 1000, 2000, 5000]);
    expect(quickTenders(cents(6000))).toEqual([6000]);
  });
});

describe('cash boxes', () => {
  it('belong to the station on a shared device, and to the member on a personal one', () => {
    expect(cashBoxOwnerFor({ kind: 'shared', stationId: BAR })).toEqual({ kind: 'station', stationId: BAR });
    expect(cashBoxOwnerFor({ kind: 'personal', memberId: MEMBER })).toEqual({ kind: 'member', memberId: MEMBER });
  });

  it('expect the float plus cash payments minus cash refunds, and record the difference', () => {
    const expected = expectedCash({
      floatCents: cents(5000),
      paymentsCents: [cents(750), cents(300)],
      refundsCents: [cents(300)],
    });
    expect(expected).toBe(5750);
    expect(expectedCash({ paymentsCents: [cents(100)], refundsCents: [] })).toBe(100);
    expect(countCash(expected, cents(5700))).toEqual({ expectedCents: 5750, countedCents: 5700, differenceCents: -50 });
    expect(countCash(expected, cents(5800)).differenceCents).toBe(50);
  });
});

describe('the online provider (ADR 0017)', () => {
  it('is the manager’s choice whenever there is one, set up here or not', () => {
    expect(onlineProviderFor('stripe', ['stripe', 'paycomet', 'redsys'])).toBe('stripe');
    expect(onlineProviderFor('paycomet', ['redsys', 'stripe'])).toBe('paycomet');
    expect(onlineProviderFor('redsys', ['stripe'])).toBe('redsys');
  });

  it('is Redsys by default where it’s set up, and Stripe otherwise, as before Redsys', () => {
    expect(onlineProviderFor(undefined, ['stripe', 'paycomet', 'redsys'])).toBe('redsys');
    expect(onlineProviderFor(undefined, ['redsys'])).toBe('redsys');
    expect(onlineProviderFor(undefined, ['stripe', 'paycomet'])).toBe('stripe');
    expect(onlineProviderFor(undefined, [])).toBe('stripe');
  });

  it('tells the providers paid on their own page', () => {
    expect(isPageProvider('paycomet')).toBe(true);
    expect(isPageProvider('redsys')).toBe(true);
    expect(isPageProvider('stripe')).toBe(false);
    expect(isPageProvider(undefined)).toBe(false);
  });
});
