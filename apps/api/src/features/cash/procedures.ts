import { isId, type MemberId } from '@comandes/domain';

import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { getMembers } from '../../db/members.ts';
import { queryRoom } from '../../room/stub.ts';
import type { CashBoxView } from './boxes.ts';

/** The cash boxes' oRPC procedures. The room labels a member's box with their id; the Worker names them from D1. */

async function nameBoxes(db: D1Database, boxes: readonly CashBoxView[]): Promise<CashBoxView[]> {
  const ids = [...new Set(boxes.flatMap((box) => (box.memberId === undefined ? [] : [box.memberId])))];
  if (ids.length === 0) return [...boxes];
  const names = new Map<MemberId, string>((await getMembers(db, ids)).map((member) => [member.id, member.shortName]));
  return boxes.map((box) =>
    box.memberId !== undefined && isId('member', box.label)
      ? { ...box, label: names.get(box.memberId) ?? box.label }
      : box,
  );
}

const listBoxes = os.cash.listBoxes.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { items } = await queryRoom(ctx.env, eventId, 'cash.listBoxes', {}, await roomCaller(ctx, eventId));
  return { items: await nameBoxes(ctx.env.DB, items) };
});

const setFloat = os.cash.setFloat.handler(async ({ context: ctx, input }) => {
  const { eventId, boxId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'cash.setFloat',
    { boxId, body: input.body },
    {
      approvalAction: 'cashBox.setFloat',
    },
  );
  return (await nameBoxes(ctx.env.DB, [value]))[0] ?? value;
});

const count = os.cash.count.handler(async ({ context: ctx, input }) => {
  const { eventId, boxId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'cash.count',
    { boxId, body: input.body },
    {
      approvalAction: 'cashBox.count',
    },
  );
  return (await nameBoxes(ctx.env.DB, [value]))[0] ?? value;
});

export const CASH_PROCEDURES = { listBoxes, setFloat, count };
