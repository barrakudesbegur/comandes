import { config } from '../../env.ts';
import { redsysGateway } from '../../features/payments/gateway.ts';
import { queryRoom } from '../../room/stub.ts';
import { returnLocation } from '../paycomet/return.ts';
import {
  dispatchToRoom,
  keptCardOf,
  paymentOutcome,
  type RedsysResult,
  SignedFields,
  verifiedResult,
} from './notification.ts';
import { outcomeOf } from './payments.ts';
import { findRedsysRef, type RedsysRef } from './refs.ts';

/**
 * `GET /v1/redsys/return/{ref}/{ok|ko|back}`: where Redsys's page sends the customer back (`UrlOK`, `UrlKO`), and
 * where comandes' page sends one it won't post again (`back`). Paths, not a query, so Redsys's added parameters
 * can't clash with ours.
 *
 * With «Enviar parámetros en las URLs» on, Redsys's GET carries the three signed fields of the notification
 * (redirection manual v4.2, p.17): checked like one, they're the try's final state at once. Otherwise the API asks
 * Redsys's query service (for about 2 s). Either way the room hears of it (`returned`), so the order page often already
 * shows it paid; then a redirect (302) to the try's return URL with `payment=ok|ko` and `orderId` added. `payment=ok`
 * only says the customer finished on the page: the notification stays the source of truth.
 */

/** How long the customer waits for Redsys's answer before being sent on; the check finishes in the background. */
export const RETURN_WAIT_MS = 2_000;

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
}

type Final = { readonly response: 'OK' | 'KO' } & Record<string, unknown>;

/** The return's signed fields, when they're there and Redsys's for this try's payment. */
async function signedResult(env: Env, request: Request, found: RedsysRef): Promise<RedsysResult | undefined> {
  const redsys = config(env).redsys;
  if (redsys === undefined) return undefined;
  const query = new URL(request.url).searchParams;
  // A query reads an unescaped `+` (standard Base64) as a space: put it back.
  const field = (name: string) => query.get(name)?.replaceAll(' ', '+') ?? undefined;
  const parsed = SignedFields.safeParse({
    Ds_SignatureVersion: field('Ds_SignatureVersion'),
    Ds_MerchantParameters: field('Ds_MerchantParameters'),
    Ds_Signature: field('Ds_Signature'),
  });
  if (!parsed.success) return undefined;
  const result = await verifiedResult(redsys, parsed.data);
  if (result?.ds_order !== found.redsysOrder || result.ds_transactiontype.trim() !== '0') {
    console.warn('A Redsys return whose signed fields aren’t its try’s', { ref: found.ref });
    return undefined;
  }
  return result;
}

/** Signed fields as a final state. */
function signedOutcome(result: RedsysResult | undefined): Final | undefined {
  if (result === undefined) return undefined;
  const outcome = paymentOutcome(result);
  return outcome['response'] === 'OK' || outcome['response'] === 'KO'
    ? { ...outcome, response: outcome['response'] }
    : undefined;
}

/** The try's final state from the query, or `undefined` while it's unfinished or Redsys couldn't say. */
async function askedOutcome(env: Env, found: RedsysRef): Promise<Final | undefined> {
  const gateway = redsysGateway(env, config(env));
  if (gateway === undefined) return undefined;
  try {
    const outcome = outcomeOf(
      await gateway.status(found.redsysOrder, { timeoutMs: RETURN_WAIT_MS }),
      found.amountCents,
    );
    return outcome === undefined ? undefined : { ...outcome };
  } catch (error) {
    console.warn('The Redsys query failed on the return', { ref: found.ref, error });
    return undefined;
  }
}

async function check(env: Env, request: Request, found: RedsysRef, result: 'ok' | 'ko'): Promise<Final | undefined> {
  const signed = await signedResult(env, request, found);
  const outcome = signedOutcome(signed) ?? (await askedOutcome(env, found));
  // A card the try asked to keep comes with the signed fields too, as an early copy of the notification's.
  const card = signed !== undefined && found.card?.kind === 'save' ? keptCardOf(signed) : undefined;
  await dispatchToRoom(env, found, {
    kind: 'returned',
    orderId: found.orderId,
    paymentId: found.paymentId,
    redsysOrder: found.redsysOrder,
    result,
    ...(outcome === undefined ? {} : { outcome }),
    ...(card === undefined ? {} : { card }),
  });
  return outcome;
}

/** Whether the room has it paid, or being charged. */
async function settledElsewhere(env: Env, found: RedsysRef): Promise<boolean> {
  const { orderId, paymentId, redsysOrder } = found;
  try {
    const input = { orderId, paymentId, redsysOrder };
    const { state } = await queryRoom(env, found.eventId, 'payments.redsysTryState', input, { kind: 'system' });
    return state !== 'open';
  } catch (error) {
    console.warn('Couldn’t ask the room where a Redsys try stands', { ref: found.ref, error });
    return false;
  }
}

export async function redsysReturnRoute(
  env: Env,
  request: Request,
  ref: string,
  said: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const cfg = config(env);
  const found = await findRedsysRef(env.DB, cfg.sessionPepper, ref);
  if (found === undefined) return redirect(cfg.publicOrigin);
  // `back` (comandes' page opened again, or Back from Redsys's) counts as a return without paying, unless Redsys says
  // it was paid.
  const result = said === 'ok' ? 'ok' : 'ko';
  const checked = check(env, request, found, result).catch((error: unknown) => {
    console.error('Redsys return check failed', { ref, error });
    return undefined;
  });
  waitUntil(checked);
  const outcome = await Promise.race([
    checked,
    new Promise<undefined>((resolve) => {
      setTimeout(resolve, RETURN_WAIT_MS + 500);
    }),
  ]);
  const told = outcome === undefined ? result : outcome.response === 'OK' ? 'ok' : 'ko';
  // One being charged right now (its page opened again meanwhile) is confirmed, not refused.
  const shown = told === 'ko' && (await settledElsewhere(env, found)) ? 'ok' : told;
  return redirect(returnLocation(found.returnUrl, shown, found.orderId));
}
