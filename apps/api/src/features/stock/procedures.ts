import { versionFromIfMatch } from '@comandes/contract';

import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { queryRoom } from '../../room/stub.ts';

/**
 * Stock items' procedures: each runs one room command, which authorizes `menu.edit` (a manager, or a manager's PIN
 * approval on a shared device) against the room's own status. Members who can work at the event read them.
 */

export const list = os.stock.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'stock.list', {}, await roomCaller(ctx, eventId));
});

export const create = os.stock.create.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(ctx, input.params.eventId, 'stock.create', input.body, {
    approvalAction: 'menu.edit',
  });
  return value;
});

export const update = os.stock.update.handler(async ({ context: ctx, input }) => {
  const { eventId, stockItemId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'stock.update',
    { stockItemId, ifMatch: versionFromIfMatch(input.headers['if-match']), patch: input.body },
    { approvalAction: 'menu.edit' },
  );
  return value;
});

export const adjust = os.stock.adjust.handler(async ({ context: ctx, input }) => {
  const { eventId, stockItemId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(
    ctx,
    eventId,
    'stock.adjust',
    { stockItemId, ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }), body: input.body },
    { approvalAction: 'menu.edit' },
  );
  return value;
});

export const STOCK_PROCEDURES = { list, create, update, adjust };
