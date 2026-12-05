import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

import type { FcmConfig } from '../../env.ts';
import type { CredentialStore } from './credentials.ts';
import type { DirectMessage, DirectOutcome, NativeToken } from './direct.ts';

/**
 * Firebase Cloud Messaging HTTP v1, straight from the room's alarm instead of through Expo Push (ADR 0016;
 * docs/research/2026-12-05-expo/push.md › 2.3 and 6): `POST /v1/projects/<project>/messages:send`, one message per
 * request, with an OAuth access token the service account gets by signing an RS256 assertion (jose) and trading it at
 * its `token_uri`. The token is cached until 5 minutes before it expires, in memory and in the room's storage
 * (./credentials.ts).
 *
 * FCM is plain HTTPS, so local `wrangler dev` reaches it (APNs it can't: ./apns.ts). The tests mock fetch.
 *
 * The message copies Expo's, so the app's tap handling doesn't change (expo-notifications' Android code):
 * - a `notification` block, so Android shows it in the tray while the app is in the background or killed, on the
 *   `orders` channel, replacing a shown one with the same `tag`;
 * - `data.body` is `MemberPushData` as a JSON string: a tap on a tray notification hands the app the data as extras,
 *   and `NotificationSerializer.toResponseBundleFromExtras` treats a JSON-object `body` as Expo's (`dataString`,
 *   parsed into `content.data`), taking the text from `data.message` and the title from `data.title`;
 * - in the foreground, `RemoteNotificationContent` takes the title and text from the notification block, the data
 *   from `data.body`, the channel from it or `data.channelId`, and the identifier from `data.tag`
 *   (`FirebaseMessagingDelegate.getNotificationIdentifier`), so a same-order notice replaces the earlier one there too.
 * Every `data` value is a string, as FCM requires.
 */

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** The Android channel the app creates, and the manifest's default. */
export const ANDROID_CHANNEL = 'orders';
/** A cached access token is used until this long before it expires. */
export const ACCESS_TOKEN_MARGIN_S = 5 * 60;
const ASSERTION_LIFETIME_S = 3600;
const TIMEOUT_MS = 10_000;

export function fcmSendUrl(projectId: string): string {
  return `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
}

/** The message FCM delivers, as Expo Push sends it. */
export function fcmMessage(token: string, message: DirectMessage): { readonly message: Record<string, unknown> } {
  const tag = message.collapseId;
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: {
        title: message.title,
        message: message.body,
        body: JSON.stringify(message.data),
        channelId: ANDROID_CHANNEL,
        ...(tag === undefined ? {} : { tag }),
      },
      android: {
        priority: 'HIGH',
        ttl: `${String(message.ttlSeconds)}s`,
        ...(tag === undefined ? {} : { collapse_key: tag }),
        notification: { channel_id: ANDROID_CHANNEL, sound: 'default', ...(tag === undefined ? {} : { tag }) },
      },
    },
  };
}

const StoredAccessToken = z.object({
  clientEmail: z.string(),
  accessToken: z.string().min(1),
  /** When to stop using it (ms): `expires_in` less the margin. */
  usableUntil: z.int(),
});
type StoredAccessToken = z.output<typeof StoredAccessToken>;

const TokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.int().min(1) });

const FcmErrorBody = z.object({
  error: z.object({
    status: z.string().optional(),
    message: z.string().optional(),
    details: z
      .array(
        z.looseObject({
          errorCode: z.string().optional(),
          fieldViolations: z.array(z.looseObject({ field: z.string().optional() })).optional(),
        }),
      )
      .optional(),
  }),
});

export async function signAssertion(config: FcmConfig, iat: number): Promise<string> {
  return new SignJWT({ scope: FCM_SCOPE })
    .setProtectedHeader({
      alg: 'RS256',
      typ: 'JWT',
      ...(config.privateKeyId === undefined ? {} : { kid: config.privateKeyId }),
    })
    .setIssuer(config.clientEmail)
    .setAudience(config.tokenUri)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ASSERTION_LIFETIME_S)
    .sign(await importPKCS8(config.privateKey, 'RS256'));
}

/** Google's access token for one outbox run: the stored one while it's usable, else a new one (shared by every send). */
class AccessTokens {
  readonly #config: FcmConfig;
  readonly #store: CredentialStore;
  readonly #nowMs: number;
  readonly #replaced = new Set<string>();
  #current: Promise<string> | undefined;

  constructor(config: FcmConfig, store: CredentialStore, nowMs: number) {
    this.#config = config;
    this.#store = store;
    this.#nowMs = nowMs;
  }

  current(): Promise<string> {
    this.#current ??= this.#load();
    return this.#current;
  }

  /** A new token after FCM answered 401 to `used`: once per run, shared by the sends that got the same 401. */
  refresh(used: string): Promise<string | undefined> {
    if (this.#replaced.size > 0) {
      return this.#replaced.has(used) ? this.current().catch(() => undefined) : Promise.resolve(undefined);
    }
    this.#replaced.add(used);
    this.#current = this.#fetch();
    return this.#current.catch(() => undefined);
  }

  #load(): Promise<string> {
    const stored = this.#store.read('push.fcm', StoredAccessToken);
    if (stored?.clientEmail === this.#config.clientEmail && this.#nowMs < stored.usableUntil) {
      return Promise.resolve(stored.accessToken);
    }
    return this.#fetch();
  }

  async #fetch(): Promise<string> {
    const assertion = await signAssertion(this.#config, Math.floor(this.#nowMs / 1000));
    const response = await fetch(this.#config.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      // The service account's own endpoint answers; a redirect would send the assertion elsewhere.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = TokenResponse.safeParse(await response.json().catch(() => undefined));
    if (!response.ok || !parsed.success) {
      throw new Error(`Google refused the FCM service account (${String(response.status)})`);
    }
    const stored: StoredAccessToken = {
      clientEmail: this.#config.clientEmail,
      accessToken: parsed.data.access_token,
      usableUntil: this.#nowMs + Math.max(0, parsed.data.expires_in - ACCESS_TOKEN_MARGIN_S) * 1000,
    };
    this.#store.write('push.fcm', stored);
    return stored.accessToken;
  }
}

/** FCM for one outbox run. `send` never throws. */
export class FcmClient {
  readonly #config: FcmConfig;
  readonly #tokens: AccessTokens;
  #tokenFailed = false;

  constructor(config: FcmConfig, store: CredentialStore, nowMs: number) {
    this.#config = config;
    this.#tokens = new AccessTokens(config, store, nowMs);
  }

  async send(device: NativeToken, message: DirectMessage): Promise<DirectOutcome> {
    let token: string;
    try {
      token = await this.#tokens.current();
    } catch (error) {
      if (!this.#tokenFailed) console.error('Could not get an FCM access token', error);
      this.#tokenFailed = true;
      return { kind: 'failed' };
    }
    let refreshed = false;
    for (;;) {
      let response: Response;
      try {
        response = await fetch(fcmSendUrl(this.#config.projectId), {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(fcmMessage(device.token, message)),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        console.warn('FCM unreachable', { error: String(error) });
        return { kind: 'failed' };
      }
      if (response.ok) {
        await response.body?.cancel();
        return { kind: 'sent' };
      }
      const status = response.status;
      const parsed = FcmErrorBody.safeParse(await response.json().catch(() => undefined));
      const details = parsed.success ? (parsed.data.error.details ?? []) : [];
      const errorCode = details.find((detail) => detail.errorCode !== undefined)?.errorCode;
      if (status === 401 && !refreshed) {
        refreshed = true;
        const fresh = await this.#tokens.refresh(token);
        if (fresh !== undefined) {
          token = fresh;
          continue;
        }
      } else if (status === 404 && errorCode === 'UNREGISTERED') {
        return { kind: 'gone' };
      } else if (status === 403 && errorCode === 'SENDER_ID_MISMATCH') {
        return { kind: 'gone' };
      } else if (
        status === 400 &&
        details.some(
          (detail) => detail.fieldViolations?.some((violation) => violation.field === 'message.token') === true,
        )
      ) {
        // INVALID_ARGUMENT is a bad token or a bad payload: only the token's is the token's fault.
        return { kind: 'gone' };
      }
      // 429 and 5xx included: pushes are about now, so nothing is retried later.
      console.warn('FCM refused a push', {
        status,
        errorCode,
        message: parsed.success ? parsed.data.error.message : undefined,
        deviceId: device.deviceId,
      });
      return { kind: 'failed' };
    }
  }
}
