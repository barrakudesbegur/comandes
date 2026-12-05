import { describe, expect, it } from 'vitest';

import {
  ascii,
  type Asset,
  call,
  errorCode,
  makeAsset,
  makeUpdate,
  publish,
  recordEmbedded,
  unique,
  uploadAsset,
} from './fixtures.ts';

const IMMUTABLE = 'public, max-age=31536000, immutable';

/** A stand-in bsdiff patch: the Worker checks only the magic; the phone applies and hash-checks it. */
function patchBytes(): Uint8Array<ArrayBuffer> {
  return ascii(`BSDIFF40${unique('patch')}`);
}

function putPatch(from: Asset, to: Asset, body: Uint8Array<ArrayBuffer> = patchBytes()): Promise<Response> {
  return call(`/admin/patches/${from.hash}/${to.hash}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body,
  });
}

describe('PUT /admin/assets/:hash', () => {
  it('stores an asset under its SHA-256, once', async () => {
    const asset = await makeAsset();
    const first = await uploadAsset(asset);
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ key: `assets/${asset.hash}` });
    expect((await uploadAsset(asset)).status).toBe(200);
  });

  it('refuses bytes that don’t hash to the name', async () => {
    const asset = await makeAsset();
    const other = await makeAsset();
    const response = await call(`/admin/assets/${asset.hash}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/javascript' },
      body: other.bytes,
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('hashMismatch');
    expect((await call(`/assets/${asset.hash}`, { method: 'HEAD' })).status).toBe(404);
  });

  it('needs a content type and a hash-shaped name', async () => {
    const asset = await makeAsset();
    const untyped = await call(`/admin/assets/${asset.hash}`, { method: 'PUT', body: asset.bytes });
    expect(untyped.status).toBe(400);
    expect(await errorCode(untyped)).toBe('badContentType');
    const badName = await call('/admin/assets/not-a-hash', {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: asset.bytes,
    });
    expect(badName.status).toBe(400);
    expect(await errorCode(badName)).toBe('badPath');
  });
});

describe('GET and HEAD /assets/:hash', () => {
  it('serves the asset with its content type, immutable', async () => {
    const asset = await makeAsset(unique('png'), 'image/png');
    await uploadAsset(asset);
    const response = await call(`/assets/${asset.hash}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(response.headers.get('vary')).toBe('A-IM, Expo-Current-Update-ID');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(asset.bytes);
  });

  it('answers HEAD with the headers and the length, and no body', async () => {
    const asset = await makeAsset();
    await uploadAsset(asset);
    const response = await call(`/assets/${asset.hash}`, { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe(String(asset.bytes.length));
    expect(response.headers.get('content-type')).toBe('application/javascript');
    expect(await response.text()).toBe('');
  });

  it('answers 404, uncached, for an asset that isn’t there', async () => {
    const asset = await makeAsset();
    for (const method of ['GET', 'HEAD']) {
      const response = await call(`/assets/${asset.hash}`, { method });
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect((await call('/assets/not-a-hash')).status).toBe(404);
    expect((await call(`/assets/${asset.hash}`, { method: 'PUT', body: asset.bytes })).status).toBe(405);
  });
});

describe('PUT /admin/patches/:from/:to', () => {
  it('stores a bsdiff patch between two uploaded assets', async () => {
    const [from, to] = [await makeAsset(), await makeAsset()];
    await uploadAsset(from);
    await uploadAsset(to);
    const response = await putPatch(from, to);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ key: `patches/${from.hash}/${to.hash}` });
  });

  it('refuses what isn’t BSDIFF40, a patch to itself, and patches between missing assets', async () => {
    const [from, to] = [await makeAsset(), await makeAsset()];
    await uploadAsset(from);
    const missing = await putPatch(from, to);
    expect(missing.status).toBe(409);
    expect(await errorCode(missing)).toBe('missingAssets');

    await uploadAsset(to);
    const notBsdiff = await putPatch(from, to, ascii('ENDSLEY/BSDIFF43'));
    expect(notBsdiff.status).toBe(400);
    expect(await errorCode(notBsdiff)).toBe('notBsdiff');

    const toItself = await putPatch(from, from);
    expect(toItself.status).toBe(400);
    expect(await errorCode(toItself)).toBe('samePatchEnds');
  });
});

describe('patches for phones (A-IM: bsdiff)', () => {
  /** A phone running `current` (an update), and a newer update whose launch asset has a patch from it. */
  async function setUp(): Promise<{
    current: Awaited<ReturnType<typeof makeUpdate>>;
    next: Awaited<ReturnType<typeof makeUpdate>>;
    patch: Uint8Array<ArrayBuffer>;
  }> {
    const runtime = unique('rt');
    const current = await makeUpdate('ios', runtime);
    const next = await makeUpdate('ios', runtime);
    expect((await publish(current)).status).toBe(201);
    expect((await publish(next)).status).toBe(201);
    const patch = patchBytes();
    expect((await putPatch(current.launch, next.launch, patch)).status).toBe(201);
    return { current, next, patch };
  }

  function askForAsset(hash: string, headers: Record<string, string>): Promise<Response> {
    return call(`/assets/${hash}`, {
      headers: { accept: '*/*', 'expo-platform': 'ios', 'expo-protocol-version': '1', ...headers },
    });
  }

  it('answers 226 with the patch and the headers the client checks', async () => {
    const { current, next, patch } = await setUp();
    const response = await askForAsset(next.launch.hash, {
      'a-im': 'bsdiff',
      'expo-current-update-id': current.record.id.toUpperCase(),
      'expo-requested-update-id': next.record.id,
    });
    expect(response.status).toBe(226);
    expect(response.headers.get('im')).toBe('bsdiff');
    expect(response.headers.get('expo-base-update-id')).toBe(current.record.id);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(patch);
  });

  it('patches from the embedded update too', async () => {
    const runtime = unique('rt');
    const embeddedLaunch = await makeAsset(unique('embedded-bundle'));
    const { record: embedded } = await recordEmbedded('android', runtime, embeddedLaunch);
    const next = await makeUpdate('android', runtime);
    await publish(next);
    const patch = patchBytes();
    await putPatch(embeddedLaunch, next.launch, patch);
    const response = await askForAsset(next.launch.hash, { 'a-im': 'bsdiff', 'expo-current-update-id': embedded.id });
    expect(response.status).toBe(226);
    expect(response.headers.get('expo-base-update-id')).toBe(embedded.id);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(patch);
  });

  it('serves the full asset when the phone didn’t ask, runs something unknown, or there’s no patch', async () => {
    const { current, next } = await setUp();
    const full = async (response: Response): Promise<void> => {
      expect(response.status).toBe(200);
      expect(response.headers.get('im')).toBeNull();
      expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(next.launch.bytes);
    };
    await full(await askForAsset(next.launch.hash, { 'expo-current-update-id': current.record.id }));
    await full(
      await askForAsset(next.launch.hash, { 'a-im': 'bsdiff', 'expo-current-update-id': crypto.randomUUID() }),
    );
    await full(await askForAsset(next.launch.hash, { 'a-im': 'bsdiff' }));
    await full(await askForAsset(next.launch.hash, { 'a-im': 'bsdiff', 'expo-current-update-id': 'nonsense' }));
    // From the next update back to the current one: no patch stored that way.
    const back = await askForAsset(current.launch.hash, { 'a-im': 'bsdiff', 'expo-current-update-id': next.record.id });
    expect(back.status).toBe(200);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(current.launch.bytes);
  });

  it('never patches a HEAD', async () => {
    const { current, next } = await setUp();
    const response = await call(`/assets/${next.launch.hash}`, {
      method: 'HEAD',
      headers: { 'a-im': 'bsdiff', 'expo-current-update-id': current.record.id },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('im')).toBeNull();
  });
});
