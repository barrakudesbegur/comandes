import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

import type { ApnsConfig } from '../../env.ts';
import type { CredentialStore } from './credentials.ts';
import {
  type ApnsEnvironment,
  type DirectMessage,
  type DirectOutcome,
  keyFingerprint,
  type NativeToken,
} from './direct.ts';

/**
 * Apple's push service (APNs), straight from the room's alarm instead of through Expo Push (ADR 0016;
 * docs/research/2026-12-05-expo/push.md › 2.2 and 6). One request per device: `POST /3/device/<token>` on the host of
 * the token's environment, with a provider token (an ES256 JWT of the team and key ids) as the bearer.
 *
 * APNs speaks only HTTP/2. A Worker's fetch reaches it in production, where Cloudflare's proxy upgrades the request
 * (checked from a Durable Object alarm on 5 Dec 2026), but local workerd has no HTTP/2: `wrangler dev` can't reach
 * APNs, so try it on staging. The tests mock fetch.
 *
 * The payload copies Expo's, so the app's tap handling doesn't change: expo-notifications gives JS `content.data` from
 * the push's top-level `body` (ios/ExpoNotifications/Notifications/NotificationRecords.swift ›
 * serializedNotificationData), so `MemberPushData` goes there, next to `aps`.
 *
 * The provider token is reused while it's under 50 minutes old (Apple: refresh no more than once every 20 minutes and
 * no less than once an hour), and kept in the room's storage (./credentials.ts), so a room that wakes reuses it.
 */

export const APNS_HOSTS: Readonly<Record<ApnsEnvironment, string>> = {
  production: 'api.push.apple.com',
  development: 'api.sandbox.push.apple.com',
};

/** A provider token is reused while it's younger than this. */
export const PROVIDER_TOKEN_REUSE_S = 50 * 60;
/** Apple refuses a provider token refreshed sooner than this (`TooManyProviderTokenUpdates`). */
export const PROVIDER_TOKEN_MIN_REFRESH_S = 20 * 60;
const TIMEOUT_MS = 10_000;
/** `apns-collapse-id` is at most 64 bytes. */
const COLLAPSE_ID_MAX_BYTES = 64;

const StoredProviderToken = z.object({
  teamId: z.string(),
  keyId: z.string(),
  keyFingerprint: z.string(),
  iat: z.int(),
  jwt: z.string().min(1),
});
type StoredProviderToken = z.output<typeof StoredProviderToken>;

export interface ProviderToken {
  readonly jwt: string;
  /** Seconds since the epoch. */
  readonly iat: number;
}

const ApnsError = z.object({ reason: z.string(), timestamp: z.number().optional() });

/** The body Apple shows and the app reads, as Expo Push sends it. */
export function apnsPayload(message: DirectMessage): string {
  return JSON.stringify({
    aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
    body: message.data,
  });
}

function otherEnvironment(environment: ApnsEnvironment): ApnsEnvironment {
  return environment === 'production' ? 'development' : 'production';
}

function collapseIdOf(message: DirectMessage): string | undefined {
  const id = message.collapseId;
  return id !== undefined && new TextEncoder().encode(id).length <= COLLAPSE_ID_MAX_BYTES ? id : undefined;
}

export async function mintProviderToken(config: ApnsConfig, iat: number): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.keyId })
    .setIssuer(config.teamId)
    .setIssuedAt(iat)
    .sign(await importPKCS8(config.privateKey, 'ES256'));
}

/**
 * The provider token for one outbox run: the stored one while it's fresh, else a new one. Minting is serialized:
 * concurrent sends share one promise, and a refresh after `ExpiredProviderToken` or `InvalidProviderToken` replaces
 * the refused token once for everyone.
 */
class ProviderTokens {
  readonly #config: ApnsConfig;
  readonly #store: CredentialStore;
  readonly #nowS: number;
  readonly #replaced = new Set<string>();
  #current: Promise<ProviderToken> | undefined;
  #fingerprint: Promise<string> | undefined;

  constructor(config: ApnsConfig, store: CredentialStore, nowMs: number) {
    this.#config = config;
    this.#store = store;
    this.#nowS = Math.floor(nowMs / 1000);
  }

  current(): Promise<ProviderToken> {
    this.#current ??= this.#load();
    return this.#current;
  }

  /**
   * A new token after APNs refused `used`, or `undefined` when a new one wouldn't help: one under 20 minutes old was
   * signed by the same key (the fingerprint says so), and Apple would refuse a refresh that soon anyway.
   */
  async refresh(used: ProviderToken): Promise<ProviderToken | undefined> {
    if (this.#replaced.has(used.jwt)) return this.current().catch(() => undefined);
    if (this.#nowS - used.iat < PROVIDER_TOKEN_MIN_REFRESH_S) return undefined;
    this.#replaced.add(used.jwt);
    this.#current = this.#mint();
    return this.#current.catch(() => undefined);
  }

  #keyFingerprint(): Promise<string> {
    this.#fingerprint ??= keyFingerprint(this.#config.privateKey);
    return this.#fingerprint;
  }

  async #load(): Promise<ProviderToken> {
    const stored = this.#store.read('push.apns', StoredProviderToken);
    if (stored !== undefined && (await this.#reusable(stored))) return { jwt: stored.jwt, iat: stored.iat };
    return this.#mint();
  }

  async #reusable(stored: StoredProviderToken): Promise<boolean> {
    const age = this.#nowS - stored.iat;
    return (
      stored.teamId === this.#config.teamId &&
      stored.keyId === this.#config.keyId &&
      stored.keyFingerprint === (await this.#keyFingerprint()) &&
      // A minute of clock skew between isolates is fine; a token from further in the future isn't ours to trust.
      age >= -60 &&
      age < PROVIDER_TOKEN_REUSE_S
    );
  }

  async #mint(): Promise<ProviderToken> {
    const iat = this.#nowS;
    const jwt = await mintProviderToken(this.#config, iat);
    const stored: StoredProviderToken = {
      teamId: this.#config.teamId,
      keyId: this.#config.keyId,
      keyFingerprint: await this.#keyFingerprint(),
      iat,
      jwt,
    };
    this.#store.write('push.apns', stored);
    return { jwt, iat };
  }
}

type Answer =
  | { readonly kind: 'answered'; readonly status: number; readonly reason?: string; readonly timestamp?: number }
  | { readonly kind: 'unreachable' };

/** APNs for one outbox run. `send` never throws. */
export class ApnsClient {
  readonly #tokens: ProviderTokens;
  readonly #nowS: number;
  #mintFailed = false;

  constructor(config: ApnsConfig, store: CredentialStore, nowMs: number) {
    this.#tokens = new ProviderTokens(config, store, nowMs);
    this.#nowS = Math.floor(nowMs / 1000);
  }

  async send(device: NativeToken, message: DirectMessage): Promise<DirectOutcome> {
    let token: ProviderToken;
    try {
      token = await this.#tokens.current();
    } catch (error) {
      if (!this.#mintFailed) console.error('Could not sign an APNs provider token', error);
      this.#mintFailed = true;
      return { kind: 'failed' };
    }
    const registered = device.apnsEnvironment ?? 'production';
    let environment = registered;
    let triedOtherHost = false;
    let refreshed = false;
    for (;;) {
      const answer = await this.#post(environment, token, device, message);
      if (answer.kind === 'unreachable') return { kind: 'failed' };
      const { status, reason } = answer;
      if (status === 200) {
        return environment === registered ? { kind: 'sent' } : { kind: 'sent', apnsEnvironment: environment };
      }
      if (status === 403 && (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken') && !refreshed) {
        refreshed = true;
        const fresh = await this.#tokens.refresh(token);
        if (fresh !== undefined) {
          token = fresh;
          continue;
        }
      } else if (status === 400 && reason === 'BadDeviceToken') {
        // Apple: check the token matches the environment. A development-signed build's token is the sandbox's.
        if (!triedOtherHost) {
          triedOtherHost = true;
          environment = otherEnvironment(environment);
          continue;
        }
        return { kind: 'gone' };
      } else if (status === 410) {
        return answer.timestamp === undefined ? { kind: 'gone' } : { kind: 'gone', at: answer.timestamp };
      } else if (status === 400 && (reason === 'DeviceTokenNotForTopic' || reason === 'BadTopic')) {
        return { kind: 'gone' };
      }
      // 429 and 5xx included: pushes are about now, so nothing is retried later.
      console.warn('APNs refused a push', { status, reason, deviceId: device.deviceId, environment });
      return { kind: 'failed' };
    }
  }

  async #post(
    environment: ApnsEnvironment,
    token: ProviderToken,
    device: NativeToken,
    message: DirectMessage,
  ): Promise<Answer> {
    const collapseId = collapseIdOf(message);
    try {
      const response = await fetch(`https://${APNS_HOSTS[environment]}/3/device/${encodeURIComponent(device.token)}`, {
        method: 'POST',
        headers: {
          authorization: `bearer ${token.jwt}`,
          'apns-topic': device.appId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(this.#nowS + message.ttlSeconds),
          ...(collapseId === undefined ? {} : { 'apns-collapse-id': collapseId }),
          'content-type': 'application/json',
        },
        body: apnsPayload(message),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 200) {
        await response.body?.cancel();
        return { kind: 'answered', status: 200 };
      }
      const parsed = ApnsError.safeParse(await response.json().catch(() => undefined));
      return {
        kind: 'answered',
        status: response.status,
        ...(parsed.success ? { reason: parsed.data.reason } : {}),
        ...(parsed.success && parsed.data.timestamp !== undefined ? { timestamp: parsed.data.timestamp } : {}),
      };
    } catch (error) {
      console.warn('APNs unreachable', { host: APNS_HOSTS[environment], error: String(error) });
      return { kind: 'unreachable' };
    }
  }
}
