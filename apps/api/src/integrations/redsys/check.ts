import { z } from 'zod';

import { config } from '../../env.ts';
import { keptCardIn } from '../../features/payments/card-form.ts';
import { redsysGateway } from '../../features/payments/gateway.ts';
import { callRoom } from '../../room/stub.ts';
import { returnLocation } from '../paycomet/return.ts';
import { dispatchToRoom, formFields } from './notification.ts';
import { findRedsysRef, type RedsysRef, takeCheck } from './refs.ts';

/**
 * `POST /v1/redsys/check/{ref}`: the customer's bank sends them back here after its own check of a card typed in our form
 * (3-D Secure, ADR 0021), with its answer (`cres`). It's a form their browser posts, so it proves nothing by itself:
 * Redsys gets it and asks the bank. Only then is the card charged.
 *
 * The room decides first, in one step (`payments.checkAnswered`): the payment must be in time and the order must still owe
 * it, and then it's marked as being charged, so an answer posted twice ends it once. One the order no longer owes (another
 * try, an expired order, cash at the bar) is left uncharged. If the room can't say, nothing is charged either.
 *
 * Afterwards the customer goes on to the try's return URL with `payment=ok|ko`. While it's being charged, or if Redsys's
 * answer is lost, that's `ok`: the order's page says «Confirmant el pagament…» until the notification or the polling
 * settles it.
 */

/** How long the customer waits here for Redsys before going on to their order; the payment goes on in the background. */
export const CHECK_WAIT_MS = 20_000;

const Answer = z.object({
  cres: z
    .string()
    .min(1)
    .max(32_768)
    // «una cadena continua sin retornos de carro ni saltos de línea» (REST manual §6.5.5).
    .transform((value) => value.replaceAll(/\s/gu, ''))
    .pipe(z.string().regex(/^[A-Za-z0-9+/_=-]+$/u)),
});

/** After a POST, a `303` always goes on with a GET. */
function goTo(location: string): Response {
  return new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } });
}

/** Ends the payment, and tells the room. `undefined`: Redsys's answer was lost, and it may be paid. */
async function finish(
  env: Env,
  found: RedsysRef & Required<Pick<RedsysRef, 'check'>>,
  cres: string,
): Promise<'ok' | 'ko' | undefined> {
  const cfg = config(env);
  const gateway = redsysGateway(env, cfg);
  if (gateway === undefined) return undefined;
  const save = found.card?.kind === 'save';
  const where = { orderId: found.orderId, paymentId: found.paymentId, redsysOrder: found.redsysOrder };
  try {
    const ended = await gateway.finishCheck({
      order: found.redsysOrder,
      amountCents: found.amountCents,
      operationId: found.check.operationId,
      saveCard: save,
      description: found.description,
      merchantData: found.paymentId,
      merchantUrl: `${cfg.publicOrigin}/v1/redsys/notifications`,
      protocolVersion: found.check.protocolVersion,
      cres,
    });
    if (ended.kind === 'refused') {
      console.warn('A checked card payment was refused', { ref: found.ref, code: ended.code });
      const outcome = { response: 'KO', failureReason: `Redsys: ${ended.code}` };
      await dispatchToRoom(env, found, { kind: 'checked', ...where, outcome });
      return 'ko';
    }
    const card = save ? keptCardIn(ended.fields) : undefined;
    const outcome = {
      response: 'OK',
      amountCents: ended.amountCents,
      currency: 'EUR',
      ...(ended.authCode === undefined ? {} : { authCode: ended.authCode }),
    };
    await dispatchToRoom(env, found, {
      kind: 'checked',
      ...where,
      outcome,
      ...(card === undefined ? {} : { card }),
    });
    return 'ok';
  } catch (error) {
    console.warn('A checked card payment may have gone through: waiting for Redsys’s word', { ref: found.ref, error });
    return undefined;
  }
}

/** What the room says of the payment; with `answered`, it may say to charge it now, once. */
async function askRoom(env: Env, found: RedsysRef, answered: boolean) {
  const { orderId, paymentId, redsysOrder } = found;
  try {
    const input = { orderId, paymentId, redsysOrder, answered };
    const { value } = await callRoom(env, found.eventId, 'payments.checkAnswered', input, {
      caller: { kind: 'system' },
    });
    return value.state;
  } catch (error) {
    console.error('The room couldn’t say whether to charge a checked payment: it isn’t', { ref: found.ref, error });
    return 'over';
  }
}

export async function redsysCheckRoute(
  env: Env,
  request: Request,
  ref: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const cfg = config(env);
  const found = await findRedsysRef(env.DB, cfg.sessionPepper, ref);
  if (found === undefined) return goTo(cfg.publicOrigin);
  const back = (result: 'ok' | 'ko') => goTo(returnLocation(found.returnUrl, result, found.orderId));
  const { check } = found;
  const answer = Answer.safeParse(await formFields(request));
  const state = await askRoom(env, found, check !== undefined && answer.success);
  if (state !== 'charge' || check === undefined || !answer.success) return back(state === 'over' ? 'ko' : 'ok');
  // Redsys's id for the card goes from D1 before it's used. If it can't, the payment is let go, uncharged.
  const taken = await takeCheck(env.DB, ref).catch((error: unknown) => {
    console.error('Couldn’t take a bank’s check to end it', { ref, error });
    return false;
  });
  if (!taken) {
    const { orderId, paymentId, redsysOrder } = found;
    const outcome = { response: 'KO', lapsed: true, failureReason: 'No s’ha arribat a cobrar' };
    await dispatchToRoom(env, found, { kind: 'checked', orderId, paymentId, redsysOrder, outcome });
    return back('ko');
  }
  const ending = finish(env, { ...found, check }, answer.data.cres);
  waitUntil(ending);
  const ended = await Promise.race([
    ending,
    new Promise<undefined>((resolve) => {
      setTimeout(resolve, CHECK_WAIT_MS);
    }),
  ]);
  return back(ended ?? 'ok');
}
