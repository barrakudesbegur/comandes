import { z } from 'zod';

import { cents, formatEur } from '@comandes/domain';

import { config, type RedsysConfig } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { recordFakeRedsysOutcome } from './fake.ts';
import { handleRedsysNotification, SignedFields, verifiedResult } from './notification.ts';
import { decodeParameters, encodeParameters, isReadableVersion, keyFor, sign, verify } from './signature.ts';

/**
 * The local Redsys fake's page (./fake.ts): comandes' page posts its signed form to `POST /v1/redsys/fake/realizarPago`,
 * which checks the signature with the real code and shows the amount and four buttons. Each posts to
 * `…/realizarPago/result`, which sends the notification Redsys would (signed, through the real handler) and comes back
 * like Redsys, to the try's `UrlOK` or `UrlKO` with the signed fields in the query. Anywhere the fake is off, a 404.
 */

/** No script: plain forms. Inline styles only, and nothing else may load. */
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";

/** What the buttons do: `Ds_Response`, and `Ds_ProcessedPayMethod` (3 a card, 68 Bizum). */
const RESULTS = {
  card: { response: '0000', method: '3', label: 'Pagar amb targeta' },
  bizum: { response: '0000', method: '68', label: 'Pagar amb Bizum' },
  refused: { response: '0190', method: '3', label: 'Fallar' },
  cancelled: { response: '9915', method: '', label: 'Cancel·lar' },
} as const;
type Result = keyof typeof RESULTS;
const RESULT_KEYS: readonly Result[] = ['card', 'bizum', 'refused', 'cancelled'];

const AskedForm = z.object({
  ds_merchant_order: z.string().min(4).max(12),
  ds_merchant_amount: z.string().regex(/^\d{1,12}$/u),
  ds_merchant_urlok: z.url(),
  ds_merchant_urlko: z.url(),
  ds_merchant_merchantdata: z.string().max(1024).optional(),
  ds_merchant_paymethods: z.string().max(10).optional(),
  ds_merchant_bizum_mobilenumber: z.string().max(20).optional(),
  ds_merchant_bizum_idoper: z.string().max(64).optional(),
  ds_merchant_identifier: z.string().max(40).optional(),
});

function fakeRedsys(env: Env): RedsysConfig {
  const redsys = config(env).redsys;
  if (redsys?.fake !== true) throw new ApiProblem('notFound');
  return redsys;
}

async function formOf(request: Request): Promise<Record<string, string>> {
  const form = await request.formData().catch(() => undefined);
  const fields: Record<string, string> = {};
  for (const [name, value] of form?.entries() ?? []) if (typeof value === 'string') fields[name] = value;
  return fields;
}

/** The posted form's request, its signature checked as Redsys would. */
async function signedRequest(redsys: RedsysConfig, fields: Record<string, string>) {
  const signed = SignedFields.safeParse(fields);
  if (!signed.success) throw new ApiProblem('validation', { issues: [{ path: [], message: 'Not a Redsys form' }] });
  const version = signed.data.Ds_SignatureVersion;
  const request = AskedForm.safeParse(decodeParameters(signed.data.Ds_MerchantParameters));
  if (
    !isReadableVersion(version) ||
    !request.success ||
    !(await verify(
      version,
      keyFor(redsys, version),
      request.data.ds_merchant_order,
      signed.data.Ds_MerchantParameters,
      signed.data.Ds_Signature,
    ))
  ) {
    // Redsys's own answer to a bad signature.
    throw new ApiProblem('validation', { issues: [{ path: ['Ds_Signature'], message: 'SIS0042' }] });
  }
  return { signed: signed.data, request: request.data };
}

function hidden(fields: SignedFields): string {
  return Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${value.replaceAll('"', '&quot;')}" />`)
    .join('');
}

export async function fakeRedsysPageRoute(env: Env, request: Request): Promise<Response> {
  const redsys = fakeRedsys(env);
  const { signed, request: asked } = await signedRequest(redsys, await formOf(request));
  const amount = formatEur(cents(Number(asked.ds_merchant_amount)));
  // Bizum only (`PAYMETHODS` `z`): no card, and the mobile filled in, or Bizum's own confirmation of a request to pay.
  const bizumOnly = asked.ds_merchant_paymethods === 'z';
  const shown = bizumOnly ? RESULT_KEYS.filter((result) => result !== 'card') : RESULT_KEYS;
  const bizumLine = !bizumOnly
    ? ''
    : asked.ds_merchant_bizum_idoper === undefined
      ? `Bizum · ${asked.ds_merchant_bizum_mobilenumber ?? 'el teu mòbil'}`
      : 'Bizum · confirma-ho amb el codi per SMS';
  const buttons = shown
    .map(
      (result) =>
        `<button name="result" value="${result}" style="width: 100%; min-height: 48px; font-size: 1.125rem; ` +
        `margin-bottom: 1rem">${RESULTS[result].label}</button>`,
    )
    .join('');
  const html = `<!doctype html>
<html lang="ca">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Redsys de prova</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 24rem; margin: 3rem auto; padding: 0 1rem; text-align: center">
    <p style="font-size: 0.875rem">Redsys de prova · no es cobra res · ${asked.ds_merchant_order}</p>
    <h1 style="font-size: 2.5rem; margin: 1rem 0 2rem">${amount}</h1>
    ${bizumLine === '' ? '' : `<p>${bizumLine.replaceAll('<', '&lt;')}</p>`}
    <form method="post" action="/v1/redsys/fake/realizarPago/result">${hidden(signed)}${buttons}</form>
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

/** Redsys's date and hour in a notification, URL-encoded as it sends them. */
function dateAndHour(now: Date): { readonly date: string; readonly hour: string } {
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    date: encodeURIComponent(`${pad(now.getUTCDate())}/${pad(now.getUTCMonth() + 1)}/${String(now.getUTCFullYear())}`),
    hour: encodeURIComponent(`${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`),
  };
}

export async function fakeRedsysResultRoute(env: Env, request: Request): Promise<Response> {
  const redsys = fakeRedsys(env);
  const fields = await formOf(request);
  const { request: asked } = await signedRequest(redsys, fields);
  const chosen = RESULT_KEYS.find((key) => key === fields['result']) ?? 'refused';
  const { response, method } = RESULTS[chosen];
  const paid = response === '0000';
  const { date, hour } = dateAndHour(new Date());
  const parameters: Record<string, string> = {
    Ds_Date: date,
    Ds_Hour: hour,
    Ds_Amount: asked.ds_merchant_amount,
    Ds_Currency: '978',
    Ds_Order: asked.ds_merchant_order,
    Ds_MerchantCode: redsys.merchantCode,
    Ds_Terminal: redsys.terminal,
    Ds_Response: response,
    Ds_MerchantData: asked.ds_merchant_merchantdata ?? '',
    Ds_SecurePayment: paid ? '1' : '0',
    Ds_TransactionType: '0',
    Ds_ConsumerLanguage: '3',
    Ds_AuthorisationCode: paid ? 'FAKE01' : '',
    ...(method === '' ? {} : { Ds_ProcessedPayMethod: method }),
    // A card kept for later (`REQUIRED`): Redsys's reference and what it says of the card (Tokenización CIT).
    ...(paid && method === '3' && asked.ds_merchant_identifier === 'REQUIRED'
      ? {
          Ds_Merchant_Identifier: `fake${asked.ds_merchant_order.toLowerCase()}`.padEnd(40, '0'),
          Ds_ExpiryDate: '4912',
          Ds_Card_Number: '454881******0004',
          Ds_Card_Brand: '1',
          Ds_Merchant_Cof_Txnid: '2512180000001',
        }
      : {}),
  };
  const version = redsys.signatureVersion;
  const merchantParameters = encodeParameters(version, parameters);
  const notification = {
    Ds_SignatureVersion: version,
    Ds_MerchantParameters: merchantParameters,
    Ds_Signature: await sign(version, keyFor(redsys, version), asked.ds_merchant_order, merchantParameters),
  };
  const result = await verifiedResult(redsys, notification);
  if (result === undefined) throw new Error('The Redsys fake signed a notification badly');
  const cfg = config(env);
  if ((await handleRedsysNotification(env, cfg, result, merchantParameters)) === 'retry') {
    throw new ApiProblem('internal');
  }
  recordFakeRedsysOutcome(
    asked.ds_merchant_order,
    paid
      ? {
          state: 'succeeded',
          amountCents: cents(Number(asked.ds_merchant_amount)),
          authCode: 'FAKE01',
          refundedCents: [],
        }
      : { state: 'failed', failureReason: `Redsys: ${response}`, refundedCents: [] },
  );
  // Back like Redsys, with «Enviar parámetros en las URLs» on.
  const back = new URL(paid ? asked.ds_merchant_urlok : asked.ds_merchant_urlko);
  for (const [name, value] of Object.entries(notification)) back.searchParams.set(name, value);
  return new Response(null, { status: 303, headers: { location: back.toString(), 'cache-control': 'no-store' } });
}
