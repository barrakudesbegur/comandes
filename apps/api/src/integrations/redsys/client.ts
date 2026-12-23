import { z } from 'zod';

import { type Cents, cents } from '@comandes/domain';

import type { RedsysConfig, RedsysSignatureVersion } from '../../env.ts';
import {
  decodeParameters,
  encodeParameters,
  isReadableVersion,
  type RedsysParameters,
  keyFor,
  sameSignature,
  sign,
  signSoap,
  verify,
} from './signature.ts';

/**
 * Redsys's two server-to-server services (ADR 0017), over `fetch`, each answer checked:
 * - REST (`trataPeticionREST`): JSON with the three signed fields in, and either the signed fields or
 *   `{ "errorCode": "SIS0xxx" }` out, with HTTP 200 either way (REST manual v4.0.1, p.15). Refunds go this way.
 * - The query service (Consulta SOAP, `SerClsWSConsulta`, operation `consultaOperaciones`): an XML message in one
 *   string, `cadenaXML`, signed with `HMAC_SHA256_V1`, its only version; the answer in `consultaOperacionesReturn`
 *   (manual RS.TE.CEL.MAN.0021 v1.4; WSDL at https://sis.redsys.es/apl02/services/SerClsWSConsulta?wsdl).
 *
 * Neither has an idempotency key: callers never repeat what may have happened without asking the query first.
 */

/** Redsys's own timeout is 30 s; it advises clients to wait 40–50 (REST manual, p.51). */
const REST_TIMEOUT_MS = 45_000;
const SOAP_TIMEOUT_MS = 10_000;

/** A Redsys refusal or failure. `unclear`: Redsys may have done it anyway (a timeout, a 5xx, the network). */
export class RedsysApiError extends Error {
  override readonly name = 'RedsysApiError';
  /** Redsys's code, `SIS0xxx` (REST), `XML00xx` (query), or a `Ds_Response` such as `0950`. */
  readonly code: string | undefined;
  readonly status: number;
  readonly unclear: boolean;

  constructor(status: number, code: string | undefined, message: string, unclear: boolean) {
    super(`Redsys ${String(status)}${code === undefined ? '' : ` ${code}`}: ${message}`);
    this.status = status;
    this.code = code;
    this.unclear = unclear;
  }
}

/** A `Ds_Response` as a number (`0000`, `0`, `900`, `0900`…), or `undefined`. */
export function responseCode(response: string | undefined): number | undefined {
  return response !== undefined && /^\d{1,4}$/u.test(response.trim()) ? Number(response.trim()) : undefined;
}

/** A payment authorised: `Ds_Response` 0000 to 0099 (parameters page). */
export function authorised(response: string | undefined): boolean {
  const code = responseCode(response);
  return code !== undefined && code <= 99;
}

/** Codes comandes tells apart (parameters page; Consulta SOAP manual §5). */
export const REDSYS_CODES = {
  /** A refund that can never go through: no such order, not authorised, more than was paid, refunds not allowed. */
  refundRefused: ['SIS0054', 'SIS0056', 'SIS0057', 'SIS0214', 'SIS0416', 'SIS0417', '0950'],
  /** «Error de duplicidad de operación. Se puede intentar de nuevo»: the same refund within about 10 s. */
  duplicate: ['SIS0295'],
  /** The query: no operations for that order. */
  noOperations: 'XML0024',
  /** The query: a bad signature (a wrong key, merchant code or terminal), or a terminal that's been closed. */
  rejected: ['XML0023', 'XML0028'],
  /** The query isn't allowed for this merchant («el comercio no puede utilizar la consulta SOAP»). */
  queryOff: 'XML0041',
} as const;

const SignedAnswer = z.object({
  Ds_SignatureVersion: z.string(),
  Ds_MerchantParameters: z.string().min(1),
  Ds_Signature: z.string().min(1),
});
const ErrorAnswer = z.object({ errorCode: z.string().min(1) });

/** One REST call, signed in the config's version. Returns Redsys's parameters, signature checked. */
export async function restCall(
  config: RedsysConfig,
  parameters: RedsysParameters,
  options: { readonly timeoutMs?: number; readonly url?: string; readonly version?: RedsysSignatureVersion } = {},
): Promise<Record<string, string>> {
  const named = parameters['DS_MERCHANT_ORDER'];
  const order = typeof named === 'string' ? named : '';
  const version = options.version ?? config.signatureVersion;
  const merchantParameters = encodeParameters(version, parameters);
  const body = {
    Ds_SignatureVersion: version,
    Ds_MerchantParameters: merchantParameters,
    Ds_Signature: await sign(version, keyFor(config, version), order, merchantParameters),
  };
  let response: Response;
  let text: string;
  try {
    response = await fetch(options.url ?? config.hosts.rest, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? REST_TIMEOUT_MS),
    });
    // Read in here too: the timeout or a cut connection can come after Redsys has done it, halfway through its answer.
    text = await response.text();
  } catch (error) {
    throw new RedsysApiError(0, undefined, String(error), true);
  }
  if (!response.ok) throw new RedsysApiError(response.status, undefined, text.slice(0, 200), response.status >= 500);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new RedsysApiError(response.status, undefined, 'The answer isn’t JSON', true);
  }
  const failed = ErrorAnswer.safeParse(json);
  if (failed.success) throw new RedsysApiError(response.status, failed.data.errorCode, 'refused', false);
  const signed = SignedAnswer.safeParse(json);
  if (!signed.success) throw new RedsysApiError(response.status, undefined, 'An answer of an unexpected shape', true);
  const fields = decodeParameters(signed.data.Ds_MerchantParameters);
  const answerVersion = signed.data.Ds_SignatureVersion;
  if (
    fields === undefined ||
    !isReadableVersion(answerVersion) ||
    !(await verify(
      answerVersion,
      keyFor(config, answerVersion),
      fields['ds_order'] ?? order,
      signed.data.Ds_MerchantParameters,
      signed.data.Ds_Signature,
    ))
  ) {
    // It answered, but in a way we can't trust: it may well have done it.
    throw new RedsysApiError(response.status, undefined, 'An answer whose signature doesn’t check', true);
  }
  return fields;
}

// The query service ------------------------------------------------------------------------------------------------

/** One operation on an order, as the query lists it. */
export interface RedsysOperation {
  readonly transactionType: string;
  /** `Ds_State`: S requested, P authorising, A authenticating, F finished, T technical error, W at a wallet. */
  readonly state: string | undefined;
  readonly response: string | undefined;
  readonly amountCents: Cents | undefined;
  readonly currency: string | undefined;
  readonly authCode: string | undefined;
}

/**
 * A `<Response>` block of the query's answer, its children by lower-cased tag (Consulta SOAP manual §3.2.2). Fields we
 * don't read come along and are ignored; a block whose fields aren't what the manual says is a broken answer.
 */
const MonitorOperation = z.object({
  ds_transactiontype: z.string().regex(/^\d{1,3}$/u),
  ds_state: z
    .string()
    .regex(/^[A-Z]$/u)
    .optional(),
  ds_response: z
    .string()
    .regex(/^\d{1,4}$/u)
    .optional(),
  ds_amount: z
    .string()
    .regex(/^\d{1,12}$/u)
    .transform((value) => cents(Number(value)))
    .optional(),
  ds_currency: z
    .string()
    .regex(/^\d{1,4}$/u)
    .optional(),
  ds_authorisationcode: z.string().max(64).optional(),
});

const ORDER = /^[0-9A-Za-z]{1,12}$/u;

function unescapeXml(value: string): string {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

/** The flat `<Tag>value</Tag>` children of an element, by tag. */
function children(xml: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of xml.matchAll(/<([A-Za-z_][\w.-]*)>([^<]*)<\/\1>/gu)) {
    const [, tag, value] = match;
    if (tag !== undefined && value !== undefined) fields[tag.toLowerCase()] = value.trim();
  }
  return fields;
}

function operation(fields: Record<string, string>): RedsysOperation {
  const parsed = MonitorOperation.safeParse(fields);
  if (!parsed.success) {
    throw new RedsysApiError(
      200,
      undefined,
      `A query answer of an unexpected shape: ${z.prettifyError(parsed.error)}`,
      true,
    );
  }
  const block = parsed.data;
  return {
    transactionType: block.ds_transactiontype,
    state: block.ds_state,
    response: block.ds_response,
    amountCents: block.ds_amount,
    currency: block.ds_currency,
    authCode: block.ds_authorisationcode,
  };
}

/** The `<Messages>` document of a query (`Monitor`: every operation on one order). */
export async function monitorMessage(
  config: Pick<RedsysConfig, 'merchantCode' | 'terminal' | 'secretKey'>,
  order: string,
): Promise<string> {
  if (!ORDER.test(order)) throw new RangeError(`Not a Redsys order number: ${order}`);
  const version =
    '<Version Ds_Version="0.0"><Message><Monitor>' +
    `<Ds_MerchantCode>${config.merchantCode}</Ds_MerchantCode><Ds_Terminal>${config.terminal}</Ds_Terminal>` +
    `<Ds_Order>${order}</Ds_Order></Monitor></Message></Version>`;
  const signature = await signSoap(config.secretKey, order, version);
  return `<Messages>${version}<Signature>${signature}</Signature><SignatureVersion>HMAC_SHA256_V1</SignatureVersion></Messages>`;
}

/**
 * What the query says about an order, from its answer (the text of `consultaOperacionesReturn`, unescaped): the
 * operations, or an error code. A signature on the answer is checked against the order's key.
 */
export async function readMonitorAnswer(
  config: Pick<RedsysConfig, 'secretKey'>,
  order: string,
  answer: string,
): Promise<readonly RedsysOperation[]> {
  const error = /<Ds_ErrorCode>\s*([A-Z0-9]+)\s*<\/Ds_ErrorCode>/u.exec(answer)?.[1];
  if (error === REDSYS_CODES.noOperations) return [];
  if (error !== undefined) {
    throw new RedsysApiError(200, error, error === REDSYS_CODES.queryOff ? 'the query is off' : 'refused', false);
  }
  const version = /<Version\b[^>]*>[\s\S]*<\/Version>/u.exec(answer)?.[0];
  if (version === undefined) throw new RedsysApiError(200, undefined, 'An answer with no <Version>', true);
  const signature = /<Signature>\s*([^<]+?)\s*<\/Signature>/u.exec(answer)?.[1];
  if (signature !== undefined && !sameSignature(await signSoap(config.secretKey, order, version), signature)) {
    throw new RedsysApiError(200, undefined, 'A query answer whose signature doesn’t check', true);
  }
  return [...version.matchAll(/<Response\b[^>]*>([\s\S]*?)<\/Response>/gu)].map((match) =>
    operation(children(match[1] ?? '')),
  );
}

/** Every operation Redsys has on an order (`Monitor`). An order it never saw has none. */
export async function monitor(
  config: RedsysConfig,
  order: string,
  options: { readonly timeoutMs?: number } = {},
): Promise<readonly RedsysOperation[]> {
  const message = await monitorMessage(config, order);
  const envelope =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:web="http://webservices.apl02.redsys.es"><soapenv:Header/><soapenv:Body><web:consultaOperaciones>' +
    `<cadenaXML><![CDATA[${message}]]></cadenaXML></web:consultaOperaciones></soapenv:Body></soapenv:Envelope>`;
  let response: Response;
  try {
    response = await fetch(config.hosts.soap, {
      method: 'POST',
      headers: { 'content-type': 'text/xml; charset=utf-8', soapaction: 'consultaOperaciones' },
      body: envelope,
      signal: AbortSignal.timeout(options.timeoutMs ?? SOAP_TIMEOUT_MS),
    });
  } catch (error) {
    throw new RedsysApiError(0, undefined, String(error), true);
  }
  const text = await response.text();
  if (!response.ok) throw new RedsysApiError(response.status, undefined, text.slice(0, 200), true);
  const returned =
    /<(?:[\w-]+:)?consultaOperacionesReturn[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?consultaOperacionesReturn>/u.exec(text)?.[1];
  if (returned === undefined) {
    throw new RedsysApiError(response.status, undefined, 'No consultaOperacionesReturn', true);
  }
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/u.exec(returned)?.[1];
  return readMonitorAnswer(config, order, cdata ?? unescapeXml(returned));
}
