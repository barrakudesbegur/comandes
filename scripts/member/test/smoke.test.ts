import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildManifest, rollBackToEmbeddedDirective, serializeManifest, signBody } from '../lib/manifest.ts';
import { buildMultipart } from '../lib/multipart.ts';
import { makePatch, patchTools } from '../lib/patches.ts';
import { Scratch } from '../lib/secrets.ts';
import { phoneHeaders, SMOKE_CLIENT_ID, smokeTestDirective, smokeTestUpdate } from '../lib/smoke.ts';
import { UpdatesClient } from '../lib/worker.ts';
import { fakeFetch, makeSigningFixture, type RecordedRequest, type SigningFixture } from './fixtures.ts';

const ORIGIN = 'https://comandes-updates-staging.barrakudesbegur.org';
const RUNTIME = '42abdd1d552fb619c16879dfc328ce0a68264438';
const KEY_ID = 'preview-2026';
const BASE_ID = '1b7a2c9e-0000-4c43-9a51-7cbd5a1e2f10';
const OLD_BUNDLE = Buffer.from('var a = 1; '.repeat(200));
const NEW_BUNDLE = Buffer.from(`${'var a = 1; '.repeat(199)}var a = 2; `);

let fixture: SigningFixture;
let scratch: Scratch;

beforeAll(() => {
  fixture = makeSigningFixture();
  scratch = new Scratch('comandes-test-');
});

afterAll(() => {
  scratch.dispose();
});

function published() {
  const { manifest, files } = buildManifest({
    id: '0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10',
    createdAt: new Date('2026-12-05T12:00:00.000Z'),
    runtimeVersion: RUNTIME,
    workerOrigin: ORIGIN,
    launch: NEW_BUNDLE,
    assets: [{ bytes: Buffer.from('png'), ext: 'png' }],
    expoClient: { name: 'Comandes prova' },
  });
  const body = serializeManifest(manifest);
  return { manifest, files, body, signature: signBody(body, fixture.privateKey, KEY_ID) };
}

/** A Worker that serves one update the way the spec says, with `tamper` to break one thing. */
function fakeWorker(update: ReturnType<typeof published>, options: { tamper?: 'body' | 'signature' | 'asset' } = {}) {
  const tools = patchTools();
  const patch = tools === undefined ? undefined : makePatch(tools, scratch, OLD_BUNDLE, NEW_BUNDLE, 'fake');
  return fakeFetch((request: RecordedRequest) => {
    const path = request.url.slice(ORIGIN.length);
    if (path === '/manifest') {
      const body = options.tamper === 'body' ? update.body.replace('Comandes prova', 'Comandes provb') : update.body;
      const signature = options.tamper === 'signature' ? signBody('{}', fixture.privateKey, KEY_ID) : update.signature;
      const multipart = buildMultipart('xyz', [
        { name: 'manifest', headers: { 'content-type': 'application/json', 'expo-signature': signature }, body },
        { name: 'extensions', headers: { 'content-type': 'application/json' }, body: '{"assetRequestHeaders":{}}' },
      ]);
      return new Response(new Uint8Array(multipart), {
        headers: {
          'content-type': 'multipart/mixed; boundary=xyz',
          'expo-protocol-version': '1',
          'expo-sfv-version': '0',
        },
      });
    }
    const file = update.files.find((candidate) => path === `/assets/${candidate.hash}`);
    if (file === undefined) return new Response(null, { status: 404 });
    if (request.headers['a-im'] === 'bsdiff' && patch !== undefined) {
      return new Response(new Uint8Array(patch), {
        status: 226,
        headers: { im: 'bsdiff', 'expo-base-update-id': BASE_ID },
      });
    }
    const bytes = options.tamper === 'asset' ? Buffer.from('other') : file.bytes;
    return new Response(new Uint8Array(bytes), { headers: { 'content-type': file.contentType } });
  });
}

describe('phoneHeaders', () => {
  it('are expo-updates 58’s, with the smoke test’s fixed client id', () => {
    const headers = phoneHeaders({
      platform: 'android',
      runtime: RUNTIME,
      keyId: KEY_ID,
      currentUpdateId: BASE_ID,
      embeddedUpdateId: BASE_ID,
    });
    expect(headers).toMatchObject({
      'expo-protocol-version': '1',
      'expo-platform': 'android',
      'expo-runtime-version': RUNTIME,
      'expo-current-update-id': BASE_ID,
      'eas-client-id': SMOKE_CLIENT_ID,
      'expo-expect-signature': 'sig, keyid="preview-2026", alg="rsa-v1_5-sha256"',
    });
    expect(headers['accept']).toContain('multipart/mixed');
  });
});

describe('smokeTestUpdate', () => {
  const check = (update: ReturnType<typeof published>) => ({
    phone: { platform: 'ios' as const, runtime: RUNTIME, keyId: KEY_ID },
    certificatePem: fixture.certificatePem,
    manifestBody: update.body,
    scratch,
  });

  it('passes when the Worker serves the signed manifest and every asset', async () => {
    const update = published();
    const { fetch, requests } = fakeWorker(update);
    await smokeTestUpdate(new UpdatesClient(ORIGIN, undefined, fetch), check(update));
    expect(requests.map((request) => request.url.slice(ORIGIN.length))).toStrictEqual([
      '/manifest',
      ...update.files.map((file) => `/assets/${file.hash}`),
    ]);
  });

  it.skipIf(patchTools() === undefined)('applies the served patch from a base', async () => {
    const update = published();
    const tools = patchTools();
    const { fetch, requests } = fakeWorker(update);
    await smokeTestUpdate(new UpdatesClient(ORIGIN, undefined, fetch), {
      ...check(update),
      patchBase: { updateId: BASE_ID, launchAssetHash: 'x'.repeat(43), bytes: OLD_BUNDLE },
      ...(tools === undefined ? {} : { patchTools: tools }),
    });
    const last = requests.at(-1);
    expect(last?.headers['a-im']).toBe('bsdiff');
    expect(last?.headers['expo-current-update-id']).toBe(BASE_ID);
  });

  it('stops on a manifest other than the one signed', async () => {
    const update = published();
    const { fetch } = fakeWorker(update, { tamper: 'body' });
    await expect(smokeTestUpdate(new UpdatesClient(ORIGIN, undefined, fetch), check(update))).rejects.toThrow(
      /other than the one just signed/u,
    );
  });

  it('stops on a signature the certificate refuses', async () => {
    const update = published();
    const { fetch } = fakeWorker(update, { tamper: 'signature' });
    await expect(smokeTestUpdate(new UpdatesClient(ORIGIN, undefined, fetch), check(update))).rejects.toThrow(
      /signature fails/u,
    );
  });

  it('stops on an asset with other bytes than its hash', async () => {
    const update = published();
    const { fetch } = fakeWorker(update, { tamper: 'asset' });
    await expect(smokeTestUpdate(new UpdatesClient(ORIGIN, undefined, fetch), check(update))).rejects.toThrow(
      /other bytes than its hash/u,
    );
  });
});

describe('smokeTestDirective', () => {
  it('checks the directive part and its signature', async () => {
    const directive = rollBackToEmbeddedDirective(new Date('2026-12-05T12:00:00.000Z'));
    const signature = signBody(directive, fixture.privateKey, KEY_ID);
    const { fetch } = fakeFetch(
      () =>
        new Response(
          new Uint8Array(
            buildMultipart('d', [{ name: 'directive', headers: { 'expo-signature': signature }, body: directive }]),
          ),
          {
            headers: {
              'content-type': 'multipart/mixed; boundary=d',
              'expo-protocol-version': '1',
              'expo-sfv-version': '0',
            },
          },
        ),
    );
    const client = new UpdatesClient(ORIGIN, undefined, fetch);
    const phone = { platform: 'ios' as const, runtime: RUNTIME, keyId: KEY_ID };
    await smokeTestDirective(client, phone, directive, fixture.certificatePem);
    await expect(smokeTestDirective(client, phone, `${directive} `, fixture.certificatePem)).rejects.toThrow(
      /other than the one just signed/u,
    );
  });
});
