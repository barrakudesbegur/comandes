import { z } from 'zod';

import {
  type CashBox as CashBoxSchema,
  CashBoxId as CashBoxIdSchema,
  CashCount,
  MemberId as MemberIdSchema,
  NonNegativeCents,
  StationId as StationIdSchema,
  Timestamp,
} from '@comandes/contract';
import {
  CASH_BOX_KINDS,
  type CashBoxId,
  type Cents,
  cents,
  expectedCash,
  type MemberId,
  parseId,
  sumCents,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import type { CommandContext } from '../../room/framework.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import type { RoomCaller } from '../../room/types.ts';
import { orders } from '../orders/store.ts';
import { byKey, opt } from '../orders/util.ts';

/**
 * Cash boxes (domain.md › Cash boxes). Each station has one: its id is on the station (`Station.cashBoxId`), and its
 * row in `cash_boxes` is written only once it gets a float or a count. Each member who takes cash on their own phone
 * gets one too, written the first time. Which box a device's cash goes to is the domain's `cashBoxOwnerFor`: a shared
 * device uses its station's box, a personal device its member's.
 *
 * What a box should hold is never stored: `expected` = float + its cash payments − its cash refunds, worked out from
 * the orders, so taking cash writes no box row.
 */

export const CashBoxDoc = z.object({
  id: CashBoxIdSchema,
  kind: z.enum(CASH_BOX_KINDS),
  stationId: StationIdSchema.exactOptional(),
  memberId: MemberIdSchema.exactOptional(),
  floatCents: NonNegativeCents.exactOptional(),
  floatSetBy: MemberIdSchema.exactOptional(),
  count: CashCount.exactOptional(),
  createdAt: Timestamp,
});
export type CashBoxDoc = z.output<typeof CashBoxDoc>;
export type CashBoxView = z.output<typeof CashBoxSchema>;

const Row = z.object({ doc: docColumn(CashBoxDoc) });

/** The boxes that have a row, from memory. */
function storedBoxes(room: RoomState): Map<CashBoxId, CashBoxDoc> {
  return room.memo('cashBoxes', () => {
    const rows = room.sql.all(Row, 'SELECT doc FROM cash_boxes');
    return new Map(rows.map((row) => [row.doc.id, row.doc]));
  });
}

export function putCashBox(room: RoomState, doc: CashBoxDoc): void {
  room.sql.exec(
    'INSERT INTO cash_boxes (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
    doc.id,
    JSON.stringify(doc),
  );
  storedBoxes(room).set(doc.id, doc);
}

/** Every box: the stations' and the members' that took cash, with or without a row. */
export function allBoxes(room: RoomState): CashBoxDoc[] {
  const stored = storedBoxes(room);
  const boxes = new Map<CashBoxId, CashBoxDoc>(stored);
  for (const station of room.stations().values()) {
    if (!boxes.has(station.cashBoxId)) {
      boxes.set(station.cashBoxId, {
        id: station.cashBoxId,
        kind: 'station',
        stationId: station.id,
        createdAt: station.createdAt,
      });
    }
  }
  return [...boxes.values()];
}

export function findBox(room: RoomState, id: CashBoxId): CashBoxDoc | undefined {
  return allBoxes(room).find((box) => box.id === id);
}

function memberBox(room: RoomState, memberId: MemberId): CashBoxDoc | undefined {
  for (const box of storedBoxes(room).values()) if (box.kind === 'member' && box.memberId === memberId) return box;
  return undefined;
}

/**
 * The box cash taken on this device goes to (and comes out of, for refunds): its station's on a shared device, its
 * member's on a personal one (written the first time). `undefined` for callers that aren't members.
 */
export function deviceBox(ctx: CommandContext<unknown>): CashBoxId | undefined {
  const { caller } = ctx;
  if (caller.kind !== 'member') return undefined;
  if (caller.device.kind === 'shared' && caller.device.stationId !== undefined) {
    const stationId = parseId('station', caller.device.stationId);
    const station = stationId === undefined ? undefined : ctx.room.stations().get(stationId);
    if (station !== undefined) return station.cashBoxId;
  }
  const memberId = ctx.actor.kind === 'member' ? ctx.actor.memberId : caller.member.id;
  const existing = memberBox(ctx.room, memberId);
  if (existing !== undefined) return existing.id;
  const box: CashBoxDoc = { id: newId('cashBox'), kind: 'member', memberId, createdAt: ctx.now };
  putCashBox(ctx.room, box);
  return box.id;
}

/** The boxes a caller may see: a manager every box; anyone else their own, plus their shared device's station box. */
export function visibleBoxes(room: RoomState, caller: RoomCaller): CashBoxDoc[] {
  const boxes = allBoxes(room);
  if (caller.kind !== 'member' || caller.isManager || caller.member.admin) return boxes;
  const stationId = caller.device.kind === 'shared' ? caller.device.stationId : undefined;
  return boxes.filter(
    (box) => (box.kind === 'member' && box.memberId === caller.member.id) || box.stationId === stationId,
  );
}

interface Movements {
  readonly payments: Map<CashBoxId, number[]>;
  readonly refunds: Map<CashBoxId, number[]>;
}

function movements(room: RoomState): Movements {
  const result: Movements = { payments: new Map(), refunds: new Map() };
  const add = (map: Map<CashBoxId, number[]>, id: CashBoxId, amount: number) => {
    const list = map.get(id) ?? [];
    list.push(amount);
    map.set(id, list);
  };
  for (const order of orders(room).values()) {
    for (const payment of order.payments) {
      if (payment.method === 'cash' && payment.status === 'succeeded' && payment.cashBoxId !== undefined) {
        add(result.payments, payment.cashBoxId, payment.amountCents);
      }
    }
    for (const refund of order.refunds) {
      if (refund.route === 'cashBox' && refund.status === 'succeeded' && refund.cashBoxId !== undefined) {
        add(result.refunds, refund.cashBoxId, refund.amountCents);
      }
    }
  }
  return result;
}

/** Whether anything went through a box: a float, cash in or out, or a count (W2b refuses to delete its station). */
export function cashBoxHasMovements(room: RoomState, id: CashBoxId): boolean {
  const box = storedBoxes(room).get(id);
  if (box?.floatCents !== undefined || box?.count !== undefined) return true;
  const moved = movements(room);
  return moved.payments.has(id) || moved.refunds.has(id);
}

/** What a box should hold now: float + cash payments − cash refunds. */
export function expectedOf(room: RoomState, box: CashBoxDoc, moved: Movements = movements(room)): Cents {
  return expectedCash({
    ...opt('floatCents', box.floatCents),
    paymentsCents: (moved.payments.get(box.id) ?? []).map(cents),
    refundsCents: (moved.refunds.get(box.id) ?? []).map(cents),
  });
}

/**
 * The contract's CashBox. `label` is the station's name; a member's box is labelled with what `memberLabels` gives
 * (the Worker fills in short names from D1), or the member id.
 */
export function cashBoxView(
  room: RoomState,
  box: CashBoxDoc,
  moved: Movements,
  memberLabels: ReadonlyMap<string, string> = new Map(),
): CashBoxView {
  const station = box.stationId === undefined ? undefined : room.stations().get(box.stationId);
  const label =
    station?.name ?? (box.memberId === undefined ? box.id : (memberLabels.get(box.memberId) ?? box.memberId));
  const paymentsCents = sumCents((moved.payments.get(box.id) ?? []).map(cents));
  const refundsCents = sumCents((moved.refunds.get(box.id) ?? []).map(cents));
  return {
    id: box.id,
    kind: box.kind,
    ...opt('stationId', box.stationId),
    ...opt('memberId', box.memberId),
    label,
    ...opt('floatCents', box.floatCents),
    paymentsCents,
    refundsCents,
    expectedCents: expectedOf(room, box, moved),
    ...opt('count', box.count),
  };
}

/** Every box as the contract's CashBox, stations first then members, for W2b's report and the close. */
export function cashBoxViews(room: RoomState, boxes: readonly CashBoxDoc[] = allBoxes(room)): CashBoxView[] {
  const moved = movements(room);
  return [...boxes]
    .sort((a, b) =>
      a.kind === b.kind ? byKey((box: CashBoxDoc) => box.createdAt)(a, b) : a.kind === 'station' ? -1 : 1,
    )
    .map((box) => cashBoxView(room, box, moved));
}

export { movements as cashMovements };

/** Tells members the cash boxes changed (a float, a count, cash in or out): their «Caixa» screens fetch them again. */
export function emitCashBoxChanged(
  ctx: CommandContext<unknown>,
  audit?: { readonly action: string; readonly id: CashBoxId; readonly after?: unknown; readonly reason?: string },
): void {
  ctx.emit({
    type: 'cash_box.updated',
    members: { type: 'changed', resource: 'cashBoxes', change: ctx.change('cash_box.updated') },
    ...(audit === undefined
      ? {}
      : {
          audit: {
            action: audit.action,
            target: { kind: 'cashBox', id: audit.id },
            ...(audit.after === undefined ? {} : { after: audit.after }),
            ...opt('reason', audit.reason),
          },
        }),
  });
}
