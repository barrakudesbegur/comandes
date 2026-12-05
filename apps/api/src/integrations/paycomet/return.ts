import { config } from '../../env.ts';
import { paycometGateway } from '../../features/payments/gateway.ts';
import { dispatchToRoom } from './notification.ts';
import { outcomeOf, type PaycometStatus } from './payments.ts';
import { findRef, type PaycometRef } from './refs.ts';

/**
 * `GET /v1/paycomet/return/{ref}?r=ok|ko`: where PAYCOMET's page sends the customer back (`urlOk`/`urlKo`). It asks
 * PAYCOMET for the attempt's state at once (`/info`, for about 2 s) and hands a final one to the room, so the order
 * page often already shows it paid; then it redirects (302) to the attempt's return URL with `payment=ok|ko` and
 * `orderId` added to its query. `payment=ok` only says the customer finished on the page: the notification, or this
 * check, is what pays the order. An unknown reference goes to comandes' home page.
 */

/** How long the customer waits for PAYCOMET's answer before being sent on; the check finishes in the background. */
export const RETURN_WAIT_MS = 2_000;

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
}

/** The return URL with the outcome added; its own query is kept. */
export function returnLocation(returnUrl: string, result: 'ok' | 'ko', orderId: string): string {
  const target = new URL(returnUrl);
  target.searchParams.set('payment', result);
  target.searchParams.set('orderId', orderId);
  return target.toString();
}

async function check(env: Env, found: PaycometRef, result: 'ok' | 'ko'): Promise<PaycometStatus | undefined> {
  const gateway = paycometGateway(env, config(env));
  let status: PaycometStatus | undefined;
  if (gateway !== undefined) {
    try {
      status = await gateway.info(found.ref, { timeoutMs: RETURN_WAIT_MS });
    } catch (error) {
      console.warn('PAYCOMET /info failed on the return', { ref: found.ref, error });
    }
  }
  const outcome = status === undefined ? undefined : outcomeOf(status);
  await dispatchToRoom(env, found.eventId, {
    kind: 'returned',
    orderId: found.orderId,
    paymentId: found.paymentId,
    paycometOrder: found.ref,
    result,
    ...(outcome === undefined ? {} : { outcome }),
  });
  return status;
}

export async function paycometReturnRoute(
  env: Env,
  request: Request,
  ref: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const cfg = config(env);
  const found = await findRef(env.DB, cfg.sessionPepper, ref);
  if (found === undefined) return redirect(cfg.publicOrigin);
  const given = new URL(request.url).searchParams.get('r');
  const said = given === 'ok' || given === 'ko' ? given : undefined;
  const checked = check(env, found, said ?? 'ko').catch((error: unknown) => {
    console.error('PAYCOMET return check failed', { ref, error });
    return undefined;
  });
  waitUntil(checked);
  const status = await Promise.race([
    checked,
    new Promise<undefined>((resolve) => {
      setTimeout(resolve, RETURN_WAIT_MS + 500);
    }),
  ]);
  const result = said ?? (status?.state === 'succeeded' ? 'ok' : 'ko');
  return redirect(returnLocation(found.returnUrl, result, found.orderId));
}
