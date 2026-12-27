import { versionFromIfMatch } from '@comandes/contract';

import { proofForCaller, roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { limit } from '../../http/rate-limit.ts';
import { queryRoom } from '../../room/stub.ts';
import { checkReturnUrl } from '../payments/return-url.ts';
import { opt } from './util.ts';

/**
 * The orders' oRPC procedures: each runs one room command or query, and the room authorizes it with its own event
 * status. Manager variants (cancelling a paid order, removing a paid line) pass the action an approval may cover,
 * so a shared device's PIN approval reaches the room.
 */

function arrayOf<T>(value: T | readonly T[] | undefined): readonly T[] | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value : [value as T]; // Not an array, so the single value.
}

const create = os.orders.create.handler(async ({ context: ctx, input }) => {
  const { credential } = ctx.caller;
  if (credential.kind === 'customer') await limit(ctx.env, 'RL_ORDERS_CUSTOMER', credential.tokenHash);
  if (credential.kind === 'customer' || credential.kind === 'none') {
    await limit(ctx.env, 'RL_ORDERS_IP', ctx.caller.ip);
  }
  // A first order also makes a customer: the same per-IP ceiling as `POST …/customers`, so a script can't make a
  // fresh customer (and a fresh allowance) with every order.
  if (credential.kind === 'none') await limit(ctx.env, 'RL_CUSTOMERS_IP', ctx.caller.ip);
  const { eventId } = input.params;
  if (input.body.returnUrl !== undefined) checkReturnUrl(ctx, input.body.returnUrl);
  const { value } = await runInRoom(ctx, eventId, 'orders.create', input.body);
  const { customer, ...rest } = value;
  if (customer === undefined) return rest;
  return { ...rest, customer: { ...customer, customerProof: await proofForCaller(ctx, eventId, customer.customerId) } };
});

const list = os.orders.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { query } = input;
  const status = arrayOf(query.status);
  const paymentState = arrayOf(query.paymentState);
  return queryRoom(
    ctx.env,
    eventId,
    'orders.list',
    {
      limit: query.limit,
      ...(status === undefined ? {} : { status: [...status] }),
      ...(paymentState === undefined ? {} : { paymentState: [...paymentState] }),
      ...opt('stationId', query.stationId),
      ...opt('tableId', query.tableId),
      ...opt('mine', query.mine),
      ...opt('updatedSince', query.updatedSince),
      ...opt('cursor', query.cursor),
    },
    await roomCaller(ctx, eventId),
  );
});

const get = os.orders.get.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  return queryRoom(ctx.env, eventId, 'orders.get', { orderId }, await roomCaller(ctx, eventId));
});

const cancel = os.orders.cancel.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'orders.cancel',
    { orderId, ifMatch: versionFromIfMatch(input.headers['if-match']), ...opt('reason', input.body?.reason) },
    { approvalAction: 'order.cancelPaidOrReady' },
  );
  return value;
});

const markTicketReady = os.orders.markTicketReady.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId, stationId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.markTicketReady', {
    orderId,
    stationId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
    ...(input.body?.lineIds === undefined ? {} : { lineIds: input.body.lineIds }),
  });
  return value;
});

const undoTicketReady = os.orders.undoTicketReady.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId, stationId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.undoTicketReady', {
    orderId,
    stationId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
    ...(input.body?.lineIds === undefined ? {} : { lineIds: input.body.lineIds }),
  });
  return value;
});

const take = os.orders.take.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(ctx, input.params.eventId, 'orders.take', { orderIds: input.body.orderIds });
  return value;
});

const dispatch = os.orders.dispatch.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'orders.dispatch', {
    orderId,
    ...opt('undo', input.body?.undo),
    ifMatch: versionFromIfMatch(input.headers['if-match']),
  });
  return value;
});

const bring = os.orders.bring.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.bring', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
    ...opt('tableId', input.body?.tableId),
    ...opt('place', input.body?.place),
    ...opt('take', input.body?.take),
  });
  return value;
});

const handOver = os.orders.handOver.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.handOver', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
    ...(input.body?.lineIds === undefined ? {} : { lineIds: input.body.lineIds }),
  });
  return value;
});

const changeHandover = os.orders.changeHandover.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.changeHandover', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
    handover: input.body.handover,
  });
  return value;
});

const hold = os.orders.hold.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.hold', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
  });
  return value;
});

const goCollect = os.orders.goCollect.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.goCollect', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
  });
  return value;
});

const release = os.orders.release.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(ctx, eventId, 'orders.release', {
    orderId,
    ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }),
  });
  return value;
});

const payAtHandover = os.orders.payAtHandover.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'orders.payAtHandover', {
    orderId,
    ...opt('handoverPayment', input.body?.handoverPayment),
  });
  return value;
});

const setHandoverPayment = os.orders.setHandoverPayment.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'orders.setHandoverPayment', {
    orderId,
    handoverPayment: input.body.handoverPayment,
  });
  return value;
});

const reject = os.orders.reject.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'orders.reject',
    { orderId, ifMatch: versionFromIfMatch(input.headers['if-match']), reason: input.body.reason },
    { approvalAction: 'order.cancelPaidOrReady' },
  );
  return value;
});

const removeLine = os.orders.removeLine.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId, lineId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'orders.removeLine',
    {
      orderId,
      lineId,
      ifMatch: versionFromIfMatch(input.headers['if-match']),
      reason: input.body.reason,
      ...opt('note', input.body.note),
    },
    { approvalAction: 'order.removePaidLine' },
  );
  return value;
});

const giveAwayLine = os.orders.giveAwayLine.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId, lineId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'orders.giveAwayLine',
    {
      orderId,
      lineId,
      ifMatch: versionFromIfMatch(input.headers['if-match']),
      reason: input.body.reason,
      ...opt('note', input.body.note),
      ...opt('collaboratorId', input.body.collaboratorId),
      ...opt('recipientMemberId', input.body.recipientMemberId),
    },
    { approvalAction: 'order.giveAwayPaidLine' },
  );
  return value;
});

const createPayLink = os.orders.createPayLink.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.createPayLink', { orderId });
  return value;
});

export const ORDER_PROCEDURES = {
  create,
  list,
  get,
  cancel,
  markTicketReady,
  undoTicketReady,
  take,
  dispatch,
  bring,
  changeHandover,
  hold,
  goCollect,
  release,
  payAtHandover,
  setHandoverPayment,
  handOver,
  reject,
  removeLine,
  giveAwayLine,
  createPayLink,
};
