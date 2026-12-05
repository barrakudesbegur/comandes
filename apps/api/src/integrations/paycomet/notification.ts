import { z } from 'zod';

import type { EventId } from '@comandes/domain';

import { type Config, config, type PaycometConfig } from '../../env.ts';
import { roomFor } from '../../room/stub.ts';
import type { RoomReply } from '../../room/types.ts';
import { findRef, REF_PATTERN } from './refs.ts';
import { verifyNotificationHash } from './signature.ts';

/**
 * `POST /v1/paycomet/notifications`: PAYCOMET's word on an operation (https://docs.paycomet.com/en/inicio/seguimiento),
 * the source of truth for whether a customer paid (ADR 0015). A form POST, signed with `NotificationHash`
 * (./signature.ts): a bad hash gets 400 and changes nothing. The reference (`Order`) says which event's room
 * (`paycomet_refs`), whose `payments.paycometUpdated` it runs as the system, with the Idempotency-Key
 * `paycomet:{Order}:{TransactionType}:{BankDateTime}`, so a repeated notification is answered from the first:
 * - 1, authorization: `OK` or `KO`;
 * - 2, refund: one of ours, or one made in PAYCOMET's panel;
 * - 106, chargeback: recorded and logged for managers; no money moves here;
 * - 107, tokenization (not ours) and anything else: acknowledged and ignored.
 *
 * It answers 200 once the room has it (or it isn't ours), and 500 when the room couldn't be reached. PAYCOMET doesn't
 * document retries, so pending payments are also polled (`features/payments/paycomet.ts`).
 */

/** Where PAYCOMET's notifications come from. Others are logged, not refused: the hash is the proof. */
export const PAYCOMET_IPS: readonly string[] = ['99.81.26.182', '99.80.172.90', '99.81.94.3'];

export const PAYCOMET_COMMAND = 'payments.paycometUpdated';

const MAX_BODY_BYTES = 64 * 1024;

const Field = z.string().max(500);

export const PaycometNotification = z.object({
  TransactionType: z.string().regex(/^\d{1,4}$/u),
  Order: z.string().min(1).max(64),
  Amount: Field.default(''),
  Currency: Field.default(''),
  BankDateTime: Field.default(''),
  Response: Field.default(''),
  /** Tokenizations (107) sign this instead of the amount and time. */
  DateTime: Field.optional(),
  AuthCode: Field.optional(),
  ErrorID: Field.optional(),
  ErrorDescription: Field.optional(),
  NotificationHash: z.string().regex(/^[0-9A-Fa-f]{128}$/u),
});
export type PaycometNotification = z.output<typeof PaycometNotification>;

export type Outcome = 'handled' | 'ignored' | 'retry';

function text(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** The form's fields, url-encoded or multipart. */
async function formFields(request: Request): Promise<Record<string, string> | undefined> {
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

export async function paycometNotificationRoute(env: Env, request: Request): Promise<Response> {
  const cfg = config(env);
  const paycomet = cfg.paycomet;
  if (paycomet === undefined) return text(503, 'featureDisabled: paycomet');
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_BODY_BYTES) return text(413, 'tooLarge');
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  if (!PAYCOMET_IPS.includes(ip)) console.warn('A PAYCOMET notification from an IP not on its list', { ip });

  const fields = await formFields(request);
  if (fields === undefined) return text(400, 'badForm');
  const parsed = PaycometNotification.safeParse(fields);
  if (!parsed.success) {
    console.warn('A PAYCOMET notification that isn’t one', { fields: Object.keys(fields) });
    return text(400, 'notANotification');
  }
  const notification = parsed.data;
  if (!(await verifyNotification(paycomet, notification))) {
    console.warn('A PAYCOMET notification with a bad hash', {
      order: notification.Order,
      transactionType: notification.TransactionType,
      ip,
    });
    return text(400, 'badHash');
  }

  let outcome: Outcome;
  try {
    outcome = await handlePaycometNotification(env, cfg, notification);
  } catch (error) {
    console.error('PAYCOMET notification failed', { order: notification.Order, error });
    outcome = 'retry';
  }
  return outcome === 'retry' ? text(500, 'retry') : text(200, outcome === 'ignored' ? 'OK (ignored)' : 'OK');
}

export function verifyNotification(
  paycomet: Pick<PaycometConfig, 'accountCode' | 'terminal' | 'password'>,
  notification: PaycometNotification,
): Promise<boolean> {
  const fields =
    notification.TransactionType === '107'
      ? { transactionType: '107' as const, order: notification.Order, dateTime: notification.DateTime ?? '' }
      : {
          transactionType: notification.TransactionType,
          order: notification.Order,
          amount: notification.Amount,
          currency: notification.Currency,
          bankDateTime: notification.BankDateTime,
          response: notification.Response,
        };
  return verifyNotificationHash(paycomet, fields, notification.NotificationHash);
}

const AUTHORIZATION = '1';
const REFUND = '2';
const CHARGEBACK = '106';

/** A verified notification, handed to the event's room. */
export async function handlePaycometNotification(
  env: Env,
  cfg: Config,
  notification: PaycometNotification,
): Promise<Outcome> {
  const type = notification.TransactionType;
  if (type !== AUTHORIZATION && type !== REFUND && type !== CHARGEBACK) return 'ignored';
  const ref = notification.Order;
  const found = REF_PATTERN.test(ref) ? await findRef(env.DB, cfg.sessionPepper, ref) : undefined;
  if (found === undefined) {
    console.warn('A PAYCOMET notification for a reference that isn’t ours', { order: ref, transactionType: type });
    return 'ignored';
  }
  if (!/^\d{1,9}$/u.test(notification.Amount)) {
    console.error('A PAYCOMET notification without an amount in cents', { order: ref, transactionType: type });
    return 'ignored';
  }
  const where = { orderId: found.orderId, paymentId: found.paymentId, paycometOrder: ref };
  const amountCents = Number(notification.Amount);
  const response = notification.Response === 'OK' ? 'OK' : 'KO';
  let input: Record<string, unknown>;
  switch (type) {
    case AUTHORIZATION: {
      const reason = notification.ErrorDescription ?? notification.ErrorID;
      input = {
        kind: 'authorization',
        ...where,
        response,
        amountCents,
        currency: notification.Currency,
        ...(notification.AuthCode === undefined || notification.AuthCode === ''
          ? {}
          : { authCode: notification.AuthCode }),
        ...(response === 'KO' && reason !== undefined && reason !== '' ? { failureReason: `PAYCOMET: ${reason}` } : {}),
      };
      break;
    }
    case REFUND:
      input = { kind: 'refund', ...where, response, amountCents };
      break;
    case CHARGEBACK:
      input = {
        kind: 'chargeback',
        ...where,
        amountCents,
        ...(notification.BankDateTime === '' ? {} : { at: notification.BankDateTime }),
      };
      break;
  }
  return dispatchToRoom(env, found.eventId, input, `paycomet:${ref}:${type}:${notification.BankDateTime}`);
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

/** Runs `payments.paycometUpdated` in the event's room, as the system. */
export async function dispatchToRoom(
  env: Env,
  eventId: EventId,
  input: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<Outcome> {
  let reply: RoomReply;
  try {
    reply = await roomFor(env, eventId).execute({
      command: PAYCOMET_COMMAND,
      input,
      caller: { kind: 'system' },
      eventId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
  } catch (error) {
    console.error('EventRoom unreachable from PAYCOMET', error);
    return 'retry';
  }
  return outcomeOfReply(reply, eventId);
}

function outcomeOfReply(reply: RoomReply, eventId: EventId): Outcome {
  if (reply.ok) return 'handled';
  if (PERMANENT.has(reply.problem.code)) {
    console.warn(`PAYCOMET: ${PAYCOMET_COMMAND} refused`, { eventId, problem: reply.problem });
    return 'ignored';
  }
  console.error(`PAYCOMET: ${PAYCOMET_COMMAND} failed`, { eventId, problem: reply.problem });
  return 'retry';
}
