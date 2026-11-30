import { z } from 'zod';

import { CashBoxId as CashBoxIdSchema, CashCountInput, FloatInput } from '@comandes/contract';
import { countCash, type CashBoxId } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import { opt } from '../orders/util.ts';
import {
  type CashBoxDoc,
  cashBoxView,
  cashBoxViews,
  cashMovements,
  emitCashBoxChanged,
  expectedOf,
  findBox,
  putCashBox,
  visibleBoxes,
} from './boxes.ts';

/**
 * «Caixa»: the boxes, their float and their count. Managers see every box; any other member their own («La meva
 * caixa» in Jo) and, on a shared device, its station's. Setting a float and counting are a manager's (a shared device
 * asks a PIN); counting again replaces the count. Each is one row and one log row.
 */

function requireBox(ctx: CommandContext<unknown>, id: CashBoxId): CashBoxDoc {
  const box = findBox(ctx.room, id);
  if (box === undefined) throw new ApiProblem('notFound');
  return box;
}

export const listBoxes = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'cashBox.readOwn' },
  run(ctx) {
    return { items: cashBoxViews(ctx.room, visibleBoxes(ctx.room, ctx.caller)) };
  },
});

export const setFloat = defineCommand({
  input: z.object({ boxId: CashBoxIdSchema, body: FloatInput }),
  access: { callers: ['member'], action: 'cashBox.setFloat', target: (input) => input.boxId },
  run(ctx, input) {
    const box = requireBox(ctx, input.boxId);
    const memberId = ctx.actor.kind === 'member' ? ctx.actor.memberId : undefined;
    const updated: CashBoxDoc = { ...box, floatCents: input.body.floatCents, ...opt('floatSetBy', memberId) };
    putCashBox(ctx.room, updated);
    emitCashBoxChanged(ctx, { action: 'cashBox.setFloat', id: box.id, after: { floatCents: input.body.floatCents } });
    return cashBoxView(ctx.room, updated, cashMovements(ctx.room));
  },
});

export const count = defineCommand({
  input: z.object({ boxId: CashBoxIdSchema, body: CashCountInput }),
  access: { callers: ['member'], action: 'cashBox.count', target: (input) => input.boxId },
  run(ctx, input) {
    const box = requireBox(ctx, input.boxId);
    if (ctx.actor.kind !== 'member') throw new ApiProblem('forbidden');
    const moved = cashMovements(ctx.room);
    const counted = countCash(expectedOf(ctx.room, box, moved), input.body.countedCents);
    const updated: CashBoxDoc = {
      ...box,
      count: {
        countedCents: input.body.countedCents,
        differenceCents: counted.differenceCents,
        ...opt('note', input.body.note),
        countedBy: ctx.actor.memberId,
        ...opt('approverId', ctx.actor.approverId),
        at: ctx.now,
      },
    };
    putCashBox(ctx.room, updated);
    emitCashBoxChanged(ctx, {
      action: 'cashBox.count',
      id: box.id,
      after: {
        expectedCents: counted.expectedCents,
        countedCents: counted.countedCents,
        differenceCents: counted.differenceCents,
      },
      ...opt('reason', input.body.note),
    });
    return cashBoxView(ctx.room, updated, moved);
  },
});
