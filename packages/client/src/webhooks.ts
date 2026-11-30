import { WebhookPayload as WebhookPayloadSchema } from '@comandes/contract';
import { WEBHOOK_HEADERS, WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS } from '@comandes/domain';

import {
  checkValue,
  type ContractIssue,
  isUnknownMember,
  type Lenient,
  unknownMember,
  type ValidationIssue,
  type ValidationMode,
  validationSettings,
} from './validation.ts';

/**
 * Receiving comandes' webhooks (Standard Webhooks, standardwebhooks.com), for servers such as quina's cloud. WebCrypto
 * only, so it runs in Workers, Node, Deno and Bun.
 *
 * ```ts
 * const { id, payload } = await verifyWebhook(request, { secret: env.COMANDES_WEBHOOK_SECRET });
 * if (await seen(id)) return new Response(null, { status: 204 }); // deliveries are at least once
 * ```
 *
 * - The signature is HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the base64 part of the
 *   `whsec_` secret. The header may carry several (`v1,… v1,…`) while comandes rotates the secret; one match is
 *   enough. Pass both secrets while you rotate yours.
 * - The timestamp must be within 5 minutes of now, against replays.
 * - Verify the raw body, exactly as received: parsing and re-serializing the JSON breaks the signature.
 * - Once the signature checks out, the body is comandes' own, so it never throws for what's in it: a `type` this
 *   version doesn't know comes back as `{ type: 'unknown', raw }` (answer 2xx, or comandes retries it for a day), and
 *   a known one that doesn't quite match is repaired and reported to `onValidationIssue` (validation.ts). With
 *   `validation: 'strict'` it throws `invalidPayload` instead, as before.
 */

/** A webhook body: `{ type: 'unknown', raw }` for a type this version doesn't know. */
export type WebhookPayload = Lenient<typeof WebhookPayloadSchema>;

export type WebhookFailure =
  'missingHeaders' | 'invalidTimestamp' | 'timestampTooOld' | 'timestampTooNew' | 'invalidSignature' | 'invalidPayload';

export class WebhookVerificationError extends Error {
  override readonly name = 'WebhookVerificationError';
  readonly reason: WebhookFailure;
  constructor(reason: WebhookFailure, message: string, options: { readonly cause?: unknown } = {}) {
    super(message, options.cause === undefined ? {} : { cause: options.cause });
    this.reason = reason;
  }
}

export interface WebhookVerifyOptions {
  /** The endpoint's `whsec_…` secret, or several while rotating (the old and the new). */
  readonly secret: string | readonly string[];
  /** Default 300 s. */
  readonly toleranceSeconds?: number;
  /** Milliseconds since the epoch. For tests. */
  readonly now?: () => number;
  /** `lenient` (the default) or `strict`, as for the client. Only `verifyWebhook` reads the body. */
  readonly validation?: ValidationMode;
  /** A verified body doesn't match this version's contract: the receiver is behind comandes. */
  readonly onValidationIssue?: (issue: ValidationIssue) => void;
  /** Also `console.warn` it. Default: where `__DEV__` is set. */
  readonly devWarnings?: boolean;
}

export interface SignedWebhook {
  /** `webhook-id`. */
  readonly id: string;
  /** `webhook-timestamp`: Unix seconds, as sent. */
  readonly timestamp: string;
  /** `webhook-signature`. */
  readonly signature: string;
  /** The raw body, as received. */
  readonly body: string | Uint8Array;
}

const encoder = new TextEncoder();

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The HMAC key of a `whsec_` secret (or of the bare base64, as the Standard Webhooks libraries accept). */
async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const bytes = decodeBase64(secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret);
  if (bytes === undefined || bytes.length === 0) throw new TypeError('The webhook secret isn’t a whsec_ secret');
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function signedContent(id: string, timestamp: string, body: string | Uint8Array): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(`${id}.${timestamp}.`);
  const payload = typeof body === 'string' ? encoder.encode(body) : body;
  const content = new Uint8Array(prefix.length + payload.length);
  content.set(prefix, 0);
  content.set(payload, prefix.length);
  return content;
}

/** Signs like comandes does: `v1,<base64>`. For tests, and for replaying a delivery by hand. */
export async function signWebhook(
  message: { readonly id: string; readonly timestamp: number | string; readonly body: string | Uint8Array },
  secret: string,
): Promise<string> {
  const key = await hmacKey(secret, 'sign');
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    signedContent(message.id, String(message.timestamp), message.body),
  );
  return `v1,${encodeBase64(new Uint8Array(signature))}`;
}

/**
 * Checks a delivery's signature and timestamp. Throws `WebhookVerificationError`. The comparison is WebCrypto's
 * `verify`, which takes constant time.
 */
export async function verifyWebhookSignature(message: SignedWebhook, options: WebhookVerifyOptions): Promise<void> {
  if (message.id === '' || message.timestamp === '' || message.signature === '') {
    throw new WebhookVerificationError(
      'missingHeaders',
      'The webhook-id, webhook-timestamp and webhook-signature headers are needed',
    );
  }
  if (!/^\d{1,12}$/u.test(message.timestamp)) {
    throw new WebhookVerificationError('invalidTimestamp', 'webhook-timestamp isn’t Unix seconds');
  }
  const tolerance = options.toleranceSeconds ?? WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor((options.now?.() ?? Date.now()) / 1000);
  const timestamp = Number(message.timestamp);
  if (timestamp < nowSeconds - tolerance) {
    throw new WebhookVerificationError('timestampTooOld', 'The webhook is too old');
  }
  if (timestamp > nowSeconds + tolerance) {
    throw new WebhookVerificationError('timestampTooNew', 'The webhook’s timestamp is in the future');
  }

  const signatures = message.signature
    .split(' ')
    .filter((part) => part.startsWith('v1,'))
    .map((part) => decodeBase64(part.slice('v1,'.length)))
    .filter((bytes): bytes is Uint8Array<ArrayBuffer> => bytes?.length === 32);
  const content = signedContent(message.id, message.timestamp, message.body);
  const secrets = typeof options.secret === 'string' ? [options.secret] : options.secret;
  for (const secret of secrets) {
    const key = await hmacKey(secret, 'verify');
    for (const signature of signatures) {
      if (await crypto.subtle.verify('HMAC', key, signature, content)) return;
    }
  }
  throw new WebhookVerificationError('invalidSignature', 'No signature matches');
}

export interface VerifiedWebhook {
  /** `webhook-id`: the same on every retry of a delivery. Drop the ones you've already handled. */
  readonly id: string;
  /** When this attempt was sent. */
  readonly sentAt: Date;
  readonly payload: WebhookPayload;
}

type HeaderSource = Headers | Readonly<Record<string, string | readonly string[] | undefined>>;

function header(headers: HeaderSource, name: string): string {
  if (headers instanceof Headers) return headers.get(name) ?? '';
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  if (entry === undefined) return '';
  return typeof entry === 'string' ? entry : entry.join(' ');
}

/**
 * Verifies a delivery and returns its payload, typed and checked against the contract. Takes a fetch `Request`
 * (Workers, Hono, Remix…), or the headers and the raw body (Express with `express.raw()`, Fastify…).
 */
export async function verifyWebhook(
  request: Request | { readonly headers: HeaderSource; readonly body: string | Uint8Array },
  options: WebhookVerifyOptions,
): Promise<VerifiedWebhook> {
  const body = request instanceof Request ? new Uint8Array(await request.arrayBuffer()) : request.body;
  const message: SignedWebhook = {
    id: header(request.headers, WEBHOOK_HEADERS.id),
    timestamp: header(request.headers, WEBHOOK_HEADERS.timestamp),
    signature: header(request.headers, WEBHOOK_HEADERS.signature),
    body,
  };
  await verifyWebhookSignature(message, options);

  const verified = { id: message.id, sentAt: new Date(Number(message.timestamp) * 1000) };
  const validation = validationSettings({
    ...(options.validation === undefined ? {} : { mode: options.validation }),
    ...(options.onValidationIssue === undefined ? {} : { onIssue: options.onValidationIssue }),
    ...(options.devWarnings === undefined ? {} : { warn: options.devWarnings }),
  });
  const text = typeof body === 'string' ? body : new TextDecoder().decode(body);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    const issues: readonly ContractIssue[] = [{ message: 'The body isn’t JSON', path: [] }];
    validation.report({ source: 'webhook', issues, received: text });
    if (validation.mode === 'strict') {
      throw new WebhookVerificationError('invalidPayload', 'The body isn’t JSON', { cause: error });
    }
    return { ...verified, payload: unknownMember('type', text) };
  }
  const { value, issues } = checkValue(WebhookPayloadSchema, json);
  if (issues.length > 0) {
    validation.report({ source: 'webhook', issues, received: json });
    if (validation.mode === 'strict') {
      throw new WebhookVerificationError('invalidPayload', 'The body isn’t a comandes webhook', { cause: issues });
    }
  }
  // Checked just above against the webhook union, leniently: a known member (repaired), or the unknown member.
  const payload = isUnknownMember(value) ? unknownMember('type', json) : (value as WebhookPayload);
  return { ...verified, payload };
}
