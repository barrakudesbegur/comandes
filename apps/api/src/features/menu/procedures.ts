import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { getCategory, getProduct } from '../../db/catalog.ts';
import { ApiProblem, validationProblem } from '../../http/problem.ts';
import { queryRoom } from '../../room/stub.ts';

/**
 * Menu management's procedures. The Worker reads what the room can't (the catalog product and its category, in D1),
 * then the room authorizes `menu.edit` against its own status and makes the change.
 */

export const listEntries = os.menu.listEntries.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'menu.listEntries', {}, await roomCaller(ctx, eventId));
});

export const createEntry = os.menu.createEntry.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { body } = input;
  const product = await getProduct(ctx.env.DB, body.productId, ctx.config.publicOrigin);
  if (product === undefined) throw new ApiProblem('notFound', {}, 'No such product in the catalog.');
  const category = await getCategory(ctx.env.DB, body.categoryId ?? product.categoryId, ctx.config.publicOrigin);
  if (category === undefined) throw validationProblem([{ path: ['categoryId'], message: 'No such category' }]);
  const { value } = await runInRoom(
    ctx,
    eventId,
    'menu.createEntry',
    { product, category, body },
    { approvalAction: 'menu.edit' },
  );
  return value;
});

/** Members change anything; a secret key (quina's cloud) only what its scopes allow, checked in the room. */
export const updateEntry = os.menu.updateEntry.handler(async ({ context: ctx, input }) => {
  const { eventId, entryId } = input.params;
  const { body } = input;
  const category =
    body.categoryId === undefined ? undefined : await getCategory(ctx.env.DB, body.categoryId, ctx.config.publicOrigin);
  const { value } = await runInRoom(
    ctx,
    eventId,
    'menu.updateEntry',
    { entryId, patch: body, ...(category === undefined ? {} : { category }) },
    { approvalAction: 'menu.edit' },
  );
  return value;
});

export const deleteEntry = os.menu.deleteEntry.handler(async ({ context: ctx, input }) => {
  const { eventId, entryId } = input.params;
  await runInRoom(ctx, eventId, 'menu.deleteEntry', { entryId }, { approvalAction: 'menu.edit' });
});

export const listPriceHistory = os.menu.listPriceHistory.handler(async ({ context: ctx, input }) => {
  const { eventId, entryId } = input.params;
  return queryRoom(
    ctx.env,
    eventId,
    'menu.listPriceHistory',
    { entryId },
    await roomCaller(ctx, eventId, 'menu.readPriceHistory'),
  );
});

const setBoard = os.menu.setBoard.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(ctx, input.params.eventId, 'menu.setBoard', input.body, {
    approvalAction: 'menu.edit',
  });
  return value;
});
export const MENU_PROCEDURES = { setBoard, listEntries, createEntry, updateEntry, deleteEntry, listPriceHistory };
