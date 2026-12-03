import { describe, expect, it } from 'vitest';

import {
  applyOrderCommand,
  changedLineIds,
  type CommandContext,
  handsOverOnPayment,
  latestTaken,
  lineStage,
  linesTakenBy,
  linesToBring,
  linesToTake,
  type Order,
  type OrderActor,
  type OrderCommand,
  type OrderEffect,
  type OrderLine,
  type Timestamp,
  upgradeLines,
  withLineMarks,
} from '../src/index.ts';
import { BAR, beer, KITCHEN, LATER, line, MEMBER, NOW, OTHER_MEMBER, pizza, placeOrder, table } from './fixtures.ts';

/** Members take lines, not orders (ADR 0012): only what actually left the bar reads «De camí». */

const LAST: Timestamp = '2026-12-27T20:10:00.000Z';
const anna: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false };
const pau: OrderActor = { kind: 'member', memberId: OTHER_MEMBER, managerAuthority: false };
const toTable = {
  kind: 'delivery',
  destination: { kind: 'table', tableId: table('k7m2q'), tableLabel: '12' },
} as const;

function context(actor: OrderActor = anna, now: Timestamp = LATER): CommandContext {
  return { now, actor, payments: [], refunds: [] };
}

function run(order: Order, command: OrderCommand, ctx: CommandContext = context()) {
  const result = applyOrderCommand(order, command, ctx);
  if (!result.ok) throw new Error(`${command.kind} failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

function logs(effects: readonly OrderEffect[]): string[] {
  return effects.flatMap((effect) => (effect.kind === 'log' ? [effect.type] : []));
}

function lineAt(order: Order, index: number): OrderLine {
  const found = order.lines[index];
  if (found === undefined) throw new Error(`No line ${String(index)}`);
  return found;
}

function stages(order: Order) {
  return order.lines.map((each) => lineStage(order, each));
}

const cervesa = beer();
const slice = pizza();

/** A delivery of two beers (the bar) and a pizza (the kitchen). */
function placed(): Order {
  return placeOrder([cervesa, slice], [line(cervesa), line(cervesa), line(slice)], { handover: toTable });
}

function ids(lines: readonly OrderLine[]) {
  return lines.map((each) => each.id);
}

describe('taking', () => {
  it('marks only the ready lines nobody carries, and a line ready later isn’t on its way', () => {
    const order = placed();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const taken = run(bar, { kind: 'take', memberId: MEMBER });
    expect(logs(taken.effects)).toEqual(['order.taken']);
    expect(stages(taken.order)).toEqual(['taken', 'taken', 'preparing']);
    expect(lineAt(taken.order, 0).taken).toEqual({ memberId: MEMBER, at: LATER });
    expect(taken.order.taken).toEqual({ memberId: MEMBER, at: LATER });

    const kitchen = run(taken.order, { kind: 'markTicketReady', stationId: KITCHEN }, context(anna, LAST)).order;
    expect(stages(kitchen)).toEqual(['taken', 'taken', 'ready']);
    expect(ids(linesToTake(kitchen))).toEqual([lineAt(order, 2).id]);
    expect(ids(linesTakenBy(kitchen, MEMBER))).toEqual([lineAt(order, 0).id, lineAt(order, 1).id]);
    // Not carried, so a payment never hands it over.
    expect(kitchen.status).toBe('ready');
    expect(handsOverOnPayment(kitchen, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(false);

    // Taking again adds what got ready since; once more changes nothing.
    const again = run(kitchen, { kind: 'take', memberId: MEMBER }, context(anna, LAST));
    expect(stages(again.order)).toEqual(['taken', 'taken', 'taken']);
    expect(lineAt(again.order, 2).taken).toEqual({ memberId: MEMBER, at: LAST });
    expect(lineAt(again.order, 0).taken?.at).toBe(LATER);
    expect(handsOverOnPayment(again.order, { paymentState: 'unpaid' }, { paymentState: 'paid' })).toBe(true);
    expect(run(again.order, { kind: 'take', memberId: MEMBER }, context(anna, LAST))).toEqual({
      order: again.order,
      effects: [],
    });
  });

  it('lets two members carry different parts', () => {
    const order = placed();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const annas = run(bar, { kind: 'take', memberId: MEMBER }).order;
    const kitchen = run(annas, { kind: 'markTicketReady', stationId: KITCHEN }).order;
    const paus = run(kitchen, { kind: 'take', memberId: OTHER_MEMBER }, context(pau, LAST)).order;
    expect(ids(linesTakenBy(paus, MEMBER))).toEqual([lineAt(order, 0).id, lineAt(order, 1).id]);
    expect(ids(linesTakenBy(paus, OTHER_MEMBER))).toEqual([lineAt(order, 2).id]);
    expect(linesToTake(paus)).toEqual([]);
    // The order's copy is the latest take.
    expect(paus.taken).toEqual({ memberId: OTHER_MEMBER, at: LAST });
    expect(latestTaken(paus)).toEqual(paus.taken);
  });

  it('moves a stuck order to whoever takes it when everything ready is carried by others', () => {
    const bar = run(placed(), { kind: 'markTicketReady', stationId: BAR }).order;
    const annas = run(bar, { kind: 'take', memberId: MEMBER }).order;
    const moved = run(annas, { kind: 'take', memberId: OTHER_MEMBER }, context(pau, LAST));
    expect(logs(moved.effects)).toEqual(['order.taken']);
    expect(linesTakenBy(moved.order, MEMBER)).toEqual([]);
    expect(ids(linesTakenBy(moved.order, OTHER_MEMBER))).toEqual(ids(linesToBring(bar)));
    expect(moved.order.taken).toEqual({ memberId: OTHER_MEMBER, at: LAST });
  });

  it('keeps the guards: a delivery, open, with something ready', () => {
    const order = placed();
    expect(applyOrderCommand(order, { kind: 'take', memberId: MEMBER }, context())).toMatchObject({ ok: false });
    const pickup = placeOrder([cervesa], [line(cervesa)]);
    const ready = run(pickup, { kind: 'markTicketReady', stationId: BAR }).order;
    expect(applyOrderCommand(ready, { kind: 'take', memberId: MEMBER }, context())).toMatchObject({ ok: false });
  });
});

describe('handing over what was carried', () => {
  it('clears what the handing member carried and didn’t hand over; other members keep theirs', () => {
    const order = placed();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const annas = run(bar, { kind: 'take', memberId: MEMBER }).order;
    const kitchen = run(annas, { kind: 'markTicketReady', stationId: KITCHEN }).order;
    const paus = run(kitchen, { kind: 'take', memberId: OTHER_MEMBER }, context(pau)).order;

    const one = run(paus, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }, context(anna, LAST));
    expect(logs(one.effects)).toEqual(['order.lines_handed_over']);
    expect(stages(one.order)).toEqual(['handedOver', 'ready', 'taken']);
    // Who brought it stays on the handed-over line.
    expect(lineAt(one.order, 0).taken?.memberId).toBe(MEMBER);
    expect(lineAt(one.order, 2).taken?.memberId).toBe(OTHER_MEMBER);
    expect(one.order.taken?.memberId).toBe(OTHER_MEMBER);
    expect(changedLineIds(paus, one.order)).toEqual([lineAt(order, 0).id, lineAt(order, 1).id]);
  });

  it('drops the order’s copy once nothing still to hand over is carried', () => {
    const bar = run(placed(), { kind: 'markTicketReady', stationId: BAR }).order;
    const annas = run(bar, { kind: 'take', memberId: MEMBER }).order;
    const brought = run(annas, { kind: 'handOver' }).order;
    expect(brought.status).toBe('placed');
    expect(brought).not.toHaveProperty('taken');
  });

  it('records each line’s carrier when a payment hands it over', () => {
    const order = placed();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const annas = run(bar, { kind: 'take', memberId: MEMBER }).order;
    const kitchen = run(annas, { kind: 'markTicketReady', stationId: KITCHEN }).order;
    const paus = run(kitchen, { kind: 'take', memberId: OTHER_MEMBER }, context(pau)).order;
    const done = run(paus, { kind: 'handOver' }, context({ kind: 'system' }, LAST)).order;
    expect(done.status).toBe('handedOver');
    expect(done.lines.map((each) => each.handedOver?.memberId)).toEqual([MEMBER, MEMBER, OTHER_MEMBER]);
    expect(done).not.toHaveProperty('taken');
  });
});

describe('undoing ready', () => {
  it('clears taken from the lines no longer ready', () => {
    const order = placed();
    const both = run(run(order, { kind: 'markTicketReady', stationId: BAR }).order, {
      kind: 'markTicketReady',
      stationId: KITCHEN,
    }).order;
    const taken = run(both, { kind: 'take', memberId: MEMBER }).order;
    const undone = run(taken, { kind: 'undoTicketReady', stationId: KITCHEN }).order;
    expect(stages(undone)).toEqual(['taken', 'taken', 'preparing']);
    expect(lineAt(undone, 2)).not.toHaveProperty('taken');
    expect(undone.taken?.memberId).toBe(MEMBER);
  });
});

describe('where a line stands', () => {
  it('leaves removed lines out, and reads an order handed over whole as handed over', () => {
    const order = placed();
    const removed = run(order, { kind: 'removeLine', lineId: lineAt(order, 1).id, reason: 'other', note: 'x' }).order;
    expect(stages(removed)).toEqual(['preparing', undefined, 'preparing']);
    const whole: Order = { ...order, status: 'handedOver' };
    expect(stages(whole)).toEqual(['handedOver', 'handedOver', 'handedOver']);
  });
});

describe('the lines a change touched', () => {
  it('lists the lines whose marks moved, whatever the order of their fields, and every line of a new order', () => {
    const order = placed();
    expect(changedLineIds(undefined, order)).toEqual(ids(order.lines));
    expect(changedLineIds(order, order)).toEqual([]);
    const part = run(order, { kind: 'markTicketReady', stationId: BAR, lineIds: [lineAt(order, 1).id] }).order;
    expect(changedLineIds(order, part)).toEqual([lineAt(order, 1).id]);
    const given = run(part, { kind: 'giveAwayLine', lineId: lineAt(order, 2).id, reason: 'customer' }).order;
    const giveAway = lineAt(given, 2).giveAway;
    if (giveAway === undefined) throw new Error('No give-away');
    const reordered: Order = {
      ...given,
      lines: given.lines.map((each, index) =>
        index === 2
          ? { ...each, giveAway: { at: giveAway.at, memberId: giveAway.memberId, reason: giveAway.reason } }
          : each,
      ),
    };
    expect(changedLineIds(part, given)).toEqual([lineAt(order, 2).id]);
    expect(changedLineIds(given, reordered)).toEqual([]);
  });
});

describe('orders stored before lines carried taken', () => {
  it('put the order’s taken mark on the lines that were to bring then', () => {
    const order = placed();
    const bar = run(order, { kind: 'markTicketReady', stationId: BAR }).order;
    const handed = run(bar, { kind: 'handOver', lineIds: [lineAt(order, 0).id] }).order;
    const legacy: Order = { ...handed, taken: { memberId: OTHER_MEMBER, at: NOW } };
    const upgraded = withLineMarks(legacy);
    expect(stages(upgraded)).toEqual(['handedOver', 'taken', 'preparing']);
    expect(lineAt(upgraded, 1).taken).toEqual({ memberId: OTHER_MEMBER, at: NOW });
    expect(lineAt(upgraded, 0)).not.toHaveProperty('taken');
    // In the new shape, nothing changes.
    expect(withLineMarks(upgraded)).toBe(upgraded);
    expect(upgradeLines(handed)).toBe(handed.lines);
  });

  it('take their readiness from the tickets first, then the taken mark', () => {
    const order = placed();
    const legacy: Order = {
      ...order,
      status: 'placed',
      tickets: [
        { stationId: BAR, status: 'ready', readyAt: NOW },
        { stationId: KITCHEN, status: 'preparing' },
      ],
      taken: { memberId: MEMBER, at: NOW },
    };
    const upgraded = withLineMarks(legacy);
    expect(stages(upgraded)).toEqual(['taken', 'taken', 'preparing']);
  });
});
