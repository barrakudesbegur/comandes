import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { exportPKCS8, generateKeyPair } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { app } from '../src/app.ts';
import { TEST_PUSH_TTL_S } from '../src/integrations/push/test-push.ts';
import { call, devLogin, expectStatus, idempotencyKey, type Member, ORIGIN, unique } from './helpers.ts';
import { apnsKey, type Captured, stubFetch } from './integrations-host.ts';
import { expectProblem } from './order-fixtures.ts';

/**
 * `POST /me/push-test` (ADR 0016): one «Avís de prova» to the calling device's own token, straight to Apple or Google
 * through the outbox's senders, and the answer says what came of it. The Worker runs with an env that has the
 * providers' credentials (the shared test env has them `disabled`); fetch is stubbed, so nothing leaves the test.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const APP_ID = 'org.barrakudesbegur.comandes';
const TOKEN_URI = 'https://oauth2.test/token';
const PROD = 'https://api.push.apple.com/3/device/';
const SANDBOX = 'https://api.sandbox.push.apple.com/3/device/';
const FCM_SEND = 'https://fcm.googleapis.com/v1/projects/comandes-test/messages:send';

const Result = z.object({ outcome: z.string(), provider: z.string().optional() });

let rsa: Promise<string> | undefined;
/** One RSA key for the file: generating one is slow. */
function rsaPem(): Promise<string> {
  rsa ??= generateKeyPair('RS256', { extractable: true }).then((pair) => exportPKCS8(pair.privateKey));
  return rsa;
}

/** The test env with APNs and FCM set up, as staging and production have them. */
async function pushEnv(only?: 'apns' | 'fcm'): Promise<Env> {
  const { apns } = await apnsKey();
  const serviceAccount = JSON.stringify({
    type: 'service_account',
    project_id: 'comandes-test',
    private_key_id: 'key-1',
    private_key: await rsaPem(),
    client_email: 'push@comandes-test.iam.gserviceaccount.com',
    token_uri: TOKEN_URI,
  });
  return {
    ...env,
    ...(only === 'fcm' ? {} : { APNS_PRIVATE_KEY: apns.privateKey }),
    ...(only === 'apns' ? {} : { FCM_SERVICE_ACCOUNT: serviceAccount }),
  };
}

/** Asks for a test push as `who`'s device, against `environment`. */
async function pushTest(who: Member, environment: Env, key: string | null = idempotencyKey()) {
  const ctx = createExecutionContext();
  const response = await app.fetch(
    new Request(`${ORIGIN}/v1/me/push-test`, {
      method: 'POST',
      headers: { ...who.auth, ...(key === null ? {} : { 'idempotency-key': key }) },
    }),
    environment,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  const text = await response.text();
  const body: unknown = text === '' ? undefined : JSON.parse(text);
  return { status: response.status, headers: response.headers, body, response };
}

async function register(who: Member, device: Record<string, unknown>, platform: 'ios' | 'android' = 'ios') {
  const result = await call('/me/push-token', {
    method: 'PUT',
    headers: who.auth,
    json: { platform, device: { appId: APP_ID, ...device } },
  });
  expect(result.status).toBeLessThan(300);
}

async function phone(): Promise<Member> {
  return devLogin(`${unique('pau')}@barrakudesbegur.org`);
}

function tokenRow(deviceId: string) {
  return env.DB.prepare('SELECT token, apns_environment FROM device_push_tokens WHERE device_id = ?')
    .bind(deviceId)
    .first();
}

/** Fakes Apple's and Google's answers. */
function providers(answer: (request: Captured) => Response | undefined = () => undefined): Captured[] {
  return stubFetch('https://', (request) => {
    const given = answer(request);
    if (given !== undefined) return given;
    if (request.url === TOKEN_URI) return Response.json({ access_token: 'ya29.test-token', expires_in: 3600 });
    if (request.url === FCM_SEND) return Response.json({ name: 'projects/comandes-test/messages/1' });
    return new Response(null, { status: 200 });
  });
}

const toProviders = (captured: readonly Captured[]) =>
  captured.filter((request) => request.url.includes('push.apple.com') || request.url.startsWith('https://fcm.'));

describe('POST /me/push-test', () => {
  it('sends «Avís de prova» to this iPhone through APNs, once per key and once every 10 s', async () => {
    const pau = await phone();
    const token = 'a1b2'.repeat(16);
    await register(pau, { provider: 'apns', token, apnsEnvironment: 'production' });
    const environment = await pushEnv();
    const captured = providers();
    // The limiter counts in fixed 10 s windows: near the end of one, wait for the next, so both taps fall in it.
    const left = 10_000 - (Date.now() % 10_000);
    if (left < 2000) await scheduler.wait(left + 50);
    const before = Math.floor(Date.now() / 1000);

    const key = idempotencyKey();
    const sent = await pushTest(pau, environment, key);
    expectStatus(sent, 202);
    expect(Result.parse(sent.body)).toEqual({ outcome: 'sent', provider: 'apns' });
    expect(captured.map((request) => request.url)).toEqual([PROD + token]);
    const request = captured[0];
    expect(request?.headers.get('apns-topic')).toBe(APP_ID);
    expect(request?.headers.get('apns-push-type')).toBe('alert');
    expect(request?.headers.get('apns-collapse-id')).toBe('test');
    const expiration = Number(request?.headers.get('apns-expiration'));
    expect(expiration).toBeGreaterThanOrEqual(before + TEST_PUSH_TTL_S);
    expect(expiration).toBeLessThanOrEqual(Math.ceil(Date.now() / 1000) + TEST_PUSH_TTL_S);
    // The payload the app reads (expo-notifications: `content.data` is the top-level `body`).
    expect(JSON.parse(request?.body ?? '')).toEqual({
      aps: { alert: { title: 'Avís de prova', body: 'Si el veus, els avisos t’arriben bé.' }, sound: 'default' },
      body: { kind: 'test' },
    });

    // The same tap again (a retry): the same answer, and nothing more goes out.
    const replay = await pushTest(pau, environment, key);
    expectStatus(replay, 202);
    expect(replay.body).toEqual(sent.body);
    expect(toProviders(captured)).toHaveLength(1);

    // Another tap within 10 s: too soon.
    const again = await pushTest(pau, environment);
    expectProblem(again, 429, 'rateLimited');
    expect(again.headers.get('retry-after')).toBe('10');
    expect(toProviders(captured)).toHaveLength(1);
  });

  it('sends it to this Android phone through FCM, with the data the app reads', async () => {
    const jan = await phone();
    const token = `fcm-registration-token-${'x'.repeat(40)}`;
    await register(jan, { provider: 'fcm', token }, 'android');
    const captured = providers();

    const sent = await pushTest(jan, await pushEnv());
    expectStatus(sent, 202);
    expect(Result.parse(sent.body)).toEqual({ outcome: 'sent', provider: 'fcm' });
    expect(captured.map((request) => request.url)).toEqual([TOKEN_URI, FCM_SEND]);
    expect(captured[1]?.headers.get('authorization')).toBe('Bearer ya29.test-token');
    const message = z
      .object({ message: z.object({ token: z.string(), data: z.record(z.string(), z.string()) }) })
      .parse(JSON.parse(captured[1]?.body ?? ''));
    expect(message.message.token).toBe(token);
    expect(message.message.data).toEqual({
      title: 'Avís de prova',
      message: 'Si el veus, els avisos t’arriben bé.',
      body: JSON.stringify({ kind: 'test' }),
      channelId: 'orders',
      tag: 'test',
    });
  });

  it('goes only to the calling device, not the member’s other phones', async () => {
    const email = `${unique('laia')}@barrakudesbegur.org`;
    const iphone = await devLogin(email);
    const other = await devLogin(email);
    await register(iphone, { provider: 'apns', token: 'c3d4'.repeat(16) });
    await register(other, { provider: 'apns', token: 'e5f6'.repeat(16) });
    const captured = providers();

    expectStatus(await pushTest(iphone, await pushEnv()), 202);
    expect(captured.map((request) => request.url)).toEqual([PROD + 'c3d4'.repeat(16)]);
  });

  it('reuses the providers’ tokens from one test push to the next in this isolate', async () => {
    const phones = [await phone(), await phone(), await phone(), await phone()];
    const [a, b, c, d] = phones;
    if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error('phones');
    await register(a, { provider: 'apns', token: '2a2a'.repeat(16) });
    await register(b, { provider: 'apns', token: '3b3b'.repeat(16) });
    await register(c, { provider: 'fcm', token: `fcm-first-phone-${'c'.repeat(40)}` }, 'android');
    await register(d, { provider: 'fcm', token: `fcm-other-phone-${'d'.repeat(40)}` }, 'android');
    const environment = await pushEnv();
    const captured = providers();
    for (const who of phones) expectStatus(await pushTest(who, environment), 202);
    const apple = captured.filter((request) => request.url.startsWith(PROD));
    expect(apple).toHaveLength(2);
    expect(apple[1]?.headers.get('authorization')).toBe(apple[0]?.headers.get('authorization'));
    // One access token from Google, for both Android phones.
    expect(captured.filter((request) => request.url === TOKEN_URI)).toHaveLength(1);
    expect(captured.filter((request) => request.url === FCM_SEND)).toHaveLength(2);
  });

  it('answers `noToken` for a device that never sent one, sending nothing and costing no turn', async () => {
    const marta = await phone();
    const captured = providers();
    const environment = await pushEnv();
    for (let i = 0; i < 2; i += 1) {
      const result = await pushTest(marta, environment);
      expectStatus(result, 202);
      expect(Result.parse(result.body)).toEqual({ outcome: 'noToken' });
    }
    expect(toProviders(captured)).toEqual([]);
  });

  it('answers `notConfigured` when this API can’t push to the device’s provider', async () => {
    const pau = await phone();
    await register(pau, { provider: 'apns', token: '0a1b'.repeat(16) });
    const captured = providers();
    // The shared test env has APNs and FCM `disabled`; this one has only FCM.
    for (const environment of [env, await pushEnv('fcm')]) {
      const result = await pushTest(pau, environment);
      expectStatus(result, 202);
      expect(Result.parse(result.body)).toEqual({ outcome: 'notConfigured', provider: 'apns' });
    }
    expect(toProviders(captured)).toEqual([]);
    expect(await tokenRow(pau.deviceId)).not.toBeNull();
  });

  it('deletes a token Apple or Google calls dead, as the outbox does, and says so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const iphone = await phone();
    const droid = await phone();
    const apnsToken = '9f8e'.repeat(16);
    await register(iphone, { provider: 'apns', token: apnsToken });
    await register(droid, { provider: 'fcm', token: `fcm-unregistered-${'z'.repeat(40)}` }, 'android');
    providers((request) => {
      if (request.url === PROD + apnsToken) return Response.json({ reason: 'Unregistered' }, { status: 410 });
      if (request.url === FCM_SEND) {
        return Response.json(
          {
            error: {
              code: 404,
              status: 'NOT_FOUND',
              details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
            },
          },
          { status: 404 },
        );
      }
      return undefined;
    });
    const environment = await pushEnv();

    const apple = await pushTest(iphone, environment);
    expect(Result.parse(apple.body)).toEqual({ outcome: 'tokenGone', provider: 'apns' });
    const google = await pushTest(droid, environment);
    expect(Result.parse(google.body)).toEqual({ outcome: 'tokenGone', provider: 'fcm' });
    expect(await tokenRow(iphone.deviceId)).toBeNull();
    expect(await tokenRow(droid.deviceId)).toBeNull();
  });

  it('keeps the token when the push fails for another reason, and notes the APNs host that took it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const busy = await phone();
    const sandboxed = await phone();
    const busyToken = '1234'.repeat(16);
    const sandboxToken = '5678'.repeat(16);
    await register(busy, { provider: 'apns', token: busyToken });
    await register(sandboxed, { provider: 'apns', token: sandboxToken, apnsEnvironment: 'production' });
    const captured = providers((request) => {
      if (request.url === PROD + busyToken) return Response.json({ reason: 'ServiceUnavailable' }, { status: 503 });
      if (request.url === PROD + sandboxToken) return Response.json({ reason: 'BadDeviceToken' }, { status: 400 });
      return undefined;
    });
    const environment = await pushEnv();

    expect(Result.parse((await pushTest(busy, environment)).body)).toEqual({ outcome: 'failed', provider: 'apns' });
    expect(await tokenRow(busy.deviceId)).toEqual({ token: busyToken, apns_environment: 'production' });
    // A development build's token registered as production's: the sandbox takes it, and the row says so now.
    expect(Result.parse((await pushTest(sandboxed, environment)).body)).toEqual({ outcome: 'sent', provider: 'apns' });
    expect(captured.map((request) => request.url).slice(-2)).toEqual([PROD + sandboxToken, SANDBOX + sandboxToken]);
    expect(await tokenRow(sandboxed.deviceId)).toEqual({ token: sandboxToken, apns_environment: 'development' });
  });

  it('needs an Idempotency-Key and a member', async () => {
    const pau = await phone();
    const captured = providers();
    expectProblem(await pushTest(pau, env, null), 400, 'idempotencyKeyMissing');
    const anonymous = await call('/me/push-test', { method: 'POST', headers: { 'idempotency-key': idempotencyKey() } });
    expectProblem(anonymous, 401, 'unauthorized');
    expect(toProviders(captured)).toEqual([]);
  });
});
