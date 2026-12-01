import { versionFromIfMatch } from '@comandes/contract';
import type { EventId, PayToken } from '@comandes/domain';

import { type ApiContext, idempotencyKeyOf, roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { hashToken } from '../../auth/crypto.ts';
import { callRoom, queryRoom } from '../../room/stub.ts';
import type { RoomCaller } from '../../room/types.ts';
import { opt } from '../orders/util.ts';

/**
 * The payments' oRPC procedures. Pay links are public: the pay token in the path is the only credential, so these
 * build the room caller themselves (`pay`, with the token's hash) instead of reading `Authorization`.
 */

async function payCaller(ctx: ApiContext, payToken: PayToken): Promise<RoomCaller> {
  return {
    kind: 'pay',
    tokenHash: await hashToken(ctx.config.sessionPepper, payToken),
    ...opt('apiClientId', ctx.caller.client?.id),
  };
}

const createOnline = os.payments.createOnline.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.createOnline', { orderId });
  return value;
});

const getPayLink = os.payments.getPayLink.handler(async ({ context: ctx, input }) => {
  const { eventId, payToken } = input.params;
  return queryRoom(ctx.env, eventId, 'payments.getPayLink', {}, await payCaller(ctx, payToken));
});

async function payPayLink(ctx: ApiContext, eventId: EventId, payToken: PayToken) {
  const key = idempotencyKeyOf(ctx);
  const { value } = await callRoom(
    ctx.env,
    eventId,
    'payments.payPayLink',
    {},
    {
      caller: await payCaller(ctx, payToken),
      requestId: ctx.requestId,
      ...opt('idempotencyKey', key),
    },
  );
  return value;
}

const createPayLinkPayment = os.payments.createPayLinkPayment.handler(({ context: ctx, input }) =>
  payPayLink(ctx, input.params.eventId, input.params.payToken),
);

const create = os.payments.create.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.create', { orderId, payment: input.body });
  return value;
});

const cancel = os.payments.cancel.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId, paymentId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.cancel', { orderId, paymentId });
  return value;
});

const refund = os.payments.refund.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'payments.refund',
    { orderId, ifMatch: versionFromIfMatch(input.headers['if-match']), refund: input.body },
    { approvalAction: 'refund.create' },
  );
  return value;
});

const listUnmatched = os.payments.listUnmatched.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(
    ctx.env,
    eventId,
    'payments.listUnmatched',
    {},
    await roomCaller(ctx, eventId, 'unmatchedPayment.attach'),
  );
});

const attachUnmatched = os.payments.attachUnmatched.handler(async ({ context: ctx, input }) => {
  const { eventId, paymentId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'payments.attachUnmatched',
    { paymentId, orderId: input.body.orderId },
    { approvalAction: 'unmatchedPayment.attach' },
  );
  return value;
});

/** Tap to Pay ahead of the press (Apple 5.6): a card intent for the amount, for no order yet. */
const prepareCardIntent = os.payments.prepareCardIntent.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(ctx, input.params.eventId, 'payments.prepareCardIntent', {
    amountCents: input.body.amountCents,
  });
  return value;
});

const cancelCardIntent = os.payments.cancelCardIntent.handler(async ({ context: ctx, input }) => {
  const { eventId, paymentIntentId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.cancelCardIntent', { paymentIntentId });
  return value;
});

export const PAYMENT_PROCEDURES = {
  createOnline,
  getPayLink,
  createPayLinkPayment,
  create,
  cancel,
  refund,
  listUnmatched,
  attachUnmatched,
  prepareCardIntent,
  cancelCardIntent,
};
