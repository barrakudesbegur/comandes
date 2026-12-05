import { cents, formatEur } from '@comandes/domain';

import { config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { recordFakeOutcome } from './fake.ts';
import { handlePaycometNotification, type PaycometNotification, verifyNotification } from './notification.ts';
import { findRef, type PaycometRef } from './refs.ts';
import { notificationHash } from './signature.ts';

/**
 * The local PAYCOMET fake's page (./fake.ts): `GET /v1/paycomet/fake/{ref}` shows the amount and two buttons;
 * `POST` sends the notification PAYCOMET would (signed, through the real handler) and returns like PAYCOMET's page
 * (`/v1/paycomet/return/{ref}?r=ok|ko`). Anywhere the fake is off, both are a 404.
 */

/** No script: plain forms. Inline styles only, and nothing else may load. */
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";

async function fakeRef(env: Env, ref: string): Promise<PaycometRef> {
  const cfg = config(env);
  if (cfg.paycomet?.fake !== true) throw new ApiProblem('notFound');
  const found = await findRef(env.DB, cfg.sessionPepper, ref);
  if (found === undefined) throw new ApiProblem('notFound');
  return found;
}

export async function fakePageRoute(env: Env, ref: string): Promise<Response> {
  const found = await fakeRef(env, ref);
  const amount = formatEur(cents(found.amountCents));
  const html = `<!doctype html>
<html lang="ca">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PAYCOMET de prova</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 24rem; margin: 3rem auto; padding: 0 1rem; text-align: center">
    <p style="font-size: 0.875rem">PAYCOMET de prova · no es cobra res</p>
    <h1 style="font-size: 2.5rem; margin: 1rem 0 2rem">${amount}</h1>
    <form method="post">
      <button name="result" value="ok" style="width: 100%; min-height: 48px; font-size: 1.125rem; margin-bottom: 1rem">Pagar</button>
      <button name="result" value="ko" style="width: 100%; min-height: 48px; font-size: 1.125rem">Fallar</button>
    </form>
  </body>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': PAGE_CSP,
      'cache-control': 'no-store',
    },
  });
}

/** PAYCOMET's `BankDateTime`, to the millisecond so two taps never share an Idempotency-Key. */
function bankDateTime(now: Date): string {
  return now.toISOString().replace(/\D/gu, '').slice(0, 17);
}

export async function fakePayRoute(env: Env, ref: string, request: Request): Promise<Response> {
  const found = await fakeRef(env, ref);
  const cfg = config(env);
  const paycomet = cfg.paycomet;
  if (paycomet === undefined) throw new ApiProblem('notFound');
  const form = await request.formData().catch(() => undefined);
  const result = form?.get('result') === 'ok' ? 'ok' : 'ko';
  const fields = {
    transactionType: '1',
    order: found.ref,
    amount: String(found.amountCents),
    currency: 'EUR',
    bankDateTime: bankDateTime(new Date()),
    response: result === 'ok' ? 'OK' : 'KO',
  };
  const notification: PaycometNotification = {
    TransactionType: fields.transactionType,
    Order: fields.order,
    Amount: fields.amount,
    Currency: fields.currency,
    BankDateTime: fields.bankDateTime,
    Response: fields.response,
    ...(result === 'ok' ? { AuthCode: 'FAKE01' } : { ErrorID: '190', ErrorDescription: 'Operació denegada (prova)' }),
    NotificationHash: await notificationHash(paycomet, fields),
  };
  if (!(await verifyNotification(paycomet, notification))) throw new Error('The fake signed a notification badly');
  const outcome = await handlePaycometNotification(env, cfg, notification);
  if (outcome === 'retry') throw new ApiProblem('internal');
  recordFakeOutcome(
    found.ref,
    result === 'ok'
      ? { state: 'succeeded', amountCents: found.amountCents, currency: 'EUR', authCode: 'FAKE01', refundedCents: [] }
      : { state: 'failed', failureReason: 'PAYCOMET: Operació denegada (prova)', refundedCents: [] },
  );
  return new Response(null, {
    status: 303,
    headers: {
      location: `${cfg.publicOrigin}/v1/paycomet/return/${found.ref}?r=${result}`,
      'cache-control': 'no-store',
    },
  });
}
