import { hmacSha256Bytes, timingSafeEqual, toHex, utf8 } from '../crypto.ts';

/**
 * Stripe's webhook signatures (`Stripe-Signature: t=<unix seconds>,v1=<hex>[,v1=…]`): HMAC-SHA256 of
 * `{t}.{raw body}`, keyed with the endpoint's whole `whsec_…` secret as UTF-8. While a secret is being rolled,
 * Stripe sends one `v1` per secret, so one matching is enough. The same algorithm as stripe-node's
 * `constructEventAsync` with its SubtleCrypto provider, which the tests use to sign.
 */

/** Stripe's default: a signature older than 5 minutes is refused, against replays. */
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export type SignatureCheck =
  | { readonly ok: true; readonly timestamp: number }
  | { readonly ok: false; readonly reason: 'malformed' | 'tooOld' | 'mismatch' };

export function parseStripeSignature(
  header: string,
): { readonly timestamp: number; readonly v1: readonly string[] } | undefined {
  let timestamp: number | undefined;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 't' && /^\d{1,12}$/u.test(value)) timestamp = Number(value);
    if (key === 'v1' && /^[0-9a-f]{64}$/u.test(value)) v1.push(value);
  }
  return timestamp === undefined || v1.length === 0 ? undefined : { timestamp, v1 };
}

export async function stripeSignature(secret: string, timestamp: number, body: string): Promise<string> {
  return toHex(await hmacSha256Bytes(utf8(secret), `${String(timestamp)}.${body}`));
}

/** Checks a `Stripe-Signature` header against the raw body. `nowSeconds` is the Worker's clock. */
export async function verifyStripeSignature(
  secret: string,
  header: string | null,
  body: string,
  nowSeconds: number,
  toleranceSeconds = STRIPE_SIGNATURE_TOLERANCE_SECONDS,
): Promise<SignatureCheck> {
  const parsed = header === null ? undefined : parseStripeSignature(header);
  if (parsed === undefined) return { ok: false, reason: 'malformed' };
  const expected = await stripeSignature(secret, parsed.timestamp, body);
  const matches = parsed.v1.some((candidate) => timingSafeEqual(candidate, expected));
  if (!matches) return { ok: false, reason: 'mismatch' };
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) return { ok: false, reason: 'tooOld' };
  return { ok: true, timestamp: parsed.timestamp };
}
