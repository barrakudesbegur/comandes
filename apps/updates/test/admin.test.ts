import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import worker from '../src/index.ts';
import { EmbeddedRecord, Pointer, UpdateRecord } from '../src/records.ts';
import {
  call,
  errorCode,
  makeAsset,
  makeSigner,
  makeUpdate,
  type ManifestShape,
  ORIGIN,
  phoneHeaders,
  pointTo,
  publish,
  putJson,
  recordEmbedded,
  signer,
  unique,
  uploadAsset,
} from './fixtures.ts';

function updatePath(record: UpdateRecord): string {
  return `/admin/updates/${record.platform}/${record.runtimeVersion}/${record.id}`;
}

describe('admin auth', () => {
  it('refuses every admin call without the publish token, before anything else', async () => {
    for (const authorization of [undefined, 'Bearer wrong-token-0123456789abcdef0123456789', 'Basic x', 'Bearer']) {
      for (const path of ['/admin/clients', '/admin/pointers/ios/rt', '/admin/nothing-here']) {
        const response = await call(path, {
          token: null,
          ...(authorization === undefined ? {} : { headers: { authorization } }),
        });
        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
        expect(await errorCode(response)).toBe('unauthorized');
      }
    }
  });

  it('fails closed with 503 until the publish token is set, and still serves phones', async () => {
    const { PUBLISH_TOKEN: token, ...unset } = env;
    const presented = { authorization: `Bearer ${token ?? ''}` };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const withoutToken of [unset, { ...unset, PUBLISH_TOKEN: '' }, { ...unset, PUBLISH_TOKEN: 'too-short' }]) {
      for (const [path, method] of [
        ['/admin/clients', 'GET'],
        ['/admin/pointers/ios/rt', 'PUT'],
        ['/admin/nothing-here', 'GET'],
      ] as const) {
        const response = await worker.fetch(
          new Request(`${ORIGIN}${path}`, { method, headers: presented }),
          withoutToken,
          createExecutionContext(),
        );
        expect(response.status).toBe(503);
        expect(await errorCode(response)).toBe('publishingDisabled');
      }
    }
    // Logged once per isolate, not per call (an earlier test in this isolate may have logged it already).
    expect(errors.mock.calls.length).toBeLessThanOrEqual(1);
    errors.mockRestore();

    const runtime = unique('rt');
    const asset = await makeAsset();
    await uploadAsset(asset);
    const phone = async (path: string, headers: HeadersInit = {}): Promise<number> =>
      (await worker.fetch(new Request(`${ORIGIN}${path}`, { headers }), unset, createExecutionContext())).status;
    expect(await phone('/manifest', phoneHeaders('ios', runtime))).toBe(204);
    expect(await phone(`/assets/${asset.hash}`)).toBe(200);
  });

  it('answers 404 and 405 to a caller with the token', async () => {
    expect((await call('/admin/nothing-here')).status).toBe(404);
    expect((await call('/admin/clients/extra')).status).toBe(404);
    const wrongMethod = await call('/admin/clients', { method: 'DELETE' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('GET');
    expect((await call('/nothing-here')).status).toBe(404);
  });
});

describe('PUT /admin/updates/:platform/:runtime/:id', () => {
  it('stores a signed update whose assets are uploaded, and its launch index', async () => {
    const update = await makeUpdate('ios', unique('rt'));
    const response = await publish(update);
    expect(response.status).toBe(201);
    const { record } = update;
    const key = `updates/ios/${record.runtimeVersion}/${record.id}.json`;
    expect(await response.json()).toEqual({ key });
    expect(await (await env.UPDATES.get(key))?.json()).toEqual(record);
    expect(await (await env.UPDATES.get(`launch/${record.id}.json`))?.json()).toEqual({
      launchAssetHash: record.launchAssetHash,
    });
  });

  it('is idempotent, but an id never gets another manifest', async () => {
    const runtime = unique('rt');
    const update = await makeUpdate('android', runtime);
    expect((await publish(update)).status).toBe(201);
    expect((await putJson(updatePath(update.record), { ...update.record, message: 'retried' })).status).toBe(200);

    const other = await makeUpdate('android', runtime, signer, { id: update.record.id });
    const response = await publish(other);
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe('updateExists');
  });

  it('refuses a manifest not signed by the environment’s key', async () => {
    const runtime = unique('rt');
    const stranger = await makeUpdate('ios', runtime, await makeSigner());
    const wrongKey = await publish(stranger);
    expect(wrongKey.status).toBe(400);
    expect(await errorCode(wrongKey)).toBe('badSignature');

    const otherKeyId = await makeUpdate('ios', runtime, await makeSigner('production-2026'));
    const wrongKeyId = await publish(otherKeyId);
    expect(wrongKeyId.status).toBe(400);
    expect(await errorCode(wrongKeyId)).toBe('wrongKeyId');

    const genuine = await makeUpdate('ios', runtime);
    const tampered = genuine.record.manifest.replace('"comandes"', '"evil"');
    expect(tampered).not.toBe(genuine.record.manifest);
    const response = await putJson(updatePath(genuine.record), { ...genuine.record, manifest: tampered });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('badSignature');
    expect(await env.UPDATES.head(`updates/ios/${runtime}/${genuine.record.id}.json`)).toBeNull();
  });

  it('refuses an update whose assets aren’t all uploaded', async () => {
    const update = await makeUpdate('ios', unique('rt'));
    await uploadAsset(update.launch);
    const response = await putJson(updatePath(update.record), update.record);
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe('missingAssets');
  });

  it('refuses a record that doesn’t match its path or its manifest', async () => {
    const runtime = unique('rt');
    const update = await makeUpdate('ios', runtime);
    await uploadAsset(update.launch);
    await uploadAsset(update.image);
    const { record } = update;

    const wrongPath = await putJson(`/admin/updates/android/${runtime}/${record.id}`, record);
    expect(await errorCode(wrongPath)).toBe('pathMismatch');

    const cases: [string, Partial<UpdateRecord>][] = [
      ['another launch asset', { launchAssetHash: update.image.hash }],
      ['an asset left out', { assetHashes: [update.launch.hash] }],
      ['an extra asset', { assetHashes: [update.launch.hash, update.image.hash, (await makeAsset()).hash] }],
    ];
    for (const [label, change] of cases) {
      const response = await putJson(updatePath(record), { ...record, ...change });
      expect({ label, status: response.status, error: await errorCode(response) }).toEqual({
        label,
        status: 400,
        error: 'manifestMismatch',
      });
    }

    const edits: [string, (manifest: ManifestShape) => void, string][] = [
      [
        'another id',
        (m) => {
          m.id = crypto.randomUUID();
        },
        'manifestMismatch',
      ],
      [
        'another runtime',
        (m) => {
          m.runtimeVersion = 'other';
        },
        'manifestMismatch',
      ],
      [
        'an asset served from elsewhere',
        (m) => {
          m.launchAsset = {
            hash: update.launch.hash,
            key: update.launch.hash,
            contentType: 'application/javascript',
            url: `https://elsewhere.test/assets/${update.launch.hash}`,
          };
        },
        'manifestMismatch',
      ],
      [
        'no extra.expoClient',
        (m) => {
          m.extra = {};
        },
        'badManifest',
      ],
      [
        'an asset without a hash',
        (m) => {
          m.assets = [{ key: 'a', contentType: 'image/png', url: `${ORIGIN}/assets/a` }];
        },
        'badManifest',
      ],
    ];
    for (const [label, edit, error] of edits) {
      const edited = await makeUpdate('ios', runtime, signer, {
        id: record.id,
        launch: update.launch,
        image: update.image,
        edit,
      });
      const response = await putJson(updatePath(record), edited.record);
      expect({ label, status: response.status, error: await errorCode(response) }).toEqual({
        label,
        status: 400,
        error,
      });
    }
    // Unedited, it goes in.
    expect((await putJson(updatePath(record), record)).status).toBe(201);
  });

  it('refuses what isn’t an update record', async () => {
    const runtime = unique('rt');
    const id = crypto.randomUUID();
    const notJson = await call(`/admin/updates/ios/${runtime}/${id}`, { method: 'PUT', body: '{' });
    expect(await errorCode(notJson)).toBe('badJson');
    const notRecord = await putJson(`/admin/updates/ios/${runtime}/${id}`, { id });
    expect(notRecord.status).toBe(400);
    expect(await errorCode(notRecord)).toBe('badRecord');
    const badId = await putJson(`/admin/updates/ios/${runtime}/latest`, {});
    expect(await errorCode(badId)).toBe('badPath');
  });
});

describe('GET /admin/updates/:platform/:runtime', () => {
  it('lists the records newest first, ten by default, up to fifty', async () => {
    const runtime = unique('rt');
    const times = ['2026-12-01T10:00:00.000Z', '2026-12-03T10:00:00.000Z', '2026-12-02T10:00:00.000Z'];
    const ids: string[] = [];
    for (const createdAt of times) {
      const update = await makeUpdate('ios', runtime, signer, { createdAt });
      ids.push(update.record.id);
      expect((await publish(update)).status).toBe(201);
    }
    const response = await call(`/admin/updates/ios/${runtime}`);
    expect(response.status).toBe(200);
    const records = z.array(UpdateRecord).parse(await response.json());
    expect(records.map((record) => record.id)).toEqual([ids[1], ids[2], ids[0]]);

    const limited = z.array(UpdateRecord).parse(await (await call(`/admin/updates/ios/${runtime}?limit=1`)).json());
    expect(limited.map((record) => record.id)).toEqual([ids[1]]);
    expect((await call(`/admin/updates/ios/${runtime}?limit=51`)).status).toBe(400);
    expect(await (await call(`/admin/updates/android/${runtime}`)).json()).toEqual([]);
  });
});

describe('PUT and GET /admin/embedded', () => {
  it('records a build’s embedded update once its launch asset is uploaded', async () => {
    const runtime = unique('rt');
    const launch = await makeAsset(unique('embedded'));
    const { response, record } = await recordEmbedded('android', runtime, launch);
    expect(response.status).toBe(201);
    expect(await (await env.UPDATES.get(`launch/${record.id}.json`))?.json()).toEqual({ launchAssetHash: launch.hash });
    expect((await putJson(`/admin/embedded/android/${runtime}/${record.id}`, record)).status).toBe(200);

    const listed = z.array(EmbeddedRecord).parse(await (await call(`/admin/embedded/android/${runtime}`)).json());
    expect(listed).toEqual([record]);
  });

  it('refuses an embedded update whose launch asset isn’t uploaded, or that changes launch asset', async () => {
    const runtime = unique('rt');
    const id = crypto.randomUUID();
    const launch = await makeAsset();
    const record = {
      id,
      platform: 'ios',
      runtimeVersion: runtime,
      launchAssetHash: launch.hash,
      buildNumber: 123,
      recordedAt: new Date().toISOString(),
    };
    const missing = await putJson(`/admin/embedded/ios/${runtime}/${id}`, record);
    expect(missing.status).toBe(409);
    expect(await errorCode(missing)).toBe('missingAssets');

    await uploadAsset(launch);
    expect((await putJson(`/admin/embedded/ios/${runtime}/${id}`, record)).status).toBe(201);
    const other = await makeAsset();
    await uploadAsset(other);
    const changed = await putJson(`/admin/embedded/ios/${runtime}/${id}`, { ...record, launchAssetHash: other.hash });
    expect(changed.status).toBe(409);
    expect(await errorCode(changed)).toBe('launchConflict');
  });
});

describe('PUT and GET /admin/pointers/:platform/:runtime', () => {
  it('points phones at a stored update, and reads it back', async () => {
    const runtime = unique('rt');
    expect((await call(`/admin/pointers/ios/${runtime}`)).status).toBe(404);
    const update = await makeUpdate('ios', runtime);
    await publish(update);
    expect((await pointTo('ios', runtime, update.record.id)).status).toBe(201);
    expect((await pointTo('ios', runtime, update.record.id)).status).toBe(200);
    const pointer = Pointer.parse(await (await call(`/admin/pointers/ios/${runtime}`)).json());
    expect(pointer).toEqual({ kind: 'update', updateId: update.record.id });
  });

  it('refuses a pointer to an update that isn’t stored for that platform and runtime', async () => {
    const runtime = unique('rt');
    const update = await makeUpdate('ios', runtime);
    await publish(update);
    for (const [platform, rt] of [
      ['android', runtime],
      ['ios', `${runtime}-other`],
    ] as const) {
      const response = await pointTo(platform, rt, update.record.id);
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('missingUpdate');
    }
  });

  it('accepts only a signed rollBackToEmbedded directive', async () => {
    const runtime = unique('rt');
    const directive = JSON.stringify({
      type: 'rollBackToEmbedded',
      parameters: { commitTime: '2026-12-05T12:00:00Z' },
    });
    const put = async (body: string, signature: string): Promise<Response> =>
      putJson(`/admin/pointers/ios/${runtime}`, { kind: 'rollBackToEmbedded', directive: body, signature });

    const unsigned = await put(directive, await (await makeSigner()).sign(directive));
    expect(await errorCode(unsigned)).toBe('badSignature');
    const notADirective = JSON.stringify({ type: 'noUpdateAvailable' });
    expect(await errorCode(await put(notADirective, await signer.sign(notADirective)))).toBe('badDirective');
    const noTime = JSON.stringify({ type: 'rollBackToEmbedded', parameters: {} });
    expect(await errorCode(await put(noTime, await signer.sign(noTime)))).toBe('badDirective');
    expect(await errorCode(await put('{]', await signer.sign('{]')))).toBe('badDirective');

    const response = await put(directive, await signer.sign(directive));
    expect(response.status).toBe(201);
    expect(await (await call(`/admin/pointers/ios/${runtime}`)).json()).toEqual({
      kind: 'rollBackToEmbedded',
      directive,
      signature: await signer.sign(directive),
    });
  });

  it('refuses what isn’t a pointer', async () => {
    const response = await putJson(`/admin/pointers/ios/${unique('rt')}`, { kind: 'latest' });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('badPointer');
    expect(await errorCode(await putJson('/admin/pointers/web/rt', { kind: 'latest' }))).toBe('badPath');
  });
});
