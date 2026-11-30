import { buildPushHTTPRequest } from '@pushforge/builder';

import type { WebPushConfig } from '../../env.ts';
import type { WebPushPayload } from './planner.ts';

/**
 * Web Push for the customer app, with comandes' VAPID keys (`@pushforge/builder`: RFC 8291 encryption and the
 * VAPID JWT with WebCrypto). The payload is what the customer app's service worker shows: `{ title, body, url, tag }`,
 * with the order id as `tag` (and as the push `Topic`), so a newer notice about the same order replaces the older.
 */

export interface StoredSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

export type WebPushResult = 'sent' | 'gone' | 'failed';

/** A notice is worth showing for an hour; after that the customer has the stream. */
const TTL_SECONDS = 3600;
const TIMEOUT_MS = 10_000;

/** A push `Topic` is at most 32 URL-safe base64 characters; order ids (30) fit. */
function topicOf(tag: string | undefined): string | undefined {
  return tag !== undefined && /^[A-Za-z0-9_-]{1,32}$/u.test(tag) ? tag : undefined;
}

export async function sendWebPush(
  config: WebPushConfig,
  subscription: StoredSubscription,
  payload: WebPushPayload,
): Promise<WebPushResult> {
  const topic = topicOf(payload.tag);
  try {
    const request = await buildPushHTTPRequest({
      privateJWK: config.privateKey,
      subscription: { endpoint: subscription.endpoint, keys: { ...subscription.keys } },
      message: {
        payload: { ...payload },
        adminContact: config.subject,
        options: { ttl: TTL_SECONDS, urgency: 'high', ...(topic === undefined ? {} : { topic }) },
      },
    });
    const response = await fetch(request.endpoint, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) return 'gone';
    if (response.ok) return 'sent';
    console.warn('Web Push refused', { status: response.status, host: new URL(subscription.endpoint).host });
    return 'failed';
  } catch (error) {
    console.error('Web Push failed', error);
    return 'failed';
  }
}
