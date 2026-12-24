import { z } from 'zod';

import { cardBrand, cardExpiry, cardLast4, type EventId } from '@comandes/domain';

import { sha256Hex } from '../../auth/crypto.ts';
import { type Config, config, type RedsysConfig } from '../../env.ts';
import { roomFor } from '../../room/stub.ts';
import type { RoomReply } from '../../room/types.ts';
import { authorised, responseCode } from './payments.ts';
import { findByRedsysOrder, type RedsysRef } from './refs.ts';
import { decodeParameters, isReadableVersion, keyFor, verify } from './signature.ts';

/**
 * `POST /v1/redsys/notifications`: Redsys's word on an operation (redirection manual v4.2, p.15), the source of truth
 * for whether a customer paid (ADR 0017). A form POST of `Ds_SignatureVersion`, `Ds_MerchantParameters` and
 * `Ds_Signature`, signed with the key derived from its `Ds_Order`: a bad signature gets 400 and changes nothing. The
 * order number says which event's room (`redsys_refs`), whose `payments.redsysUpdated` it runs as the system, with the
 * Idempotency-Key `redsys:{order}:{type}:{response}:{authorisation}:{amount}:{date hour}` (plus a hash of the
 * parameters when there's no authorisation code: `notificationKey`), so a repeat is answered from the first (Redsys
 * may notify an order more than once):
 * - 0, a payment: `Ds_Response` 0000–0099 is paid; anything else is refused (9915: the customer cancelled);
 * - 3, a refund: one of ours, or one made in Redsys's portal;
 * - anything else: acknowledged and ignored.
 *
 * It answers 200 once the room has it (or it isn't ours), and 500 when the room couldn't be reached: with
 * «Sincronización: Asíncrona», Redsys queues notifications and delivers them. Pending tries are polled too.
 */

export const REDSYS_COMMAND = 'payments.redsysUpdated';

const MAX_BODY_BYTES = 64 * 1024;

/** The three signed fields, from a form (the notification) or a query (the return). */
export const SignedFields = z.object({
  Ds_SignatureVersion: z.string().max(40),
  Ds_MerchantParameters: z.string().min(1).max(MAX_BODY_BYTES),
  Ds_Signature: z.string().min(1).max(200),
});
export type SignedFields = z.output<typeof SignedFields>;

/** A verified result's fields (lower case, URL-decoded: `decodeParameters`). Others come along and are ignored. */
export const RedsysResult = z.object({
  ds_order: z.string().min(1).max(12),
  ds_merchantcode: z.string().max(20),
  ds_terminal: z.string().max(10),
  ds_transactiontype: z.string().max(4),
  ds_response: z.string().max(10).optional(),
  ds_amount: z.string().max(20).optional(),
  ds_currency: z.string().max(10).optional(),
  ds_authorisationcode: z.string().max(64).optional(),
  ds_processedpaymethod: z.string().max(10).optional(),
  ds_merchantdata: z.string().max(1024).optional(),
  ds_date: z.string().max(20).optional(),
  ds_hour: z.string().max(20).optional(),
  // A card kept for later (Redsys › Tokenización CIT): its reference and what the bank says of it.
  ds_merchant_identifier: z.string().max(64).optional(),
  ds_expirydate: z.string().max(10).optional(),
  ds_card_brand: z.string().max(10).optional(),
  ds_card_number: z.string().max(32).optional(),
  ds_cardnumber: z.string().max(32).optional(),
  ds_card_last4: z.string().max(10).optional(),
  ds_merchant_cof_txnid: z.string().max(32).optional(),
});
export type RedsysResult = z.output<typeof RedsysResult>;

/** The parameters of three signed fields, when they're Redsys's for us: our key, our merchant and terminal. */
export async function verifiedResult(redsys: RedsysConfig, fields: SignedFields): Promise<RedsysResult | undefined> {
  const version = fields.Ds_SignatureVersion.trim();
  if (!isReadableVersion(version)) return undefined;
  const parameters = decodeParameters(fields.Ds_MerchantParameters);
  const parsed = RedsysResult.safeParse(parameters);
  if (!parsed.success) return undefined;
  const result = parsed.data;
  const signed = await verify(
    version,
    keyFor(redsys, version),
    result.ds_order,
    fields.Ds_MerchantParameters,
    fields.Ds_Signature,
  );
  if (!signed) return undefined;
  if (result.ds_merchantcode !== redsys.merchantCode || Number(result.ds_terminal) !== Number(redsys.terminal)) {
    console.warn('A signed Redsys result for another merchant or terminal', {
      merchant: result.ds_merchantcode,
      terminal: result.ds_terminal,
    });
    return undefined;
  }
  return result;
}

/** ISO 4217's alphabetic code for Redsys's numeric one (only euros are ours). */
function currencyOf(numeric: string | undefined): string {
  return numeric === undefined || numeric.trim() === '978' ? 'EUR' : numeric.trim();
}

/** A payment's outcome from a verified result (type 0), as `payments.redsysUpdated` takes it. */
export function paymentOutcome(result: RedsysResult): Record<string, unknown> {
  const amount =
    result.ds_amount !== undefined && /^\d{1,12}$/u.test(result.ds_amount) ? Number(result.ds_amount) : undefined;
  if (authorised(result.ds_response)) {
    const authCode = result.ds_authorisationcode?.trim();
    return {
      response: 'OK',
      ...(amount === undefined ? {} : { amountCents: amount }),
      currency: currencyOf(result.ds_currency),
      ...(authCode === undefined || authCode === '' ? {} : { authCode }),
    };
  }
  const code = result.ds_response?.trim() ?? '?';
  return {
    response: 'KO',
    failureReason: code === '9915' ? 'Redsys: 9915 (cancel·lat pel client)' : `Redsys: ${code}`,
  };
}

/**
 * The card a paid try asked Redsys to keep (`REQUIRED`), as `payments.redsysUpdated` takes it: the reference, its
 * expiry, and the brand and last four digits when the bank sends them. `undefined` without a usable reference and
 * expiry.
 */
export function keptCardOf(result: RedsysResult): Record<string, string> | undefined {
  if (!authorised(result.ds_response)) return undefined;
  const reference = result.ds_merchant_identifier?.trim() ?? '';
  const expiry = cardExpiry(result.ds_expirydate);
  if (!/^[0-9A-Za-z]{1,40}$/u.test(reference) || reference === 'REQUIRED' || expiry === undefined) return undefined;
  const brand = cardBrand(result.ds_card_brand);
  const last4 = cardLast4(result.ds_card_number ?? result.ds_cardnumber, result.ds_card_last4);
  const cofTxnid = result.ds_merchant_cof_txnid?.trim();
  return {
    reference,
    expiry,
    ...(brand === undefined ? {} : { brand }),
    ...(last4 === undefined ? {} : { last4 }),
    ...(cofTxnid === undefined || cofTxnid === '' || cofTxnid.length > 15 ? {} : { cofTxnid }),
  };
}

export type Outcome = 'handled' | 'ignored' | 'retry';

function text(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** The form's fields, url-encoded or multipart. */
export async function formFields(request: Request): Promise<Record<string, string> | undefined> {
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('multipart/form-data')) {
      const form = await request.formData();
      const fields: Record<string, string> = {};
      for (const [name, value] of form.entries()) if (typeof value === 'string') fields[name] = value;
      return fields;
    }
    // Bytes, not `text()`: workerd warns about reading a form as text.
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return undefined;
    return Object.fromEntries(new URLSearchParams(new TextDecoder().decode(bytes)));
  } catch {
    return undefined;
  }
}

export async function redsysNotificationRoute(env: Env, request: Request): Promise<Response> {
  const cfg = config(env);
  const redsys = cfg.redsys;
  if (redsys === undefined) return text(503, 'featureDisabled: redsys');
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return text(413, 'tooLarge');
  const fields = await formFields(request);
  if (fields === undefined) return text(400, 'badForm');
  const parsed = SignedFields.safeParse(withPluses(fields));
  if (!parsed.success) {
    console.warn('A Redsys notification that isn’t one', { fields: Object.keys(fields) });
    return text(400, 'notANotification');
  }
  const result = await verifiedResult(redsys, parsed.data);
  if (result === undefined) {
    console.warn('A Redsys notification with a bad signature, or not for us', {
      ip: request.headers.get('cf-connecting-ip') ?? '',
    });
    return text(400, 'badSignature');
  }
  let outcome: Outcome;
  try {
    outcome = await handleRedsysNotification(env, cfg, result, parsed.data.Ds_MerchantParameters);
  } catch (error) {
    console.error('Redsys notification failed', { order: result.ds_order, error });
    outcome = 'retry';
  }
  return outcome === 'retry' ? text(500, 'retry') : text(200, outcome === 'ignored' ? 'OK (ignored)' : 'OK');
}

const PAYMENT = '0';
const REFUND = '3';

const SIGNED = ['Ds_SignatureVersion', 'Ds_MerchantParameters', 'Ds_Signature'] as const;

/**
 * The signed fields with any space put back as `+`: a form reads an unescaped `+` (V1's standard Base64) as a space,
 * and a space is never part of Base64.
 */
export function withPluses(fields: Readonly<Record<string, string>>): Record<string, string> {
  const fixed: Record<string, string> = { ...fields };
  for (const name of SIGNED) {
    const value = fields[name];
    if (value !== undefined) fixed[name] = value.replaceAll(' ', '+');
  }
  return fixed;
}

/**
 * What tells two notifications apart, for the Idempotency-Key. A repeat of one has all of it the same. Two payments'
 * or refunds' results differ in their response, authorisation code or amount: each refund Redsys makes has its own
 * authorisation code («devolver o anular un pago»), so two of the same amount in the same minute stay two. Without an
 * authorisation code, the parameters themselves (Redsys adds `Ds_Control_<ms>` fields) tell them apart.
 */
export async function notificationKey(result: RedsysResult, merchantParameters: string): Promise<string> {
  const authorisation = result.ds_authorisationcode?.trim() ?? '';
  const parts = [
    'redsys',
    result.ds_order,
    result.ds_transactiontype.trim(),
    result.ds_response ?? '',
    authorisation,
    result.ds_amount ?? '',
    `${result.ds_date ?? ''} ${result.ds_hour ?? ''}`,
  ];
  if (authorisation === '') parts.push((await sha256Hex(merchantParameters)).slice(0, 32));
  return parts.join(':');
}

/** A verified notification, handed to the event's room. */
export async function handleRedsysNotification(
  env: Env,
  cfg: Config,
  result: RedsysResult,
  merchantParameters: string,
): Promise<Outcome> {
  const type = result.ds_transactiontype.trim();
  if (type !== PAYMENT && type !== REFUND) return 'ignored';
  const found = await findByRedsysOrder(env.DB, cfg.sessionPepper, result.ds_order);
  if (found === undefined) {
    console.warn('A Redsys notification for an order number that isn’t ours', { order: result.ds_order, type });
    return 'ignored';
  }
  if (
    result.ds_merchantdata !== undefined &&
    result.ds_merchantdata !== '' &&
    result.ds_merchantdata !== found.paymentId
  ) {
    console.warn('A Redsys notification whose merchant data isn’t its try’s payment', { order: result.ds_order });
  }
  const where = { orderId: found.orderId, paymentId: found.paymentId, redsysOrder: found.redsysOrder };
  const key = await notificationKey(result, merchantParameters);
  if (type === REFUND) {
    const amount =
      result.ds_amount !== undefined && /^\d{1,12}$/u.test(result.ds_amount) ? Number(result.ds_amount) : 0;
    const input = {
      kind: 'refund',
      ...where,
      response: responseCode(result.ds_response) === 900 ? 'OK' : 'KO',
      amountCents: amount,
    };
    return dispatchToRoom(env, found, input, key);
  }
  const payMethod = result.ds_processedpaymethod?.trim();
  // Only a try that asked to keep the card keeps it.
  const card = found.card?.kind === 'save' ? keptCardOf(result) : undefined;
  return dispatchToRoom(
    env,
    found,
    {
      kind: 'authorization',
      ...where,
      ...paymentOutcome(result),
      ...(payMethod === undefined || payMethod === '' ? {} : { payMethod }),
      ...(card === undefined ? {} : { card }),
    },
    key,
  );
}

/** Problems that won't go away by delivering again: answered 200 and logged. */
const PERMANENT = new Set([
  'notFound',
  'validation',
  'invalidTransition',
  'conflict',
  'forbidden',
  'idempotencyKeyReused',
]);

/** Runs `payments.redsysUpdated` in the try's event's room, as the system. */
export async function dispatchToRoom(
  env: Env,
  found: Pick<RedsysRef, 'eventId'>,
  input: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<Outcome> {
  const eventId: EventId = found.eventId;
  let reply: RoomReply;
  try {
    reply = await roomFor(env, eventId).execute({
      command: REDSYS_COMMAND,
      input,
      caller: { kind: 'system' },
      eventId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
  } catch (error) {
    console.error('EventRoom unreachable from Redsys', error);
    return 'retry';
  }
  return outcomeOfReply(reply, eventId);
}

function outcomeOfReply(reply: RoomReply, eventId: EventId): Outcome {
  if (reply.ok) return 'handled';
  if (PERMANENT.has(reply.problem.code)) {
    console.warn(`Redsys: ${REDSYS_COMMAND} refused`, { eventId, problem: reply.problem });
    return 'ignored';
  }
  console.error(`Redsys: ${REDSYS_COMMAND} failed`, { eventId, problem: reply.problem });
  return 'retry';
}
