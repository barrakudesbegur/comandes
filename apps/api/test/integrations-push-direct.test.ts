import { env } from 'cloudflare:workers';
import { decodeProtectedHeader, exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { MemberPushData } from '@comandes/contract';
import { parseId } from '@comandes/domain';

import { type ApnsConfig, config, type FcmConfig, type PushConfig } from '../src/env.ts';
import { ApnsClient, PROVIDER_TOKEN_MIN_REFRESH_S } from '../src/integrations/push/apns.ts';
import { memoryCredentials, roomCredentials } from '../src/integrations/push/credentials.ts';
import type { DirectMessage, NativeToken } from '../src/integrations/push/direct.ts';
import { EXPO_PUSH_URL } from '../src/integrations/push/expo.ts';
import { FCM_SCOPE, FcmClient, fcmSendUrl } from '../src/integrations/push/fcm.ts';
import { runPush } from '../src/integrations/push/outbox.ts';
import { stockAudit } from '../src/integrations/push/stock.ts';
import type { AlarmHost } from '../src/room/alarms.ts';
import { eventIdOf, person } from './event-fixtures.ts';
import { call, createEvent, devLogin, expectStatus, type Member, unique } from './helpers.ts';
import { appendEntries, type Captured, inRoom, stubFetch } from './integrations-host.ts';

/**
 * Member pushes straight to Apple (APNs) and Google (FCM) (ADR 0016): the provider tokens and their reuse, the
 * payloads the app already understands (expo-notifications' rules, docs/research/2026-12-05-expo/push.md › 2.4), what
 * each answer means for the stored token, which way each device's push goes, `PUT /me/push-token`, and the env.
 * Local workerd can't reach APNs (no HTTP/2), and the tests never call out: fetch is stubbed.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const NOW = Date.parse('2026-12-27T21:00:00.000Z');
const NOW_S = NOW / 1000;
const MINUTE = 60_000;
const EVENT = eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa');
const ORDER = 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa';
const ORDER_ID =
  parseId('order', ORDER) ??
  (() => {
    throw new Error('id');
  })();
const DATA: MemberPushData = { kind: 'order.ready', eventId: EVENT, orderId: ORDER_ID };
const MESSAGE: DirectMessage = {
  title: 'Comanda 12 llesta',
  body: 'Porta-la a 🌵',
  data: DATA,
  ttlSeconds: 600,
  collapseId: `order:${ORDER}`,
};
const APNS_TOKEN = 'ab'.repeat(32);
const FCM_TOKEN = `fcm-registration-token:APA91b${'x'.repeat(40)}`;
const TOKEN_URI = 'https://oauth2.test/token';
const PROD = 'https://api.push.apple.com/3/device/';
const SANDBOX = 'https://api.sandbox.push.apple.com/3/device/';

function iphone(overrides: Partial<NativeToken> = {}): NativeToken {
  return {
    deviceId: 'dev_01jfaaaaaaaaaaaaaaaaaaaaaa',
    provider: 'apns',
    token: APNS_TOKEN,
    appId: 'org.barrakudesbegur.comandes',
    apnsEnvironment: 'production',
    updatedAt: '2026-12-27T20:00:00.000Z',
    ...overrides,
  };
}

function android(overrides: Partial<NativeToken> = {}): NativeToken {
  return {
    deviceId: 'dev_01jfbbbbbbbbbbbbbbbbbbbbbb',
    provider: 'fcm',
    token: FCM_TOKEN,
    appId: 'org.barrakudesbegur.comandes',
    updatedAt: '2026-12-27T20:00:00.000Z',
    ...overrides,
  };
}

async function apnsKey() {
  const pair = await generateKeyPair('ES256', { extractable: true });
  const pem = await exportPKCS8(pair.privateKey);
  const apns: ApnsConfig = { teamId: 'TEAM123456', keyId: 'KEY1234567', privateKey: pem };
  return { apns, publicKey: pair.publicKey };
}

let rsa: ReturnType<typeof newRsaKey> | undefined;
async function newRsaKey() {
  const pair = await generateKeyPair('RS256', { extractable: true });
  return { pem: await exportPKCS8(pair.privateKey), publicKey: pair.publicKey };
}
/** One RSA key for the file: generating one is slow. */
function rsaKey() {
  rsa ??= newRsaKey();
  return rsa;
}

async function fcmKey() {
  const { pem, publicKey } = await rsaKey();
  const fcm: FcmConfig = {
    projectId: 'comandes-test',
    clientEmail: 'push@comandes-test.iam.gserviceaccount.com',
    privateKey: pem,
    privateKeyId: 'key-1',
    tokenUri: TOKEN_URI,
  };
  return { fcm, publicKey };
}

function bearer(request: Captured | undefined): string {
  return (request?.headers.get('authorization') ?? '').replace(/^bearer /iu, '');
}

function apnsReply(status: number, reason?: string, timestamp?: number): Response {
  return status === 200
    ? new Response(null, { status })
    : Response.json({ reason, ...(timestamp === undefined ? {} : { timestamp }) }, { status });
}

function fcmReply(status: number, errorCode?: string, field?: string): Response {
  if (status === 200) return Response.json({ name: 'projects/comandes-test/messages/1' });
  return Response.json(
    {
      error: {
        code: status,
        message: 'refused',
        status: 'X',
        details: [
          ...(errorCode === undefined
            ? []
            : [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }]),
          ...(field === undefined
            ? []
            : [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field }] }]),
        ],
      },
    },
    { status },
  );
}

const quiet = () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
};

describe('APNs', () => {
  it('signs an ES256 provider token Apple can read, and sends Expo’s payload to the token’s host', async () => {
    const { apns, publicKey } = await apnsKey();
    const captured = stubFetch('https://', () => apnsReply(200));
    const client = new ApnsClient(apns, memoryCredentials(), NOW);
    expect(await client.send(iphone(), MESSAGE)).toEqual({ kind: 'sent' });
    const request = captured[0];
    expect(request?.url).toBe(PROD + APNS_TOKEN);
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('authorization')).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/u);
    expect(request?.headers.get('apns-topic')).toBe('org.barrakudesbegur.comandes');
    expect(request?.headers.get('apns-push-type')).toBe('alert');
    expect(request?.headers.get('apns-priority')).toBe('10');
    expect(request?.headers.get('apns-expiration')).toBe(String(NOW_S + 600));
    expect(request?.headers.get('apns-collapse-id')).toBe(`order:${ORDER}`);

    const jwt = bearer(request);
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    const verified = await jwtVerify(jwt, publicKey, { issuer: 'TEAM123456', currentDate: new Date(NOW) });
    expect(verified.payload).toEqual({ iss: 'TEAM123456', iat: NOW_S });

    // expo-notifications gives JS `content.data` from the top-level `body` (NotificationRecords.swift).
    expect(JSON.parse(request?.body ?? '')).toEqual({
      aps: { alert: { title: 'Comanda 12 llesta', body: 'Porta-la a 🌵' }, sound: 'default' },
      body: { kind: 'order.ready', eventId: EVENT, orderId: ORDER },
    });

    // A development-signed build's token goes to the sandbox; without a collapse id, no header.
    const { collapseId: _collapseId, ...uncollapsed } = MESSAGE;
    expect(await client.send(iphone({ apnsEnvironment: 'development' }), uncollapsed)).toEqual({ kind: 'sent' });
    expect(captured[1]?.url).toBe(SANDBOX + APNS_TOKEN);
    expect(captured[1]?.headers.get('apns-collapse-id')).toBeNull();
    // A token stored without an environment is production's.
    const { apnsEnvironment: _environment, ...unspecified } = iphone();
    await client.send(unspecified, MESSAGE);
    expect(captured[2]?.url).toBe(PROD + APNS_TOKEN);
  });

  it('reuses its provider token for 50 minutes, also in a room that woke again, and mints a new one after', async () => {
    const { apns } = await apnsKey();
    const captured = stubFetch('https://', () => apnsReply(200));
    const store = memoryCredentials();
    await new ApnsClient(apns, store, NOW).send(iphone(), MESSAGE);
    await new ApnsClient(apns, store, NOW + 49 * MINUTE).send(iphone(), MESSAGE);
    await new ApnsClient(apns, store, NOW + 50 * MINUTE).send(iphone(), MESSAGE);
    const [first, second, third] = captured.map(bearer);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(z.object({ iat: z.int() }).parse(store.values.get('push.apns')).iat).toBe(NOW_S + 50 * 60);

    // Another key, even under the same id: never the old key's token.
    const other = { ...apns, privateKey: (await apnsKey()).apns.privateKey };
    await new ApnsClient(other, store, NOW + 51 * MINUTE).send(iphone(), MESSAGE);
    expect(bearer(captured[3])).not.toBe(third);

    // In the room's storage: a room evicted and woken (a fresh RoomState) reuses it.
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const sendInRoom = () =>
      inRoom(event.id, (host) => new ApnsClient(apns, roomCredentials(host.room), NOW).send(iphone(), MESSAGE));
    await sendInRoom();
    await sendInRoom();
    expect(bearer(captured[5])).toBe(bearer(captured[4]));
  });

  it('mints once and retries once when Apple refuses a provider token old enough to refresh, but not a fresh one', async () => {
    quiet();
    const { apns } = await apnsKey();
    const store = memoryCredentials();
    // A token minted 30 minutes ago: past Apple's 20-minute floor for refreshing.
    stubFetch('https://', () => apnsReply(200));
    await new ApnsClient(apns, store, NOW - 30 * MINUTE).send(iphone(), MESSAGE);
    vi.restoreAllMocks();
    quiet();
    const old = z.object({ jwt: z.string() }).parse(store.values.get('push.apns')).jwt;
    const captured = stubFetch('https://', (request) =>
      bearer(request) === old ? apnsReply(403, 'ExpiredProviderToken') : apnsReply(200),
    );
    const client = new ApnsClient(apns, store, NOW);
    // Two at once: one new token for both.
    expect(await Promise.all([client.send(iphone(), MESSAGE), client.send(iphone(), MESSAGE)])).toEqual([
      { kind: 'sent' },
      { kind: 'sent' },
    ]);
    const retries = captured.filter((request) => bearer(request) !== old);
    expect(captured).toHaveLength(4);
    expect(new Set(retries.map(bearer)).size).toBe(1);
    expect(z.object({ iat: z.int() }).parse(store.values.get('push.apns')).iat).toBe(NOW_S);

    // A token younger than 20 minutes was signed by this same key: a new one wouldn't help, and Apple would refuse
    // the refresh (TooManyProviderTokenUpdates).
    vi.restoreAllMocks();
    quiet();
    const refused = stubFetch('https://', () => apnsReply(403, 'InvalidProviderToken'));
    const later = new ApnsClient(apns, store, NOW + (PROVIDER_TOKEN_MIN_REFRESH_S - 60) * 1000);
    expect(await later.send(iphone(), MESSAGE)).toEqual({ kind: 'failed' });
    expect(refused).toHaveLength(1);
    // Once it's old enough, one retry with a new token, and no more.
    const after = new ApnsClient(apns, store, NOW + PROVIDER_TOKEN_MIN_REFRESH_S * 1000);
    expect(await after.send(iphone(), MESSAGE)).toEqual({ kind: 'failed' });
    expect(refused).toHaveLength(3);
    expect(bearer(refused[2])).not.toBe(bearer(refused[1]));
  });

  it('tries the other host once on BadDeviceToken, and says which one took it', async () => {
    const { apns } = await apnsKey();
    const captured = stubFetch('https://', (request) =>
      request.url.startsWith(PROD) ? apnsReply(400, 'BadDeviceToken') : apnsReply(200),
    );
    const client = new ApnsClient(apns, memoryCredentials(), NOW);
    expect(await client.send(iphone(), MESSAGE)).toEqual({ kind: 'sent', apnsEnvironment: 'development' });
    expect(captured.map((request) => request.url)).toEqual([PROD + APNS_TOKEN, SANDBOX + APNS_TOKEN]);

    vi.restoreAllMocks();
    const both = stubFetch('https://', () => apnsReply(400, 'BadDeviceToken'));
    expect(await client.send(iphone({ apnsEnvironment: 'development' }), MESSAGE)).toEqual({ kind: 'gone' });
    expect(both.map((request) => request.url)).toEqual([SANDBOX + APNS_TOKEN, PROD + APNS_TOKEN]);
  });

  it('maps every other answer: dead tokens go, the rest is logged and dropped', async () => {
    quiet();
    const { apns } = await apnsKey();
    const client = new ApnsClient(apns, memoryCredentials(), NOW);
    const cases: [Response | 'unreachable', unknown][] = [
      [apnsReply(410, 'Unregistered', NOW - MINUTE), { kind: 'gone', at: NOW - MINUTE }],
      [apnsReply(410, 'ExpiredToken'), { kind: 'gone' }],
      [apnsReply(400, 'DeviceTokenNotForTopic'), { kind: 'gone' }],
      [apnsReply(400, 'BadTopic'), { kind: 'gone' }],
      [apnsReply(400, 'BadCollapseId'), { kind: 'failed' }],
      [apnsReply(413, 'PayloadTooLarge'), { kind: 'failed' }],
      [apnsReply(429, 'TooManyRequests'), { kind: 'failed' }],
      [apnsReply(500, 'InternalServerError'), { kind: 'failed' }],
      [apnsReply(503, 'ServiceUnavailable'), { kind: 'failed' }],
      [new Response('not json', { status: 502 }), { kind: 'failed' }],
      ['unreachable', { kind: 'failed' }],
    ];
    for (const [reply, outcome] of cases) {
      vi.restoreAllMocks();
      quiet();
      const captured = stubFetch('https://', () => {
        if (reply === 'unreachable') throw new TypeError('Network connection lost.');
        return reply;
      });
      expect(await client.send(iphone(), MESSAGE)).toEqual(outcome);
      // Never retried: pushes are about now.
      expect(captured).toHaveLength(1);
    }
  });

  it('fails every send, logged once, when the key can’t sign', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const captured = stubFetch('https://', () => apnsReply(200));
    const broken = {
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKey: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
    };
    const client = new ApnsClient(broken, memoryCredentials(), NOW);
    expect(await Promise.all([client.send(iphone(), MESSAGE), client.send(iphone(), MESSAGE)])).toEqual([
      { kind: 'failed' },
      { kind: 'failed' },
    ]);
    expect(captured).toHaveLength(0);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe('FCM', () => {
  function google(handler: (request: Captured) => Response) {
    let issued = 0;
    const captured = stubFetch('https://', (request) => {
      if (request.url === TOKEN_URI) {
        issued += 1;
        return Response.json({ access_token: `ya29.token-${String(issued)}`, expires_in: 3599, token_type: 'Bearer' });
      }
      return handler(request);
    });
    return {
      captured,
      tokenRequests: () => captured.filter((request) => request.url === TOKEN_URI),
      sends: () => captured.filter((request) => request.url !== TOKEN_URI),
    };
  }

  it('trades a signed assertion for an access token, and sends Expo’s message', async () => {
    const { fcm, publicKey } = await fcmKey();
    const fake = google(() => fcmReply(200));
    expect(await new FcmClient(fcm, memoryCredentials(), NOW).send(android(), MESSAGE)).toEqual({ kind: 'sent' });

    const tokenRequest = fake.tokenRequests()[0];
    expect(tokenRequest?.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(tokenRequest?.body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const assertion = form.get('assertion') ?? '';
    expect(decodeProtectedHeader(assertion)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'key-1' });
    const verified = await jwtVerify(assertion, publicKey, {
      issuer: fcm.clientEmail,
      audience: TOKEN_URI,
      currentDate: new Date(NOW),
    });
    expect(verified.payload).toEqual({
      iss: fcm.clientEmail,
      aud: TOKEN_URI,
      scope: FCM_SCOPE,
      iat: NOW_S,
      exp: NOW_S + 3600,
    });

    const send = fake.sends()[0];
    expect(send?.url).toBe('https://fcm.googleapis.com/v1/projects/comandes-test/messages:send');
    expect(send?.url).toBe(fcmSendUrl('comandes-test'));
    expect(send?.headers.get('authorization')).toBe('Bearer ya29.token-1');
    const body = z
      .object({ message: z.object({ data: z.record(z.string(), z.unknown()) }).loose() })
      .parse(JSON.parse(send?.body ?? ''));
    expect(body).toEqual({
      message: {
        token: FCM_TOKEN,
        // Shown by Android in the tray while the app is in the background or killed.
        notification: { title: 'Comanda 12 llesta', body: 'Porta-la a 🌵' },
        // What expo-notifications reads on a tap (NotificationSerializer.toResponseBundleFromExtras) and in the
        // foreground (RemoteNotificationContent, FirebaseMessagingDelegate): `body` a JSON object string.
        data: {
          title: 'Comanda 12 llesta',
          message: 'Porta-la a 🌵',
          body: JSON.stringify(DATA),
          channelId: 'orders',
          tag: `order:${ORDER}`,
        },
        android: {
          priority: 'HIGH',
          ttl: '600s',
          collapse_key: `order:${ORDER}`,
          notification: { channel_id: 'orders', sound: 'default', tag: `order:${ORDER}` },
        },
      },
    });
    // FCM takes only strings in `data`.
    for (const value of Object.values(body.message.data)) expect(typeof value).toBe('string');
    expect(JSON.parse(z.string().parse(body.message.data['body']))).toEqual({
      kind: 'order.ready',
      eventId: EVENT,
      orderId: ORDER,
    });
  });

  it('keeps the access token until 5 minutes before it expires, also in a room that woke again', async () => {
    const { fcm } = await fcmKey();
    const fake = google(() => fcmReply(200));
    const store = memoryCredentials();
    await new FcmClient(fcm, store, NOW).send(android(), MESSAGE);
    // expires_in 3599 s: usable for 3299 s.
    await new FcmClient(fcm, store, NOW + 3298 * 1000).send(android(), MESSAGE);
    expect(fake.tokenRequests()).toHaveLength(1);
    await new FcmClient(fcm, store, NOW + 3299 * 1000).send(android(), MESSAGE);
    expect(fake.tokenRequests()).toHaveLength(2);
    expect(fake.sends().map((request) => request.headers.get('authorization'))).toEqual([
      'Bearer ya29.token-1',
      'Bearer ya29.token-1',
      'Bearer ya29.token-2',
    ]);
    // Another service account never uses this one's token.
    await new FcmClient({ ...fcm, clientEmail: 'other@comandes-test.iam.gserviceaccount.com' }, store, NOW).send(
      android(),
      MESSAGE,
    );
    expect(fake.tokenRequests()).toHaveLength(3);

    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const sendInRoom = () =>
      inRoom(event.id, (host) => new FcmClient(fcm, roomCredentials(host.room), NOW).send(android(), MESSAGE));
    await sendInRoom();
    await sendInRoom();
    expect(fake.tokenRequests()).toHaveLength(4);
  });

  it('gets a new access token once on a 401, shared by the sends that got it', async () => {
    quiet();
    const { fcm } = await fcmKey();
    const fake = google((request) =>
      request.headers.get('authorization') === 'Bearer ya29.token-1' ? fcmReply(401) : fcmReply(200),
    );
    const client = new FcmClient(fcm, memoryCredentials(), NOW);
    expect(await Promise.all([client.send(android(), MESSAGE), client.send(android(), MESSAGE)])).toEqual([
      { kind: 'sent' },
      { kind: 'sent' },
    ]);
    expect(fake.tokenRequests()).toHaveLength(2);

    vi.restoreAllMocks();
    quiet();
    const always = google(() => fcmReply(401));
    expect(await new FcmClient(fcm, memoryCredentials(), NOW).send(android(), MESSAGE)).toEqual({ kind: 'failed' });
    expect(always.sends()).toHaveLength(2);
    expect(always.tokenRequests()).toHaveLength(2);
  });

  it('maps every other answer: dead tokens go, the rest is logged and dropped', async () => {
    quiet();
    const { fcm } = await fcmKey();
    const cases: [Response | 'unreachable', unknown][] = [
      [fcmReply(404, 'UNREGISTERED'), { kind: 'gone' }],
      [fcmReply(403, 'SENDER_ID_MISMATCH'), { kind: 'gone' }],
      [fcmReply(400, 'INVALID_ARGUMENT', 'message.token'), { kind: 'gone' }],
      // A bad payload, or a service account without the role, is ours to fix: the token stays.
      [fcmReply(400, 'INVALID_ARGUMENT', 'message.android.ttl'), { kind: 'failed' }],
      [fcmReply(403, 'PERMISSION_DENIED'), { kind: 'failed' }],
      [fcmReply(404), { kind: 'failed' }],
      [fcmReply(429, 'QUOTA_EXCEEDED'), { kind: 'failed' }],
      [fcmReply(500, 'INTERNAL'), { kind: 'failed' }],
      [fcmReply(503, 'UNAVAILABLE'), { kind: 'failed' }],
      ['unreachable', { kind: 'failed' }],
    ];
    for (const [reply, outcome] of cases) {
      vi.restoreAllMocks();
      quiet();
      const fake = google(() => {
        if (reply === 'unreachable') throw new TypeError('Network connection lost.');
        return reply;
      });
      expect(await new FcmClient(fcm, memoryCredentials(), NOW).send(android(), MESSAGE)).toEqual(outcome);
      expect(fake.sends()).toHaveLength(1);
    }
  });

  it('fails every send, after one token request, when Google refuses the service account', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { fcm } = await fcmKey();
    const captured = stubFetch('https://', (request) =>
      request.url === TOKEN_URI ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : fcmReply(200),
    );
    const client = new FcmClient(fcm, memoryCredentials(), NOW);
    expect(
      await Promise.all([
        client.send(android(), MESSAGE),
        client.send(android(), MESSAGE),
        client.send(android(), MESSAGE),
      ]),
    ).toEqual([{ kind: 'failed' }, { kind: 'failed' }, { kind: 'failed' }]);
    expect(captured.map((request) => request.url)).toEqual([TOKEN_URI]);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

// The outbox, end to end on D1 rows ----------------------------------------------------------------------------------

const ENTRY = 'ent_01jfcccccccccccccccccccccc';
const ENTRY_ID =
  parseId('menuEntry', ENTRY) ??
  (() => {
    throw new Error('id');
  })();
const soldOut = {
  type: 'menu.entry_updated' as const,
  members: {
    type: 'menu.entry_updated',
    entry: { id: ENTRY, name: 'Pizza', availability: { kind: 'soldOut', cause: 'stock' } },
  },
  audit: stockAudit(ENTRY_ID, { kind: 'limited', remaining: 1 }, { kind: 'soldOut', cause: 'stock' }),
};

async function registerTokens(who: Member, body: Record<string, unknown>) {
  const result = await call('/me/push-token', { method: 'PUT', headers: who.auth, json: { platform: 'ios', ...body } });
  expect(result.status).toBeLessThan(300);
}

/** An event with a manager signed in on several phones (each sign-in is a device). */
async function managerPhones(count: number) {
  const owner = await person({ admin: true });
  const event = await createEvent(owner);
  const email = `${unique('manager')}@barrakudesbegur.org`;
  const phones: Member[] = [];
  for (let i = 0; i < count; i += 1) phones.push(await devLogin(email));
  const first = phones[0];
  if (first === undefined) throw new Error('No phone');
  const named = await call(`/events/${event.id}/managers/${first.id}`, { method: 'PUT', headers: owner.auth });
  expect(named.status).toBeLessThan(300);
  return { event, phones };
}

/** Pushes «Esgotat: Pizza» to the event's managers with this push config, from the room's alarm. */
async function pushSoldOut(host: AlarmHost, push: PushConfig) {
  const configured = { ...host, config: { ...host.config, push } };
  // A room that never pushed starts at its end; then the new entry goes out.
  await runPush(configured, Date.now());
  appendEntries(configured, [soldOut], new Date().toISOString());
  await runPush(configured, Date.now());
}

function providers() {
  const captured = stubFetch('https://', (request) => {
    if (request.url === EXPO_PUSH_URL) {
      const messages = z.array(z.unknown()).parse(JSON.parse(request.body));
      return Response.json({ data: messages.map((_, index) => ({ status: 'ok', id: `ticket-${String(index)}` })) });
    }
    if (request.url === TOKEN_URI) return Response.json({ access_token: 'ya29.token', expires_in: 3600 });
    if (request.url.startsWith('https://fcm.googleapis.com/')) return fcmReply(200);
    return apnsReply(200);
  });
  return {
    captured,
    reset: () => captured.splice(0),
    expo: () =>
      captured
        .filter((request) => request.url === EXPO_PUSH_URL)
        .flatMap((request) => z.array(z.object({ to: z.string() })).parse(JSON.parse(request.body)))
        .map((message) => message.to)
        .sort(),
    apns: () =>
      captured
        .filter((request) => request.url.includes('push.apple.com/'))
        .map((request) => request.url)
        .sort(),
    fcm: () =>
      captured
        .filter((request) => request.url.startsWith('https://fcm.googleapis.com/'))
        .map((request) => z.object({ message: z.object({ token: z.string() }) }).parse(JSON.parse(request.body)))
        .map((body) => body.message.token),
  };
}

const APNS_A = 'a1'.repeat(32);
const APNS_B = 'b2'.repeat(32);
const FCM_A = `fcm-android-token-${'y'.repeat(40)}`;

describe('which way a member’s push goes', () => {
  it('direct for devices with their own token and a provider set up here; Expo for the rest; Expo for all as the kill switch', async () => {
    const { event, phones } = await managerPhones(4);
    const [ios, droid, old, fresh] = phones;
    if (ios === undefined || droid === undefined || old === undefined || fresh === undefined) throw new Error('phones');
    const appId = 'org.barrakudesbegur.comandes';
    await registerTokens(ios, {
      token: 'ExponentPushToken[ios]',
      device: { provider: 'apns', token: APNS_A, appId, apnsEnvironment: 'production' },
    });
    await registerTokens(droid, {
      token: 'ExponentPushToken[droid]',
      platform: 'android',
      device: { provider: 'fcm', token: FCM_A, appId },
    });
    await registerTokens(old, { token: 'ExponentPushToken[old]' });
    await registerTokens(fresh, { device: { provider: 'apns', token: APNS_B, appId, apnsEnvironment: 'development' } });
    const { apns } = await apnsKey();
    const { fcm } = await fcmKey();
    const fake = providers();

    await inRoom(event.id, async (host) => {
      await pushSoldOut(host, { sender: 'direct', apns, fcm });
      expect(fake.expo()).toEqual(['ExponentPushToken[old]']);
      expect(fake.apns()).toEqual([PROD + APNS_A, SANDBOX + APNS_B]);
      expect(fake.fcm()).toEqual([FCM_A]);
      const toApple = fake.captured.find((request) => request.url === PROD + APNS_A);
      expect(toApple?.headers.get('apns-collapse-id')).toBe(`stock:${ENTRY}`);
      expect(JSON.parse(toApple?.body ?? '')).toEqual({
        aps: { alert: { title: 'Esgotat: Pizza', body: 'S’ha acabat l’estoc.' }, sound: 'default' },
        body: { kind: 'stock.soldOut', eventId: event.id, menuEntryId: ENTRY },
      });

      // The kill switch: everything through Expo; a device with only its own token gets nothing.
      fake.reset();
      await pushSoldOut(host, { sender: 'expo', apns, fcm });
      expect(fake.expo()).toEqual(['ExponentPushToken[droid]', 'ExponentPushToken[ios]', 'ExponentPushToken[old]']);
      expect(fake.apns()).toEqual([]);
      expect(fake.fcm()).toEqual([]);

      // Direct without APNs set up here: iPhones keep Expo, Android goes direct.
      fake.reset();
      await pushSoldOut(host, { sender: 'direct', fcm });
      expect(fake.expo()).toEqual(['ExponentPushToken[ios]', 'ExponentPushToken[old]']);
      expect(fake.apns()).toEqual([]);
      expect(fake.fcm()).toEqual([FCM_A]);
    });
  });

  it('deletes the tokens Apple and Google say are dead, unless registered again since, and notes a moved host', async () => {
    quiet();
    const { event, phones } = await managerPhones(5);
    const appId = 'org.barrakudesbegur.comandes';
    const tokens = ['c3'.repeat(32), 'd4'.repeat(32), 'e5'.repeat(32)] as const;
    const [moved, dead, again, unregistered, denied] = phones;
    if ([moved, dead, again, unregistered, denied].some((phone) => phone === undefined)) throw new Error('phones');
    const register = async (phone: Member | undefined, device: Record<string, unknown>) => {
      if (phone !== undefined) await registerTokens(phone, { device: { appId, ...device } });
    };
    await register(moved, { provider: 'apns', token: tokens[0] });
    await register(dead, { provider: 'apns', token: tokens[1] });
    await register(again, { provider: 'apns', token: tokens[2] });
    await register(unregistered, { provider: 'fcm', token: `fcm-unregistered-${'z'.repeat(40)}` });
    await register(denied, { provider: 'fcm', token: `fcm-denied-token-${'w'.repeat(40)}` });
    const registeredAt = z
      .object({ updated_at: z.string() })
      .parse(
        await env.DB.prepare('SELECT updated_at FROM device_push_tokens WHERE token = ?').bind(tokens[2]).first(),
      ).updated_at;
    const { apns } = await apnsKey();
    const { fcm } = await fcmKey();
    stubFetch('https://', (request) => {
      if (request.url === TOKEN_URI) return Response.json({ access_token: 'ya29.token', expires_in: 3600 });
      if (request.url.startsWith('https://fcm.googleapis.com/')) {
        return request.body.includes('fcm-unregistered-')
          ? fcmReply(404, 'UNREGISTERED')
          : fcmReply(403, 'PERMISSION_DENIED');
      }
      if (request.url === PROD + tokens[0]) return apnsReply(400, 'BadDeviceToken');
      if (request.url === SANDBOX + tokens[0]) return apnsReply(200);
      if (request.url === PROD + tokens[1]) return apnsReply(410, 'Unregistered', Date.now());
      // Apple saw it die before the app sent it again: it stays.
      return apnsReply(410, 'Unregistered', Date.parse(registeredAt) - MINUTE);
    });
    await inRoom(event.id, (host) => pushSoldOut(host, { sender: 'direct', apns, fcm }));

    const rows = z.array(z.object({ token: z.string(), apns_environment: z.string().nullable() })).parse(
      (
        await env.DB.prepare(
          `SELECT token, apns_environment FROM device_push_tokens WHERE device_id IN (?, ?, ?, ?, ?) ORDER BY token`,
        )
          .bind(...phones.map((phone) => phone.deviceId))
          .all()
      ).results,
    );
    expect(rows).toEqual([
      { token: tokens[0], apns_environment: 'development' },
      { token: tokens[2], apns_environment: 'production' },
      { token: `fcm-denied-token-${'w'.repeat(40)}`, apns_environment: null },
    ]);
  });
});

describe('PUT /me/push-token', () => {
  const Row = z.object({
    device_id: z.string(),
    provider: z.string(),
    token: z.string(),
    app_id: z.string(),
    apns_environment: z.string().nullable(),
    member_id: z.string().nullable(),
  });
  const nativeRows = async (...deviceIds: string[]) =>
    z.array(Row).parse(
      (
        await env.DB.prepare(
          `SELECT device_id, provider, token, app_id, apns_environment, member_id FROM device_push_tokens
           WHERE device_id IN (${deviceIds.map(() => '?').join(', ')}) ORDER BY device_id`,
        )
          .bind(...deviceIds)
          .all()
      ).results,
    );
  const expoRows = async (deviceId: string) =>
    (await env.DB.prepare('SELECT token FROM expo_push_tokens WHERE device_id = ?').bind(deviceId).all()).results;

  it('stores the Expo token and the device’s own, for the signed-in member', async () => {
    const pau = await devLogin(`${unique('pau')}@barrakudesbegur.org`);
    const upper = 'AB12'.repeat(16);
    const result = await call('/me/push-token', {
      method: 'PUT',
      headers: pau.auth,
      json: {
        token: 'ExponentPushToken[pau]',
        platform: 'ios',
        device: { provider: 'apns', token: upper, appId: 'org.barrakudesbegur.comandes.preview' },
      },
    });
    expect(result.status).toBeLessThan(300);
    expect(await expoRows(pau.deviceId)).toEqual([{ token: 'ExponentPushToken[pau]' }]);
    expect(await nativeRows(pau.deviceId)).toEqual([
      {
        device_id: pau.deviceId,
        provider: 'apns',
        token: upper.toLowerCase(),
        app_id: 'org.barrakudesbegur.comandes.preview',
        // Not said: production, as Expo's own client assumes.
        apns_environment: 'production',
        member_id: pau.id,
      },
    ]);

    // Only its own token, a new one: it replaces the old, and the Expo token stays.
    await registerTokens(pau, {
      platform: 'android',
      device: {
        provider: 'fcm',
        token: FCM_TOKEN,
        appId: 'org.barrakudesbegur.comandes',
        apnsEnvironment: 'development',
      },
    });
    expect(await expoRows(pau.deviceId)).toEqual([{ token: 'ExponentPushToken[pau]' }]);
    expect(await nativeRows(pau.deviceId)).toEqual([
      {
        device_id: pau.deviceId,
        provider: 'fcm',
        token: FCM_TOKEN,
        app_id: 'org.barrakudesbegur.comandes',
        apns_environment: null,
        member_id: pau.id,
      },
    ]);
  });

  it('moves a token to the device that sent it last', async () => {
    const email = `${unique('laia')}@barrakudesbegur.org`;
    const first = await devLogin(email);
    const second = await devLogin(email);
    const token = 'f6'.repeat(32);
    const device = { provider: 'apns', token, appId: 'org.barrakudesbegur.comandes', apnsEnvironment: 'development' };
    await registerTokens(first, { device });
    await registerTokens(second, { device });
    expect(await nativeRows(first.deviceId, second.deviceId)).toEqual([
      {
        device_id: second.deviceId,
        provider: 'apns',
        token,
        app_id: 'org.barrakudesbegur.comandes',
        apns_environment: 'development',
        member_id: second.id,
      },
    ]);
  });

  it('refuses an APNs token that isn’t hex, and a body with neither token, storing nothing', async () => {
    const jan = await devLogin(`${unique('jan')}@barrakudesbegur.org`);
    const notHex = await call('/me/push-token', {
      method: 'PUT',
      headers: jan.auth,
      json: {
        token: 'ExponentPushToken[jan]',
        platform: 'ios',
        device: { provider: 'apns', token: `${'ab'.repeat(32)}/../x`, appId: 'org.barrakudesbegur.comandes' },
      },
    });
    expectStatus(notHex, 400);
    expect(await expoRows(jan.deviceId)).toEqual([]);
    expect(await nativeRows(jan.deviceId)).toEqual([]);
    expectStatus(await call('/me/push-token', { method: 'PUT', headers: jan.auth, json: { platform: 'ios' } }), 400);
  });
});

describe('the push config', () => {
  async function serviceAccount(overrides: Record<string, unknown> = {}) {
    const { pem } = await rsaKey();
    return JSON.stringify({
      type: 'service_account',
      project_id: 'comandes-test',
      private_key_id: 'key-1',
      private_key: pem,
      client_email: 'push@comandes-test.iam.gserviceaccount.com',
      token_uri: 'https://oauth2.googleapis.com/token',
      ...overrides,
    });
  }

  it('sends direct with both providers set up, reading a PEM pasted with escaped newlines', async () => {
    const { apns } = await apnsKey();
    const push = config(
      Object.assign({}, env, {
        PUSH_SENDER: 'direct' as const,
        APNS_PRIVATE_KEY: apns.privateKey.replaceAll('\n', '\\n'),
        FCM_SERVICE_ACCOUNT: await serviceAccount(),
      }),
    ).push;
    expect(push.sender).toBe('direct');
    expect(push.apns).toEqual({ teamId: 'QWUV9H4A3G', keyId: 'VDYG8U4D2F', privateKey: apns.privateKey.trim() });
    expect(push.fcm).toMatchObject({
      projectId: 'comandes-test',
      clientEmail: 'push@comandes-test.iam.gserviceaccount.com',
      privateKeyId: 'key-1',
      tokenUri: 'https://oauth2.googleapis.com/token',
    });
  });

  it('keeps Expo for a provider without credentials, saying so once', () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const direct = Object.assign({}, env, { PUSH_SENDER: 'direct' as const });
    expect(config(direct).push).toEqual({ sender: 'direct' });
    config(direct);
    expect(warnings).toHaveBeenCalledTimes(2);
    expect(config(env).push).toEqual({ sender: 'expo' });
  });

  it('falls back to Expo on an unknown sender, and switches a provider off on credentials that aren’t, without logging them', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { pem } = await rsaKey();
    expect(config(Object.assign({}, env, { PUSH_SENDER: 'Direct' })).push.sender).toBe('expo');
    const broken = config(
      Object.assign({}, env, {
        PUSH_SENDER: 'direct' as const,
        APNS_PRIVATE_KEY: 'MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg',
        FCM_SERVICE_ACCOUNT: await serviceAccount({ client_email: 'not an email' }),
      }),
    ).push;
    expect(broken).toEqual({ sender: 'direct' });
    expect(config(Object.assign({}, env, { FCM_SERVICE_ACCOUNT: '{not json' })).push.fcm).toBeUndefined();
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain('PUSH_SENDER');
    expect(logged).toContain('APNS_PRIVATE_KEY');
    expect(logged).toContain('client_email');
    expect(logged).not.toContain('MIGTAgEAMBMGByqGSM49');
    expect(logged).not.toContain(pem.slice(40, 80));
  });
});
