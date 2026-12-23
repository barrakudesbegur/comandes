import { z } from 'zod';

import { config } from '../../env.ts';
import { keptCardIn } from '../../features/payments/card-form.ts';
import { redsysGateway } from '../../features/payments/gateway.ts';
import { queryRoom } from '../../room/stub.ts';
import { returnLocation } from '../paycomet/return.ts';
import { dispatchToRoom, formFields } from './notification.ts';
import { backUrl } from './pay-page.ts';
import { findRedsysRef, type RedsysRef, takeCheck } from './refs.ts';

/**
 * `POST /v1/redsys/check/{ref}`: the customer's bank sends them back here after its own check of a card typed in our form
 * (3-D Secure, ADR 0021), with its answer (`cres`). It's a form their browser posts, so it proves nothing by itself:
 * Redsys gets it and asks the bank. Only then is the card charged, once (`takeCheck`).
 *
 * Before that, the payment must still be the order's: one superseded by another try, or whose order expired while the
 * customer was at their bank, is left uncharged. Afterwards the room hears the result as from a return, and the customer
 * goes on to the try's return URL with `payment=ok|ko`. If Redsys's answer is lost, that's `ok`: the order's page says
 * «Confirmant el pagament…» until the notification or the polling settles it.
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

/** Whether the payment is still the one to pay. If the room can't say, it goes on: an excess is refunded. */
async function stillCurrent(env: Env, found: RedsysRef): Promise<boolean> {
  try {
    const { current } = await queryRoom(
      env,
      found.eventId,
      'payments.redsysTryCurrent',
      { orderId: found.orderId, paymentId: found.paymentId, redsysOrder: found.redsysOrder },
      { kind: 'system' },
    );
    return current;
  } catch (error) {
    console.warn('Couldn’t ask the room whether a checked payment is current', { ref: found.ref, error });
    return true;
  }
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
      await dispatchToRoom(env, found, { kind: 'returned', ...where, result: 'ko', outcome });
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
      kind: 'returned',
      ...where,
      result: 'ok',
      outcome,
      ...(card === undefined ? {} : { card }),
    });
    return 'ok';
  } catch (error) {
    console.warn('A checked card payment may have gone through: waiting for Redsys’s word', { ref: found.ref, error });
    return undefined;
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
  const back = backUrl(cfg.publicOrigin, ref);
  const { check } = found;
  const answer = Answer.safeParse(await formFields(request));
  // A repeated answer (a reload of the bank's last page), or none: the return asks Redsys what became of it.
  if (check === undefined || !answer.success) return goTo(back);
  if (!(await stillCurrent(env, found))) return goTo(returnLocation(found.returnUrl, 'ko', found.orderId));
  if (!(await takeCheck(env.DB, ref))) return goTo(back);
  const ending = finish(env, { ...found, check }, answer.data.cres);
  waitUntil(ending);
  const ended = await Promise.race([
    ending,
    new Promise<undefined>((resolve) => {
      setTimeout(resolve, CHECK_WAIT_MS);
    }),
  ]);
  return goTo(returnLocation(found.returnUrl, ended ?? 'ok', found.orderId));
}
