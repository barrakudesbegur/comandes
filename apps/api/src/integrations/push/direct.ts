import type { MemberPushData } from '@comandes/contract';

/**
 * What the member push senders (./apns.ts, ./fcm.ts) share (ADR 0016): one push to one device's own token, and what
 * came of it. Both answer at once, in the send's response: nothing is checked later.
 */

export type ApnsEnvironment = 'production' | 'development';

/** A device's own push token (`device_push_tokens`, from `PUT /me/push-token`). */
export interface NativeToken {
  readonly deviceId: string;
  readonly provider: 'apns' | 'fcm';
  readonly token: string;
  /** The bundle id or package: the APNs topic. */
  readonly appId: string;
  /** APNs only. Absent: production, the host every store or TestFlight build's token belongs to. */
  readonly apnsEnvironment?: ApnsEnvironment;
  /** When the app last registered it. */
  readonly updatedAt: string;
}

/** A visible push: the planner's text and data, and a collapse id so a later notice replaces the earlier one. */
export interface DirectMessage {
  readonly title: string;
  readonly body: string;
  readonly data: MemberPushData;
  /** Seconds the provider keeps trying to deliver it. */
  readonly ttlSeconds: number;
  readonly collapseId?: string;
}

export type DirectOutcome =
  /** `apnsEnvironment`: the token turned out to belong to the other APNs host, which took it. */
  | { readonly kind: 'sent'; readonly apnsEnvironment?: ApnsEnvironment }
  /** The token is dead: delete it. `at`: when the provider says it died (APNs's 410), in ms. */
  | { readonly kind: 'gone'; readonly at?: number }
  /** Not delivered, for a reason that isn't the token's (logged). Pushes are about now: no retry later. */
  | { readonly kind: 'failed' };

/** At most this many requests at once: a Worker has 6 connections waiting for headers per invocation. */
export const DIRECT_CONCURRENCY = 6;

/** Runs `work` over `items`, at most `limit` at a time. */
export async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const encoder = new TextEncoder();

/** A short fingerprint of a key, stored next to what it signed: a changed key never reuses the old one's tokens. */
export async function keyFingerprint(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(key)));
  return [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
