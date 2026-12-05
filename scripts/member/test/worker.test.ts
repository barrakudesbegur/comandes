import { describe, expect, it } from 'vitest';

import type { EmbeddedRecord, UpdateRecord } from '../../../apps/updates/src/records.ts';
import { ReleaseError } from '../lib/config.ts';
import { sha256Base64Url } from '../lib/manifest.ts';
import { UpdatesClient } from '../lib/worker.ts';
import { fakeFetch, json } from './fixtures.ts';

const ORIGIN = 'https://comandes-updates-staging.barrakudesbegur.org';
const TOKEN = 'a'.repeat(64);
const RUNTIME = '42abdd1d552fb619c16879dfc328ce0a68264438';
const HASH = sha256Base64Url(Buffer.from('bundle'));

function record(id: string, createdAt: string): UpdateRecord {
  return {
    id,
    platform: 'ios',
    runtimeVersion: RUNTIME,
    createdAt,
    manifest: '{}',
    signature: 'sig="YQ==", keyid="preview-2026"',
    launchAssetHash: HASH,
    assetHashes: [HASH],
    message: 'm',
  };
}

describe('UpdatesClient', () => {
  it('uploads an asset with its content type and the publish token', async () => {
    const { fetch, requests } = fakeFetch(() => json({ key: `assets/${HASH}` }, 201));
    await new UpdatesClient(ORIGIN, TOKEN, fetch).putAsset(HASH, Buffer.from('bundle'), 'application/javascript');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('PUT');
    expect(requests[0]?.url).toBe(`${ORIGIN}/admin/assets/${HASH}`);
    expect(requests[0]?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(requests[0]?.headers['content-type']).toBe('application/javascript');
    expect(requests[0]?.body?.toString('utf8')).toBe('bundle');
  });

  it('asks for assets without the token, as phones do', async () => {
    const { fetch, requests } = fakeFetch(
      (request) => new Response(null, { status: request.url.endsWith(HASH) ? 200 : 404 }),
    );
    const client = new UpdatesClient(ORIGIN, TOKEN, fetch);
    expect(await client.hasAsset(HASH)).toBe(true);
    expect(await client.hasAsset(sha256Base64Url(Buffer.from('other')))).toBe(false);
    expect(requests[0]?.method).toBe('HEAD');
    expect(requests[0]?.headers['authorization']).toBeUndefined();
  });

  it('checks a downloaded asset against its hash', async () => {
    const { fetch } = fakeFetch(() => new Response('tampered'));
    await expect(new UpdatesClient(ORIGIN, TOKEN, fetch).getAsset(HASH)).rejects.toThrow(/served other bytes/u);
  });

  it('stores records, patches and the pointer at their paths', async () => {
    const { fetch, requests } = fakeFetch(() => json({ key: 'k' }, 201));
    const client = new UpdatesClient(ORIGIN, TOKEN, fetch);
    const id = '0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10';
    await client.putUpdate(record(id, '2026-12-05T12:00:00.000Z'));
    const embedded: EmbeddedRecord = {
      id,
      platform: 'android',
      runtimeVersion: RUNTIME,
      launchAssetHash: HASH,
      buildNumber: 486_000,
      recordedAt: '2026-12-05T12:00:00.000Z',
    };
    await client.putEmbedded(embedded);
    await client.putPatch(HASH, sha256Base64Url(Buffer.from('new')), Buffer.from('BSDIFF40'));
    await client.putPointer('ios', RUNTIME, { kind: 'update', updateId: id });
    expect(requests.map((request) => `${request.method} ${request.url.slice(ORIGIN.length)}`)).toStrictEqual([
      `PUT /admin/updates/ios/${RUNTIME}/${id}`,
      `PUT /admin/embedded/android/${RUNTIME}/${id}`,
      `PUT /admin/patches/${HASH}/${sha256Base64Url(Buffer.from('new'))}`,
      `PUT /admin/pointers/ios/${RUNTIME}`,
    ]);
    expect(requests[0]?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(requests[3]?.body?.toString('utf8') ?? '')).toStrictEqual({ kind: 'update', updateId: id });
    expect(requests[2]?.headers['content-type']).toBe('application/octet-stream');
  });

  it('refuses to send a record the Worker would refuse', async () => {
    const { fetch, requests } = fakeFetch(() => json({}));
    const bad = { ...record('0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10', 'yesterday') };
    await expect(new UpdatesClient(ORIGIN, TOKEN, fetch).putUpdate(bad)).rejects.toThrow(/datetime|createdAt/iu);
    expect(requests).toHaveLength(0);
  });

  it('lists updates newest first, bare or wrapped', async () => {
    const older = record('0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10', '2026-12-05T10:00:00.000Z');
    const newer = record('1b6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10', '2026-12-05T11:00:00.000Z');
    const bare = fakeFetch(() => json([older, newer]));
    expect(
      (await new UpdatesClient(ORIGIN, TOKEN, bare.fetch).listUpdates('ios', RUNTIME)).map((r) => r.id),
    ).toStrictEqual([newer.id, older.id]);
    const wrapped = fakeFetch(() => json({ updates: [older] }));
    expect(await new UpdatesClient(ORIGIN, TOKEN, wrapped.fetch).listUpdates('ios', RUNTIME)).toHaveLength(1);
    const wrong = fakeFetch(() => json({ nope: true }));
    await expect(new UpdatesClient(ORIGIN, TOKEN, wrong.fetch).listUpdates('ios', RUNTIME)).rejects.toThrow(
      ReleaseError,
    );
  });

  it('reads a missing pointer or embedded list as none', async () => {
    const { fetch } = fakeFetch(() => json({ error: 'notFound' }, 404));
    const client = new UpdatesClient(ORIGIN, TOKEN, fetch);
    expect(await client.getPointer('ios', RUNTIME)).toBeUndefined();
    expect(await client.listEmbedded('ios', RUNTIME)).toBeUndefined();
  });

  it('reports the Worker’s error, never the token', async () => {
    const { fetch } = fakeFetch(() => json({ error: 'badSignature', detail: 'no' }, 400));
    const failure = new UpdatesClient(ORIGIN, TOKEN, fetch).putPointer('ios', RUNTIME, {
      kind: 'update',
      updateId: '0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10',
    });
    await expect(failure).rejects.toThrow(/answered 400.*badSignature/u);
    await expect(failure).rejects.not.toThrow(new RegExp(TOKEN, 'u'));
  });

  it('needs the token for admin calls', async () => {
    const { fetch } = fakeFetch(() => json([]));
    await expect(new UpdatesClient(ORIGIN, undefined, fetch).listClients()).rejects.toThrow(/publish token/u);
  });
});
