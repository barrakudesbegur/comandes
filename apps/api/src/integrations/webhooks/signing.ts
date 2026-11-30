import {
  encodeUlid,
  type EventId,
  isId,
  parseWebhookSignatures,
  WEBHOOK_HEADERS,
  WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
  type WebhookEndpointId,
  type WebhookMessageId,
  webhookSignedContent,
} from '@comandes/domain';

import { fromBase64, hmacSha256Bytes, sha256Bytes, timingSafeEqual, toBase64 } from '../crypto.ts';

/**
 * Standard Webhooks (standardwebhooks.com): `webhook-signature` is `v1,<base64 HMAC-SHA256>` of
 * `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the base64-decoded part of the endpoint's `whsec_` secret.
 * While a secret rotates (24 h), each delivery carries one signature per secret, space-separated, so a receiver
 * with either one verifies it.
 */

const SECRET_PREFIX = 'whsec_';

/** The key bytes of a `whsec_` secret, or `undefined` if it isn't one. */
export function webhookSecretKey(secret: string): Uint8Array<ArrayBuffer> | undefined {
  if (!secret.startsWith(SECRET_PREFIX)) return undefined;
  const key = fromBase64(secret.slice(SECRET_PREFIX.length));
  return key === undefined || key.length < 16 ? undefined : key;
}

async function signOne(secret: string, content: string): Promise<string> {
  const key = webhookSecretKey(secret);
  if (key === undefined) throw new Error('A webhook signing secret is malformed');
  return toBase64(await hmacSha256Bytes(key, content));
}

/** The `webhook-signature` header: one `v1,<base64>` per secret. */
export async function signWebhook(
  secrets: readonly string[],
  messageId: string,
  timestampSeconds: number,
  body: string,
): Promise<string> {
  if (secrets.length === 0) throw new Error('No secret to sign a webhook with');
  const content = webhookSignedContent(messageId, timestampSeconds, body);
  const signatures = await Promise.all(secrets.map((secret) => signOne(secret, content)));
  return signatures.map((signature) => `v1,${signature}`).join(' ');
}

/** The three headers of a delivery. */
export async function webhookHeaders(
  secrets: readonly string[],
  messageId: string,
  timestampSeconds: number,
  body: string,
): Promise<Record<string, string>> {
  return {
    [WEBHOOK_HEADERS.id]: messageId,
    [WEBHOOK_HEADERS.timestamp]: String(timestampSeconds),
    [WEBHOOK_HEADERS.signature]: await signWebhook(secrets, messageId, timestampSeconds, body),
  };
}

/**
 * What a receiver does (quina's cloud, and the tests): checks the timestamp is within 5 minutes, then that one of
 * the signatures matches.
 */
export async function verifyWebhook(
  secret: string,
  headers: { readonly id: string; readonly timestamp: string; readonly signature: string },
  body: string,
  nowSeconds: number,
): Promise<boolean> {
  if (!/^\d{1,12}$/u.test(headers.timestamp)) return false;
  const timestamp = Number(headers.timestamp);
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) return false;
  const expected = await signOne(secret, webhookSignedContent(headers.id, timestamp, body));
  return parseWebhookSignatures(headers.signature).some((candidate) => timingSafeEqual(candidate, expected));
}

/**
 * A delivery's `webhook-id`, the same on every attempt: made from the event, the log entry's `seq` and the endpoint
 * (so it's unique per endpoint), with the entry's time as the ULID's time. A receiver drops duplicates by it.
 */
export async function messageIdFor(
  eventId: EventId,
  seq: number,
  endpointId: WebhookEndpointId,
  atMs: number,
): Promise<WebhookMessageId> {
  const digest = await sha256Bytes(`${eventId}:${String(seq)}:${endpointId}`);
  const id = `msg_${encodeUlid(atMs, digest.slice(0, 10))}`;
  if (!isId('webhookMessage', id)) throw new Error('Made a malformed webhook message id');
  return id;
}
