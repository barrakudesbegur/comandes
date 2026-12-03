import { describe, expect, it } from 'vitest';

import {
  allDayCounts,
  allowedAuthorities,
  applyOrderCommand,
  type CommandContext,
  handsOverOnPayment,
  initialStatus,
  isLineHandedOver,
  isLineReady,
  linesToBring,
  linesToHandOver,
  linesToPrepare,
  type Order,
  type OrderActor,
  type OrderCommand,
  type OrderEffect,
  planIdCheckFailure,
  progressStatus,
  stationTickets,
  type Timestamp,
  withLineMarks,
} from '../src/index.ts';
import {
  BAR,
  beer,
  id,
  KITCHEN,
  LATER,
  line,
  MEMBER,
  NOW,
  OTHER_MEMBER,
  payment,
  pizza,
  placeOrder,
  table,
} from './fixtures.ts';

/** Handing an order over in parts (ADR 0010, domain.md › Order states). */

const DEVICE = id('device');
const member: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false, deviceId: DEVICE };
const runner: OrderActor = { kind: 'member', memberId: OTHER_MEMBER, managerAuthority: false };
const placedBy = { memberId: MEMBER, deviceId: DEVICE };
const toTable = {
  kind: 'delivery',
  destination: { kind: 'table', tableId: table('k7m2q'), tableLabel: '12' },
} as const;
const LAST: Timestamp = '2026-12-27T20:10:00.000Z';

function context(actor: OrderActor = member, now: Timestamp = LATER, paid: number[] = []): CommandContext {
  return { now, actor, payments: paid.map((amount) => payment(amount)), refunds: [] };
}

function run(order: Order, command: OrderCommand, ctx: CommandContext = context()) {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

function logs(effects: readonly OrderEffect[]): string[] {
  return effects.flatMap((effect) => (effect.kind === 'log' ? [effect.type] : []));
}

function lineAt(order: Order, index: number) {
  const found = order.lines[index];
  if (found === undefined) throw new Error(`No line ${String(index)}`);
  return found;
}

const cervesa = beer();
const bikini = pizza({ stationId: BAR, name: 'Bikini' });
const slice = pizza();

describe('the tray: lines handed over as the order is placed', () => {
  it('hands them over to the member placing it, ready, and keeps them out of every queue', () => {
    const order = placeOrder([cervesa, bikini], [line(cervesa), line(bikini)], {
      handover: toTable,
      placedBy,
      handOverNow: [0],
    });
    expect(order.status).toBe('placed');
    expect(lineAt(order, 0)).toMatchObject({ readyAt: NOW, handedOver: { ...placedBy, at: NOW } });
    expect(lineAt(order, 1)).not.toHaveProperty('handedOver');
    expect(lineAt(order, 1)).not.toHaveProperty('handOverNow');
    expect(stationTickets(order)).toEqual([{ stationId: BAR, status: 'preparing', lineIds: [lineAt(order, 1).id] }]);
    expect(linesToPrepare(order, BAR).map((each) => each.id)).toEqual([lineAt(order, 1).id]);
    expect([...allDayCounts([order], BAR).values()]).toEqual([{ name: 'Bikini', quantity: 1 }]);
  });

  it('gets a number while the rest is to come, and none when everything was handed over at once', () => {
    const part = placeOrder([cervesa, bikini], [line(cervesa), line(bikini)], {
      handover: toTable,
      placedBy,
      handOverNow: [0],
    });
    expect(
      initialStatus({ channel: 'member', handover: toTable, lines: [{ ...lineAt(part, 0), handOverNow: true }] }),
    ).toEqual({ ok: true, value: 'handedOver' });
    const all = placeOrder([cervesa], [line(cervesa)], { handover: toTable, placedBy, handOverNow: [0] });
    expect(all).toMatchObject({ status: 'handedOver', handedOverAt: NOW, closedAt: NOW, tickets: [] });
    expect(all).not.toHaveProperty('number');
  });

  it('is for members only', () => {
    const order = placeOrder([cervesa], [line(cervesa)], { handover: toTable });
    const result = initialStatus({
      channel: 'customer',
      handover: { kind: 'pickup' },
      paymentChoice: 'atHandover',
      lines: [{ ...lineAt(order, 0), handOverNow: true }],
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'validation' } });
  });
});

describe('drinks first: part of a ticket ready, brought, and the rest later', () => {
  const placed = (): Order => placeOrder([cervesa, bikini], [line(cervesa, 2), line(bikini)], { handover: toTable });

  it('marks only the lines named ready: the order stays placed, the part is to bring', () => {
    const order = placed();
    const beerLine = lineAt(order, 0);
    const { order: part, effects } = run(order, { kind: 'markTicketReady', stationId: BAR, lineIds: [beerLine.id] });
    expect(part.status).toBe('placed');
    expect(logs(effects)).toEqual(['order.ticket_ready']);
    expect(lineAt(part, 0).readyAt).toBe(LATER);
    expect(isLineReady(lineAt(part, 1))).toBe(false);
    expect(linesToBring(part).map((each) => each.id)).toEqual([beerLine.id]);
    expect(stationTickets(part)).toEqual([
      { stationId: BAR, status: 'preparing', lineIds: [beerLine.id, lineAt(order, 1).id] },
    ]);
    // Marking it again changes nothing; a line of another station is refused.
    expect(run(part, { kind: 'markTicketReady', stationId: BAR, lineIds: [beerLine.id] }).effects).toEqual([]);
    expect(
      applyOrderCommand(part, { kind: 'markTicketReady', stationId: KITCHEN, lineIds: [beerLine.id] }, context()),
    ).toMatchObject({ ok: false, error: { code: 'invalidTransition' } });
  });

  it('lets a member take and bring the ready part; the order keeps its number until the last part', () => {
    const order = placed();
    const beerLine = lineAt(order, 0);
    const part = run(order, { kind: 'markTicketReady', stationId: BAR, lineIds: [beerLine.id] }).order;
    const taken = run(part, { kind: 'take', memberId: OTHER_MEMBER }, context(runner)).order;
    expect(taken.taken).toEqual({ memberId: OTHER_MEMBER, at: LATER });

    const brought = run(taken, { kind: 'handOver' }, context(runner, LATER));
    expect(brought.order.status).toBe('placed');
    expect(logs(brought.effects)).toEqual(['order.lines_handed_over']);
    expect(lineAt(brought.order, 0).handedOver).toEqual({ memberId: OTHER_MEMBER, at: LATER });
    expect(brought.order).not.toHaveProperty('taken');
    expect(brought.order).not.toHaveProperty('handedOverAt');
    expect(linesToHandOver(brought.order).map((each) => each.id)).toEqual([lineAt(order, 1).id]);

    const rest = run(brought.order, { kind: 'markTicketReady', stationId: BAR }, context(member, LATER));
    expect(rest.order.status).toBe('ready');
    expect(logs(rest.effects)).toEqual(['order.ticket_ready', 'order.ready']);
    const done = run(rest.order, { kind: 'handOver' }, context(member, LAST));
    expect(done.order).toMatchObject({ status: 'handedOver', handedOverAt: LAST, closedAt: LAST });
    expect(lineAt(done.order, 1).handedOver).toEqual({ ...placedBy, at: LAST });
    expect(logs(done.effects)).toEqual(['order.handed_over']);
  });

  it('works across stations too: the bar’s part ready while the kitchen’s is prepared', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], { handover: toTable });
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    expect(bar.status).toBe('placed');
    expect(stationTickets(bar).map((ticket) => ticket.status)).toEqual(['ready', 'preparing']);
    const brought = run(bar, { kind: 'handOver' }).order;
    expect(stationTickets(brought)).toEqual([
      { stationId: KITCHEN, status: 'preparing', lineIds: [lineAt(order, 1).id] },
    ]);
  });

  it('refuses taking or handing over when nothing is ready, and lines not on it or handed over', () => {
    const order = placed();
    expect(applyOrderCommand(order, { kind: 'take', memberId: MEMBER }, context())).toMatchObject({ ok: false });
    expect(applyOrderCommand(order, { kind: 'handOver' }, context())).toMatchObject({ ok: false });
    const stranger = id('line');
    expect(applyOrderCommand(order, { kind: 'handOver', lineIds: [stranger] }, context())).toMatchObject({
      ok: false,
      error: { code: 'invalidTransition', lineId: stranger },
    });
    const once = run(order, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }).order;
    expect(applyOrderCommand(once, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }, context())).toMatchObject({
      ok: false,
    });
  });

  it('hands over exactly the lines a member carries, even ones the bar never marked ready', () => {
    const order = placed();
    const result = run(order, { kind: 'handOver', lineIds: [lineAt(order, 1).id] });
    expect(lineAt(result.order, 1)).toMatchObject({ readyAt: LATER, handedOver: { ...placedBy, at: LATER } });
    expect(result.order.status).toBe('placed');
    expect(isLineHandedOver(result.order, lineAt(result.order, 0))).toBe(false);
  });
});

describe('undoing ready, part by part', () => {
  it('takes back only what isn’t handed over, and keeps the taken mark while something is still to bring', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], { handover: toTable });
    const bothReady = run(run(order, { kind: 'markTicketReady', stationId: BAR }).order, {
      kind: 'markTicketReady',
      stationId: KITCHEN,
    }).order;
    const taken = run(bothReady, { kind: 'take', memberId: MEMBER }).order;
    const undone = run(taken, { kind: 'undoTicketReady', stationId: KITCHEN });
    expect(undone.order.status).toBe('placed');
    expect(logs(undone.effects)).toEqual(['order.ticket_unready', 'order.unready']);
    // The beer is still ready to bring, so whoever took it still has it.
    expect(undone.order.taken?.memberId).toBe(MEMBER);
    const none = run(undone.order, { kind: 'undoTicketReady', stationId: BAR }).order;
    expect(none).not.toHaveProperty('taken');

    const handed = run(bothReady, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }).order;
    // Nothing to undo at the bar: its line is handed over.
    expect(run(handed, { kind: 'undoTicketReady', stationId: BAR }).effects).toEqual([]);
  });
});

describe('cancelling and changing lines after a part was handed over', () => {
  const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], {
    handover: toTable,
    placedBy,
    handOverNow: [0],
  });

  it('needs a manager to cancel, and only the rest goes back to stock', () => {
    expect(allowedAuthorities(order, { kind: 'cancel' }, { payments: [], refunds: [] })).toEqual(['manager']);
    expect(allowedAuthorities(order, { kind: 'reject', reason: 'x' }, { payments: [], refunds: [] })).toEqual([
      'manager',
    ]);
    const cancelled = run(order, { kind: 'cancel' }, context({ ...member, managerAuthority: true }));
    const restored = cancelled.effects.find((effect) => effect.kind === 'restoreStock');
    expect(restored).toEqual({ kind: 'restoreStock', items: [{ menuEntryId: slice.id, quantity: 1 }] });
  });

  it('asks for ID only for alcohol still to hand over, and only among the lines being handed over', () => {
    const two = placeOrder([cervesa, slice], [line(cervesa), line(cervesa), line(slice)], {
      handover: toTable,
      placedBy,
      handOverNow: [0],
    });
    const plan = planIdCheckFailure(two, [], []);
    expect(plan.ok && plan.value.lineIds).toEqual([lineAt(two, 1).id]);
    const among = planIdCheckFailure(two, [], [], [lineAt(two, 2).id]);
    expect(among.ok && among.value.lineIds).toEqual([]);
  });

  it('can’t remove a handed-over line, but can give it away', () => {
    const handed = lineAt(order, 0);
    expect(
      applyOrderCommand(order, { kind: 'removeLine', lineId: handed.id, reason: 'idCheckFailed' }, context()),
    ).toMatchObject({ ok: false, error: { code: 'invalidTransition', lineId: handed.id } });
    const given = run(order, { kind: 'giveAwayLine', lineId: handed.id, reason: 'customer' });
    expect(lineAt(given.order, 0).giveAway?.reason).toBe('customer');
  });

  it('closes as handed over when the last line still to come is removed, at the last part’s time', () => {
    const result = run(order, { kind: 'removeLine', lineId: lineAt(order, 1).id, reason: 'other', note: 'No n’hi ha' });
    expect(result.order).toMatchObject({ status: 'handedOver', handedOverAt: NOW, closedAt: LATER });
    expect(logs(result.effects)).toEqual(['order.line_removed', 'order.handed_over']);
  });
});

describe('payments at a partial handover', () => {
  it('never hand over the rest: the partial handover dropped the taken mark', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], { handover: toTable });
    const ready = run(run(order, { kind: 'markTicketReady', stationId: BAR }).order, {
      kind: 'markTicketReady',
      stationId: KITCHEN,
    }).order;
    const taken = run(ready, { kind: 'take', memberId: MEMBER }).order;
    expect(handsOverOnPayment(taken, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(true);
    const part = run(taken, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }).order;
    expect(part.status).toBe('ready');
    expect(handsOverOnPayment(part, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(false);
  });

  it('record the member bringing it when the system hands it over', () => {
    const order = placeOrder([cervesa], [line(cervesa)], { handover: toTable });
    const ready = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const taken = run(ready, { kind: 'take', memberId: OTHER_MEMBER }).order;
    const done = run(taken, { kind: 'handOver' }, context({ kind: 'system' }, LAST, [300]));
    expect(lineAt(done.order, 0).handedOver).toEqual({ memberId: OTHER_MEMBER, at: LAST });
  });
});

describe('where an order stands, from its lines', () => {
  it('follows its lines: placed, ready, handed over', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], { handover: toTable });
    expect(progressStatus(order)).toBe('placed');
    const ready = run(run(order, { kind: 'markTicketReady', stationId: BAR }).order, {
      kind: 'markTicketReady',
      stationId: KITCHEN,
    }).order;
    expect(progressStatus(ready)).toBe('ready');
    const done = run(ready, { kind: 'handOver' }).order;
    expect(progressStatus(done)).toBe('handedOver');
    // A closed order's lines all count as handed over, marked or not (orders from before ADR 0010, the closing).
    expect(isLineHandedOver({ status: 'handedOver' }, lineAt(order, 0))).toBe(true);
  });

  it('reads the readiness of orders stored before lines carried their marks from their tickets', () => {
    const order = placeOrder([cervesa, slice], [line(cervesa), line(slice)], { handover: toTable });
    const legacy: Order = {
      ...order,
      lines: order.lines,
      tickets: [
        { stationId: BAR, status: 'ready', readyAt: NOW },
        { stationId: KITCHEN, status: 'preparing' },
      ],
    };
    const upgraded = withLineMarks(legacy);
    expect(lineAt(upgraded, 0).readyAt).toBe(NOW);
    expect(lineAt(upgraded, 1)).not.toHaveProperty('readyAt');
    expect(withLineMarks(upgraded)).toBe(upgraded);
    // And the rules see it: the beer is there to bring.
    const brought = run(legacy, { kind: 'handOver' });
    expect(lineAt(brought.order, 0).handedOver?.at).toBe(LATER);
    expect(brought.order.status).toBe('placed');
  });
});
