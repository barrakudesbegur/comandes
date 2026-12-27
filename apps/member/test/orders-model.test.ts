import { describe, expect, it } from 'vitest';

import { Order as OrderSchema } from '@comandes/contract';
import { cents, formatEur, type LineId, type OrderId } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import {
  ARNAU,
  assignments,
  CACTUS,
  fixtureId,
  JULIA,
  LAIA,
  MARC,
  orders,
  PAU,
  T0,
  table,
} from '../src/features/orders/dev/fixtures.ts';
import {
  badgeCounts,
  changeRule,
  clockTime,
  compareLabels,
  defaultPick,
  deliveryBoard,
  destinationOf,
  filterOrders,
  groupByDestination,
  handoverPlan,
  idCheckOutcome,
  lineDetail,
  lineProgress,
  linesICarry,
  linesNobodyCarries,
  lineSummary,
  lineTitle,
  listedOrders,
  needsPin,
  optimisticCancel,
  optimisticHandOver,
  optimisticRemoveLine,
  optimisticTake,
  otherCarriers,
  refundRoutes,
  type Viewer,
} from '../src/features/orders/model.ts';
import { joinCa, s } from '../src/features/orders/strings.ts';

const all = orders();
const open = all.filter((order) => order.status === 'placed' || order.status === 'ready');
const assigned = assignments().assignments;

function byNumber(number: number | undefined): Order {
  const found = all.find((order) => order.number === number);
  if (found === undefined) throw new Error(`No fixture order ${String(number)}`);
  return found;
}

function line(order: Order, name: string) {
  const found = order.lines.find((candidate) => candidate.kind === 'menuEntry' && candidate.productName === name);
  if (found === undefined) throw new Error(`No ${name} in order ${String(order.number)}`);
  return found;
}

const numbers = (list: readonly Order[]): (number | undefined)[] => list.map((order) => order.number);
const ascending = (a: number | undefined, b: number | undefined): number => (a ?? 0) - (b ?? 0);

describe('the fixtures', () => {
  it('are orders the contract accepts', () => {
    for (const order of all) expect(OrderSchema.safeParse(order).success).toBe(true);
  });
});

describe('Comandes: the list', () => {
  it('shows the open orders and the handed-over ones still owing, newest first', () => {
    const listed = listedOrders(open, all);
    expect(listed.some((order) => order.status === 'handedOver' && order.money.balanceCents > 0)).toBe(true);
    expect(listed.filter((order) => order.status === 'handedOver').every((order) => order.money.balanceCents > 0)).toBe(
      true,
    );
    const times = listed.map((order) => order.placedAt ?? order.createdAt);
    expect(times).toStrictEqual([...times].sort().reverse());
    expect(new Set(listed.map((order) => order.id)).size).toBe(listed.length);
  });

  it('keeps the newer copy of an order listed twice', () => {
    const order = byNumber(19);
    const newer = { ...order, seq: order.seq + 5, version: order.version + 1 };
    const listed = listedOrders([order], [{ ...newer, status: 'handedOver' }]);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.seq).toBe(newer.seq);
  });

  it('«Meves» are the ones I placed or I’m bringing', () => {
    const mine = filterOrders(open, 'mine', LAIA);
    expect(numbers(mine).sort(ascending)).toStrictEqual([12, 22, 24, 29, 32]);
    expect(filterOrders(open, 'mine', undefined)).toStrictEqual([]);
  });

  it('«Sense pagar» are the ones that still owe', () => {
    const unpaid = filterOrders(open, 'unpaid', LAIA);
    expect(unpaid.every((order) => order.money.balanceCents > 0)).toBe(true);
    expect(numbers(unpaid)).toContain(19);
    expect(numbers(unpaid)).not.toContain(12);
  });

  it('«Per taula» groups tables by label (2 before 10, words and emoji after), then places, pickups, on the spot', () => {
    const groups = groupByDestination(listedOrders(open, all), (order) => order);
    expect(groups.map((group) => s.where(group.destination))).toStrictEqual([
      'Taula 4',
      'Taula 7',
      'Taula 10',
      'Taula 11',
      'Taula 12',
      'Taula 27',
      'Taula 🌵',
      "Al costat de l'escenari",
      'Recollida',
      'Ara',
    ]);
    const twelve = groups.find((group) => group.destination.kind === 'table' && group.destination.label === '12');
    expect(numbers(twelve?.items ?? []).sort(ascending)).toStrictEqual([19, 22, 24]);
  });

  it('orders labels as people do', () => {
    expect(['10', 'Bar', '2', '🌵', '1'].sort(compareLabels)).toStrictEqual(['1', '2', '10', '🌵', 'Bar']);
  });

  it('sums up the lines', () => {
    expect(lineSummary(byNumber(19))).toBe('2 Cerveses · Patates xips · Fruits secs');
  });
});

describe('Per portar: the board', () => {
  const board = deliveryBoard(open, LAIA, assigned);

  it('puts what I took on top', () => {
    expect(numbers(board.carrying)).toStrictEqual([22]);
  });

  it('groups my assigned tables first, oldest ready first', () => {
    expect(board.mine.map((group) => s.where(group.destination))).toStrictEqual([
      'Taula 10',
      'Taula 11',
      'Taula 12',
      'Taula 🌵',
    ]);
    const twelve = board.mine.find(
      (group) => group.destination.kind === 'table' && group.destination.tableId === table(12),
    );
    expect(numbers(twelve?.items ?? [])).toStrictEqual([24, 19]);
    expect(twelve?.items.find((order) => order.number === 24)?.taken?.memberId).toBe(MARC);
  });

  it('lists the other tables and places after, with the ones somebody else took', () => {
    expect(board.others.map((group) => s.where(group.destination))).toStrictEqual([
      'Taula 4',
      'Taula 27',
      "Al costat de l'escenari",
    ]);
    expect(board.others[0]?.items[0]?.taken?.memberId).toBe(PAU);
  });

  it('has no «my tables» for a member with none', () => {
    const none = deliveryBoard(open, JULIA, assigned);
    expect(none.mine).toStrictEqual([]);
    expect(none.myTables).toStrictEqual([]);
    expect(none.others.flatMap((group) => group.items)).toHaveLength(9);
  });

  it('counts what’s announced to me: my tables, tables nobody has and places, untaken', () => {
    // 12 (🌵), 23 (10), 21 (11), 19 (12) at my tables, and 33 at a place; 15 is at Pau's table 27.
    expect(board.announced).toBe(5);
    // Before pickup 27 has waited five minutes. orders-bring.test.ts covers the badge after it joins.
    const beforePickup = T0 + 9 * 60_000;
    expect(badgeCounts(open, LAIA, assigned, beforePickup)).toStrictEqual({ comandes: 5, perPortar: 6 });
    expect(badgeCounts(open, ARNAU, assigned, beforePickup).perPortar).toBe(1);
  });

  it('ignores orders that aren’t ready deliveries', () => {
    const ids = [...board.carrying, ...board.mine.flatMap((g) => g.items), ...board.others.flatMap((g) => g.items)];
    expect(ids.every((order) => order.status === 'ready' && order.handover.kind === 'delivery')).toBe(true);
    expect(destinationOf(byNumber(27)).kind).toBe('pickup');
  });
});

describe('Per portar: parts carried by different members (ADR 0012)', () => {
  const at = '2026-12-27T20:14:00.000Z';
  // A delivery with two ready lines nobody carries: Pau takes the first, and the rest is still to take.
  const base = open.find(
    (order) =>
      order.handover.kind === 'delivery' &&
      order.lines.filter((candidate) => candidate.readyAt !== undefined && candidate.taken === undefined).length >= 2,
  );
  if (base === undefined) throw new Error('No ready delivery with two lines');
  const [first, second] = base.lines;
  if (first === undefined || second === undefined) throw new Error('two lines');
  const pauTook: Order = {
    ...base,
    taken: { memberId: PAU, at },
    lines: base.lines.map((candidate) =>
      candidate.id === first.id ? { ...candidate, taken: { memberId: PAU, at } } : candidate,
    ),
  };

  it('lists the lines nobody carries to take, and what I carry apart', () => {
    expect(linesNobodyCarries(pauTook).map((candidate) => candidate.id)).not.toContain(first.id);
    expect(linesNobodyCarries(pauTook).map((candidate) => candidate.id)).toContain(second.id);
    expect(linesICarry(pauTook, PAU).map((candidate) => candidate.id)).toStrictEqual([first.id]);
    expect(otherCarriers(pauTook, LAIA)).toStrictEqual([PAU]);
  });

  it('«M’ho emporto» takes only what nobody carries, so two members carry different parts', () => {
    const both = optimisticTake(pauTook, LAIA, at);
    expect(both.lines.find((candidate) => candidate.id === first.id)?.taken?.memberId).toBe(PAU);
    expect(both.lines.find((candidate) => candidate.id === second.id)?.taken?.memberId).toBe(LAIA);
    const board = deliveryBoard([both], LAIA, assigned);
    expect(board.carrying.map((order) => order.id)).toStrictEqual([both.id]);
    // Pau's part still shows, as his, among the rest; nothing is left to announce.
    expect(board.mine.concat(board.others).flatMap((group) => group.items)).toHaveLength(1);
    expect(board.announced).toBe(0);
  });

  it('shows an order I carry part of in both places while some of it is still to take', () => {
    const board = deliveryBoard([pauTook], PAU, assigned);
    expect(board.carrying).toHaveLength(1);
    expect(board.mine.concat(board.others).flatMap((group) => group.items)).toHaveLength(1);
  });

  it('starts the handover with what I carry', () => {
    expect(defaultPick(pauTook, PAU)).toStrictEqual([first.id]);
    expect(defaultPick(pauTook, LAIA)).not.toContain(first.id);
  });

  it('a handover clears the handing member’s other marks, and keeps the others’', () => {
    const laiaToo = optimisticTake(pauTook, LAIA, at);
    const handed = optimisticHandOver(laiaToo, at, [first.id], PAU);
    expect(handed.lines.find((candidate) => candidate.id === first.id)?.handedOver).toBeDefined();
    expect(handed.lines.find((candidate) => candidate.id === second.id)?.taken?.memberId).toBe(LAIA);
    const { taken: _taken, ...nobody } = base;
    const pauAll = optimisticTake(nobody, PAU, at);
    const partial = optimisticHandOver(pauAll, at, [first.id], PAU);
    expect(partial.lines.find((candidate) => candidate.id === second.id)?.taken).toBeUndefined();
  });

  it('reads «De camí» per line', () => {
    expect(lineProgress(pauTook, second)).toBe('ready');
    const marked = pauTook.lines.find((candidate) => candidate.id === first.id);
    if (marked === undefined) throw new Error('line');
    expect(lineProgress(pauTook, marked)).toBe('taken');
  });
});

describe('line names (ADR 0011)', () => {
  it('reads a line by its name and count, with what the name doesn’t say under it', () => {
    const beer = line(byNumber(19), 'Cervesa');
    if (beer.kind !== 'menuEntry') throw new Error('a menu line');
    expect(lineTitle({ ...beer, quantity: 2 })).toBe('2 Cerveses');
    expect(lineTitle({ ...beer, quantity: 1 })).toBe('Cervesa');
    expect(lineDetail(beer)).toBe('');
    const named = { ...beer, lineName: { one: 'Combinat de rom', other: 'Combinats de rom' }, otherPicks: ['Fanta'] };
    expect(lineTitle({ ...named, quantity: 3 })).toBe('3 Combinats de rom');
    expect(lineDetail(named)).toBe('Fanta');
    expect(lineTitle({ ...beer, lineName: { one: 'Patates xips', other: 'Patates xips' }, quantity: 2 })).toBe(
      '2 × Patates xips',
    );
  });
});

describe('how a payment method is named', () => {
  it('names Tap to Pay as the platform does, never shortened on iPhone', () => {
    expect(s.methods('Tap to Pay en iPhone').tapToPay).toBe('Tap to Pay en iPhone');
    expect(s.paidWith('Tap to Pay en iPhone').tapToPay).toBe('amb Tap to Pay en iPhone');
    expect(s.methods('Tap to Pay').tapToPay).toBe('Tap to Pay');
    expect(s.paidWith('Tap to Pay').cash).toBe('en efectiu');
  });
});

describe('the handover and the age check', () => {
  it('asks for ID when there is alcohol to hand over', () => {
    expect(handoverPlan(byNumber(12)).askId).toBe(true);
    expect(
      handoverPlan(byNumber(12)).alcohol.map((candidate) => candidate.kind === 'menuEntry' && candidate.productName),
    ).toStrictEqual(['Vi blanc', 'Clara']);
    expect(handoverPlan(byNumber(21)).askId).toBe(false);
    expect(handoverPlan(byNumber(32)).canHandOver).toBe(false);
  });

  it('removes the alcohol of a cash order and gives it back from the box', () => {
    const outcome = idCheckOutcome(byNumber(12));
    expect(outcome).toMatchObject({
      removedCents: 500,
      refundCents: 500,
      refunds: [{ route: 'cashBox', amountCents: 500 }],
      dueAfterCents: 150,
      balanceAfterCents: 0,
      wasPaid: true,
    });
    expect(
      outcome?.linesLeft.map((candidate) => candidate.kind === 'menuEntry' && candidate.productName),
    ).toStrictEqual(['Aigua']);
  });

  it('gives a card payment back through Stripe, and says when nothing is left', () => {
    const outcome = idCheckOutcome(byNumber(33));
    expect(outcome?.refunds).toStrictEqual([{ route: 'stripe', amountCents: 500 }]);
    expect(outcome?.linesLeft).toStrictEqual([]);
  });

  it('returns nothing on an unpaid order, and leaves the rest to charge', () => {
    const outcome = idCheckOutcome(byNumber(19));
    expect(outcome).toMatchObject({ refundCents: 0, refunds: [], wasPaid: false, balanceAfterCents: 250 });
  });

  it('returns only what was paid beyond what’s still due', () => {
    // 24: gin tonic 5,00 + beer 2,50, paid 7,50 by Tap to Pay. Without the alcohol nothing's left.
    expect(idCheckOutcome(byNumber(24))?.refundCents).toBe(750);
    // A partly paid order: 3,00 paid of 6,50, with 5,00 of alcohol; 1,50 is left due, so 1,50 goes back.
    const cash = byNumber(12);
    const [paid] = cash.payments;
    if (paid === undefined) throw new Error('order 12 is paid');
    const partly: Order = {
      ...cash,
      payments: [{ ...paid, amountCents: cents(300) }],
      money: { ...cash.money, paidCents: cents(300), balanceCents: cents(350) },
    };
    expect(idCheckOutcome(partly)).toMatchObject({ refundCents: 150, balanceAfterCents: 0 });
  });

  it('has nothing to do without alcohol, or on a closed order', () => {
    expect(idCheckOutcome(byNumber(27))).toBeUndefined();
    expect(idCheckOutcome({ ...byNumber(12), status: 'handedOver' })).toBeUndefined();
  });

  it('adds refunds up by how they go back', () => {
    expect(
      refundRoutes([
        { route: 'stripe', amountCents: cents(200) },
        { route: 'cashBox', amountCents: cents(100) },
        { route: 'stripe', amountCents: cents(50) },
      ]),
    ).toStrictEqual([
      { route: 'cashBox', amountCents: 100 },
      { route: 'stripe', amountCents: 250 },
    ]);
  });
});

describe('when a manager’s PIN is needed', () => {
  const member: Viewer = { memberId: LAIA, manager: false, shared: false };
  const manager: Viewer = { memberId: ARNAU, manager: true, shared: false };
  const managerOnTablet: Viewer = { memberId: ARNAU, manager: true, shared: true };

  it('removing a paid line is a manager’s, and gives its price back', () => {
    const order = byNumber(12);
    const rule = changeRule(order, { kind: 'removeLine', lineId: line(order, 'Vi blanc').id, reason: 'cancelled' });
    expect(rule).toMatchObject({ manager: true, action: 'order.removePaidLine', refundCents: 300 });
    expect(needsPin(rule, member)).toBe(true);
    expect(needsPin(rule, manager)).toBe(false);
    expect(needsPin(rule, managerOnTablet)).toBe(true);
  });

  it('a failed ID check never needs one', () => {
    const order = byNumber(12);
    const rule = changeRule(order, { kind: 'removeLine', lineId: line(order, 'Clara').id, reason: 'idCheckFailed' });
    expect(rule).toMatchObject({ manager: false, action: 'order.removeLineIdCheckFailed', refundCents: 200 });
    expect(needsPin(rule, member)).toBe(false);
  });

  it('giving away an unpaid line is everyday work', () => {
    const order = byNumber(19);
    const rule = changeRule(order, { kind: 'giveAwayLine', lineId: line(order, 'Patates xips').id, reason: 'member' });
    expect(rule).toMatchObject({ manager: false, action: 'order.giveAway', refundCents: 0 });
  });

  it('cancelling: unpaid and not ready is everyday work; paid or ready needs a manager', () => {
    expect(changeRule(byNumber(32), { kind: 'cancel' })).toMatchObject({
      manager: false,
      action: 'order.cancelUnpaid',
    });
    expect(changeRule(byNumber(31), { kind: 'cancel' })).toMatchObject({ manager: true, refundCents: 700 });
    expect(changeRule(byNumber(19), { kind: 'cancel' })).toMatchObject({ manager: true, refundCents: 0 });
  });
});

describe('optimistic changes', () => {
  const at = '2026-12-27T20:13:00.000Z';

  it('a removed line stops counting, and the version goes up', () => {
    const order = byNumber(12);
    const next = optimisticRemoveLine(order, { lineId: line(order, 'Vi blanc').id, reason: 'idCheckFailed' }, LAIA, at);
    expect(next.money).toMatchObject({ dueCents: 350, paidCents: 650, balanceCents: 0 });
    expect(next.version).toBe(order.version + 1);
    expect(next.seq).toBe(order.seq);
    expect(next.lines.find((candidate) => candidate.id === line(order, 'Vi blanc').id)?.removed?.reason).toBe(
      'idCheckFailed',
    );
  });

  it('a cancelled order owes nothing', () => {
    const next = optimisticCancel(byNumber(32), 'repetida', LAIA, at);
    expect(next.status).toBe('cancelled');
    expect(next.money.dueCents).toBe(0);
    expect(next.paymentState).toBe('nothingDue');
    expect(next.cancellation).toStrictEqual({ kind: 'cancelled', by: 'member', memberId: LAIA, reason: 'repetida' });
  });

  it('taking marks who brings it, on its ready lines', () => {
    const next = optimisticTake(byNumber(23), LAIA, at);
    expect(next.taken).toStrictEqual({ memberId: LAIA, at });
    expect(next.lines.every((candidate) => candidate.taken?.memberId === LAIA)).toBe(true);
    expect(next.version).toBe(byNumber(23).version + 1);
  });

  it('keeps every other line as it was', () => {
    const order = byNumber(12);
    const missing = fixtureId('line', 999) satisfies LineId;
    expect(optimisticRemoveLine(order, { lineId: missing, reason: 'other' }, LAIA, at).lines).toStrictEqual(
      order.lines,
    );
  });
});

describe('texts and times', () => {
  it('reads the time in Begur, winter and summer', () => {
    expect(clockTime('2026-12-27T20:11:00.000Z')).toBe('21:11');
    expect(clockTime('2026-07-01T10:05:00.000Z')).toBe('12:05');
    expect(clockTime('nonsense')).toBe('');
  });

  it('joins in Catalan', () => {
    expect(joinCa(['10', '11', '12', '🌵'])).toBe('10, 11, 12 i 🌵');
    expect(joinCa(['10'])).toBe('10');
    expect(s.deliver.myTablesDetail(['10'])).toBe('La teva taula: 10');
    expect(s.deliver.myTablesDetail(['10', '11', '🌵'])).toBe('Les teves taules: 10, 11 i 🌵');
  });

  it('says how the money goes back', () => {
    expect(
      s.refundSentence(
        [
          { route: 'cashBox', amountCents: cents(300) },
          { route: 'stripe', amountCents: cents(200) },
        ],
        true,
      ),
    ).toBe(
      `torna ${formatEur(cents(300))} de la teva caixa i es retornen ${formatEur(cents(200))} a la targeta del client`,
    );
  });

  it('the cactus table is a table', () => {
    expect(destinationOf(byNumber(31))).toStrictEqual({ kind: 'table', tableId: CACTUS, label: '🌵' });
    expect(fixtureId('order', 1) satisfies OrderId).toBe(byNumber(12).id);
  });
});

describe('price labels on order lines (ADR 0013)', () => {
  it('shows the label it was sold at after the other picks', () => {
    const beer = line(byNumber(19), 'Cervesa');
    if (beer.kind !== 'menuEntry') throw new Error('a menu line');
    expect(lineDetail({ ...beer, otherPicks: ['Doble'], priceLabel: 'Happy hour' })).toBe('Doble · Happy hour');
    expect(lineDetail({ ...beer, priceLabel: 'Happy hour' })).toBe('Happy hour');
  });
});
