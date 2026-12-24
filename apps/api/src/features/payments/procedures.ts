import { versionFromIfMatch } from '@comandes/contract';
import type { EventId, PayToken } from '@comandes/domain';

import { type ApiContext, idempotencyKeyOf, roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { hashToken } from '../../auth/crypto.ts';
import { getEvent } from '../../db/events.ts';
import { ApiProblem } from '../../http/problem.ts';
import { callRoom, queryRoom } from '../../room/stub.ts';
import type { RoomCaller } from '../../room/types.ts';
import { opt } from '../orders/util.ts';
import { newCardForm } from './card-form.ts';
import type { Started } from './charge.ts';
import { checkReturnUrl } from './return-url.ts';
import { tooManyRefused } from './typed-card-limits.ts';

/**
 * The payments' oRPC procedures. Pay links are public: the pay token in the path is the only credential, so these
 * build the room caller themselves (`pay`, with the token's hash) instead of reading `Authorization`.
 */

async function payCaller(ctx: ApiContext, payToken: PayToken): Promise<RoomCaller> {
  return {
    kind: 'pay',
    tokenHash: await hashToken(ctx.config.sessionPepper, payToken),
    ...opt('apiClientId', ctx.caller.client?.id),
    ip: ctx.caller.ip,
  };
}

const createOnline = os.payments.createOnline.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { value } = await runInRoom(ctx, eventId, 'payments.createOnline', { orderId });
  return value;
});

/** PAYCOMET's page for what the order owes (ADR 0015). */
const createRedirect = os.payments.createRedirect.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const returnUrl = input.body?.returnUrl;
  if (returnUrl !== undefined) checkReturnUrl(ctx, returnUrl);
  const { value } = await runInRoom(ctx, eventId, 'payments.createRedirect', {
    orderId,
    ...opt('returnUrl', returnUrl),
    ...(input.body?.saveCard === true ? { saveCard: true } : {}),
  });
  return value;
});

/** A pay QR on PAYCOMET's page: back to the customer app's pay page, which only the Worker can name (the token). */
const createPayLinkRedirect = os.payments.createPayLinkRedirect.handler(async ({ context: ctx, input }) => {
  const { eventId, payToken } = input.params;
  const event = await getEvent(ctx.env.DB, eventId);
  if (event === undefined) throw new ApiProblem('notFound');
  const key = idempotencyKeyOf(ctx);
  const { value } = await callRoom(
    ctx.env,
    eventId,
    'payments.payLinkRedirect',
    { returnUrl: `${ctx.config.publicOrigin}/${event.slug}/pagar/${payToken}` },
    { caller: await payCaller(ctx, payToken), requestId: ctx.requestId, ...opt('idempotencyKey', key) },
  );
  return value;
});

/** Bizum from the app's own page (docs/plan-bizum-rtp.md): a request to pay in the customer's bank app. */
const requestBizum = os.payments.requestBizum.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { returnUrl, phone } = input.body;
  if (returnUrl !== undefined) checkReturnUrl(ctx, returnUrl);
  const { value } = await runInRoom(ctx, eventId, 'payments.requestBizum', {
    orderId,
    phone,
    ...opt('returnUrl', returnUrl),
  });
  return value;
});

/** A payment with the card this customer kept (Redsys's pay-by-reference), for their bank's 3-D Secure check. */
const paySavedCard = os.payments.paySavedCard.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { returnUrl, browser } = input.body;
  if (returnUrl !== undefined) checkReturnUrl(ctx, returnUrl);
  return recordThenCharge(
    ctx,
    eventId,
    () => runInRoom(ctx, eventId, 'payments.startSavedCard', { orderId, ...opt('returnUrl', returnUrl) }),
    (started) => runInRoom(ctx, eventId, 'payments.chargeSavedCard', { ...started, browser: browserOf(ctx, browser) }),
  );
});

/**
 * A card comandes charges itself: recorded first, then charged (features/payments/charge.ts). It goes on if the phone
 * hangs up meanwhile: the money may be moving. If the charge fails before Redsys was asked, the payment is let go at
 * once; if this can't be said either, the alarm does it a minute and a half later.
 */
async function recordThenCharge<V>(
  ctx: ApiContext,
  eventId: EventId,
  start: () => Promise<{ readonly value: Started }>,
  charge: (started: Started) => Promise<{ readonly value: V }>,
): Promise<V> {
  const paying = (async () => {
    const { value: started } = await start();
    try {
      return (await charge(started)).value;
    } catch (error) {
      // The same request, still being charged by its first copy: that one ends it.
      const running = error instanceof ApiProblem && error.code === 'idempotencyKeyInUse';
      if (!running) {
        const options = { caller: { kind: 'system' as const }, requestId: ctx.requestId };
        await callRoom(ctx.env, eventId, 'payments.releaseCharge', started, options).catch((unsaid: unknown) => {
          console.error('Couldn’t let go a payment whose charge failed', { started, unsaid });
        });
      }
      throw error;
    }
  })();
  ctx.waitUntil(paying.catch(() => undefined));
  return paying;
}

/** What the bank's 3-D Secure check wants to know of the browser: what the page says, and the request's own headers. */
function browserOf<B extends object>(ctx: ApiContext, browser: B) {
  const headers = ctx.request.headers;
  return {
    ...browser,
    acceptHeader: (headers.get('accept') ?? '*/*').slice(0, 2048),
    userAgent: (headers.get('user-agent') ?? '').slice(0, 2048),
  };
}

/** Redsys's card form for a page of the app's own (ADR 0021). */
const createCardForm = os.payments.createCardForm.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const form = await newCardForm(ctx.config, eventId);
  // Typed cards paused at the event: nobody types one just to be sent elsewhere.
  const { open } = await queryRoom(ctx.env, eventId, 'payments.cardFormOpen', {}, { kind: 'system' });
  if (!open) throw tooManyRefused();
  return form;
});

/** A payment with the card typed in it. */
const payCardForm = os.payments.payCardForm.handler(async ({ context: ctx, input }) => {
  const { eventId, orderId } = input.params;
  const { returnUrl, form, saveCard, operationId, browser } = input.body;
  if (returnUrl !== undefined) checkReturnUrl(ctx, returnUrl);
  return recordThenCharge(
    ctx,
    eventId,
    () =>
      runInRoom(ctx, eventId, 'payments.startCardForm', {
        orderId,
        form,
        saveCard: saveCard === true,
        ...opt('returnUrl', returnUrl),
      }),
    (started) =>
      runInRoom(ctx, eventId, 'payments.chargeCardForm', {
        ...started,
        operationId,
        browser: browserOf(ctx, browser),
      }),
  );
});

/** The same for a member's pay QR. */
const payPayLinkCardForm = os.payments.payPayLinkCardForm.handler(async ({ context: ctx, input }) => {
  const { eventId, payToken } = input.params;
  const event = await getEvent(ctx.env.DB, eventId);
  if (event === undefined) throw new ApiProblem('notFound');
  const { form, operationId, browser } = input.body;
  const options = {
    caller: await payCaller(ctx, payToken),
    requestId: ctx.requestId,
    ...opt('idempotencyKey', idempotencyKeyOf(ctx)),
  };
  const returnUrl = `${ctx.config.publicOrigin}/${event.slug}/pagar/${payToken}`;
  return recordThenCharge(
    ctx,
    eventId,
    () => callRoom(ctx.env, eventId, 'payments.payLinkStartCardForm', { form, returnUrl }, options),
    (started) => {
      const charge = { ...started, operationId, browser: browserOf(ctx, browser) };
      return callRoom(ctx.env, eventId, 'payments.chargeCardForm', charge, options);
    },
  );
});

/** The same for a pay QR: Redsys's page, if it comes to that, comes back to the pay page. */
const requestPayLinkBizum = os.payments.requestPayLinkBizum.handler(async ({ context: ctx, input }) => {
  const { eventId, payToken } = input.params;
  const event = await getEvent(ctx.env.DB, eventId);
  if (event === undefined) throw new ApiProblem('notFound');
  const key = idempotencyKeyOf(ctx);
  const { value } = await callRoom(
    ctx.env,
    eventId,
    'payments.payLinkBizum',
    { phone: input.body.phone, returnUrl: `${ctx.config.publicOrigin}/${event.slug}/pagar/${payToken}` },
    { caller: await payCaller(ctx, payToken), requestId: ctx.requestId, ...opt('idempotencyKey', key) },
  );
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

/** The card this customer kept, or `null`. */
const getSavedCard = os.customers.getSavedCard.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'payments.savedCard', {}, await roomCaller(ctx, eventId));
});

/** Forgets it, here and at Redsys. */
const forgetSavedCard = os.customers.forgetSavedCard.handler(async ({ context: ctx, input }) => {
  await runInRoom(ctx, input.params.eventId, 'payments.forgetSavedCard', {});
});

/** Kept cards' customer operations, in the contract's `customers` group. */
export const SAVED_CARD_PROCEDURES = { getSavedCard, forgetSavedCard };

export const PAYMENT_PROCEDURES = {
  createOnline,
  createRedirect,
  getPayLink,
  createPayLinkPayment,
  createPayLinkRedirect,
  requestBizum,
  requestPayLinkBizum,
  paySavedCard,
  createCardForm,
  payCardForm,
  payPayLinkCardForm,
  create,
  cancel,
  refund,
  listUnmatched,
  attachUnmatched,
  prepareCardIntent,
  cancelCardIntent,
};
