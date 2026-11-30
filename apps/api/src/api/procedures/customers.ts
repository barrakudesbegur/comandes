import { limit } from '../../http/rate-limit.ts';
import { queryRoom } from '../../room/stub.ts';
import { proofForCaller, roomCaller, runInRoom } from '../context.ts';
import { os } from '../orpc.ts';

/**
 * The menu read and customers: the platform's procedures that run in an event's room. W2's event features follow
 * the same shape (src/features/procedures.ts).
 */

export const getMenu = os.menu.get.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'menu.get', {}, await roomCaller(ctx, eventId));
});

export const create = os.customers.create.handler(async ({ context: ctx, input }) => {
  await limit(ctx.env, 'RL_CUSTOMERS_IP', ctx.caller.ip);
  const { eventId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'customers.create', {});
  return { ...value, customerProof: await proofForCaller(ctx, eventId, value.customerId) };
});

/** Who this customer token is, with the calling app's proof: what a phone sends its own server, not the token. */
export const getMe = os.customers.getMe.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const me = await queryRoom(ctx.env, eventId, 'customers.me', {}, await roomCaller(ctx, eventId));
  return {
    customerId: me.customerId,
    customerProof: await proofForCaller(ctx, eventId, me.customerId, me.apiClientId),
  };
});

export const list = os.customers.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(
    ctx.env,
    eventId,
    'customers.list',
    {
      limit: input.query.limit,
      ...(input.query.blocked === undefined ? {} : { blocked: input.query.blocked }),
      ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
    },
    await roomCaller(ctx, eventId),
  );
});

export const block = os.customers.block.handler(async ({ context: ctx, input }) => {
  const { eventId, customerId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'customers.block',
    { customerId },
    { approvalAction: 'customer.block' },
  );
  return value;
});

export const unblock = os.customers.unblock.handler(async ({ context: ctx, input }) => {
  const { eventId, customerId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'customers.unblock',
    { customerId },
    { approvalAction: 'customer.block' },
  );
  return value;
});
