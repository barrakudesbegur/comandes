import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ClientRow, type Platform } from '../src/records.ts';
import {
  call,
  errorCode,
  makeUpdate,
  parseMultipart,
  partName,
  phoneHeaders,
  pointTo,
  publish,
  putJson,
  signer,
  unique,
  verifies,
} from './fixtures.ts';

const PROTOCOL = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  'cache-control': 'private, max-age=0',
};

function protocolHeaders(response: Response): Record<string, string | null> {
  return Object.fromEntries(Object.keys(PROTOCOL).map((name) => [name, response.headers.get(name)]));
}

function askForManifest(platform: Platform, runtime: string, extra: Record<string, string> = {}): Promise<Response> {
  return call('/manifest', { headers: phoneHeaders(platform, runtime, extra) });
}

/** What a phone sees of a response: status, protocol headers, content type and body. */
async function seen(response: Response): Promise<Record<string, unknown>> {
  return {
    status: response.status,
    ...protocolHeaders(response),
    'content-type': response.headers.get('content-type'),
    body: await response.text(),
  };
}

/** The spec's empty response: 204, the protocol headers, no content. */
const NO_UPDATE = { status: 204, ...PROTOCOL, 'content-type': null, body: '' };

async function published(
  platform: Platform = 'ios',
): Promise<{ runtime: string; record: Awaited<ReturnType<typeof makeUpdate>>['record'] }> {
  const runtime = unique('rt');
  const update = await makeUpdate(platform, runtime);
  expect((await publish(update)).status).toBe(201);
  expect((await pointTo(platform, runtime, update.record.id)).status).toBe(201);
  return { runtime, record: update.record };
}

describe('GET /manifest', () => {
  it('answers 204 with the protocol headers when nothing is published for the runtime', async () => {
    expect(await seen(await askForManifest('ios', unique('rt')))).toEqual(NO_UPDATE);
  });

  it('answers 204 when the phone already runs the pointed update', async () => {
    const { runtime, record } = await published('android');
    expect(await seen(await askForManifest('android', runtime, { 'expo-current-update-id': record.id }))).toEqual(
      NO_UPDATE,
    );
    // iOS-style upper case is the same id.
    expect(
      await seen(await askForManifest('android', runtime, { 'expo-current-update-id': record.id.toUpperCase() })),
    ).toEqual(NO_UPDATE);
  });

  it('serves the stored manifest byte for byte in a signed multipart response', async () => {
    const { runtime, record } = await published('ios');
    const response = await askForManifest('ios', runtime, {
      'expo-current-update-id': crypto.randomUUID(),
      'expo-embedded-update-id': crypto.randomUUID(),
    });
    expect(response.status).toBe(200);
    expect(protocolHeaders(response)).toEqual(PROTOCOL);

    const body = new Uint8Array(await response.arrayBuffer());
    const parts = parseMultipart(response.headers.get('content-type'), body);
    expect(parts.map(partName)).toEqual(['manifest', 'extensions']);

    const [manifest, extensions] = parts;
    expect(manifest?.headers).toEqual({
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'form-data; name="manifest"',
      'expo-signature': record.signature,
    });
    const manifestBytes = new Uint8Array(manifest?.body ?? []);
    expect(manifestBytes).toEqual(new TextEncoder().encode(record.manifest));
    expect(await verifies(signer, record.signature, manifestBytes)).toBe(true);

    expect(extensions?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(new TextDecoder().decode(extensions?.body))).toEqual({ assetRequestHeaders: {} });
  });

  it('serves the newest pointer: a republished update replaces the old one', async () => {
    const { runtime, record: first } = await published('ios');
    const second = await makeUpdate('ios', runtime);
    await publish(second);
    await pointTo('ios', runtime, second.record.id);
    const response = await askForManifest('ios', runtime, { 'expo-current-update-id': first.id });
    const [manifest] = parseMultipart(
      response.headers.get('content-type'),
      new Uint8Array(await response.arrayBuffer()),
    );
    expect(new TextDecoder().decode(manifest?.body)).toBe(second.record.manifest);
  });

  it('keeps runtimes and platforms apart', async () => {
    const { runtime } = await published('ios');
    expect(await seen(await askForManifest('android', runtime))).toEqual(NO_UPDATE);
    expect(await seen(await askForManifest('ios', `${runtime}-other`))).toEqual(NO_UPDATE);
  });

  describe('rollBackToEmbedded', () => {
    const directive = JSON.stringify({
      type: 'rollBackToEmbedded',
      parameters: { commitTime: '2026-12-05T12:00:00.000Z' },
    });

    async function rolledBack(): Promise<string> {
      const runtime = unique('rt');
      const response = await putJson(`/admin/pointers/android/${runtime}`, {
        kind: 'rollBackToEmbedded',
        directive,
        signature: await signer.sign(directive),
      });
      expect(response.status).toBe(201);
      return runtime;
    }

    it('serves the signed directive', async () => {
      const runtime = await rolledBack();
      const response = await askForManifest('android', runtime, {
        'expo-current-update-id': crypto.randomUUID(),
        'expo-embedded-update-id': crypto.randomUUID(),
      });
      expect(response.status).toBe(200);
      expect(protocolHeaders(response)).toEqual(PROTOCOL);
      const parts = parseMultipart(response.headers.get('content-type'), new Uint8Array(await response.arrayBuffer()));
      expect(parts.map(partName)).toEqual(['directive']);
      const signature = parts[0]?.headers['expo-signature'] ?? '';
      const bytes = new Uint8Array(parts[0]?.body ?? []);
      expect(new TextDecoder().decode(bytes)).toBe(directive);
      expect(await verifies(signer, signature, bytes)).toBe(true);
    });

    it('serves it to a phone that doesn’t say what it embeds', async () => {
      const runtime = await rolledBack();
      const response = await askForManifest('android', runtime, { 'expo-current-update-id': crypto.randomUUID() });
      expect(response.status).toBe(200);
    });

    it('answers 204 to a phone already on its embedded update', async () => {
      const runtime = await rolledBack();
      const embedded = crypto.randomUUID();
      expect(
        await seen(
          await askForManifest('android', runtime, {
            'expo-current-update-id': embedded,
            'expo-embedded-update-id': embedded.toUpperCase(),
          }),
        ),
      ).toEqual(NO_UPDATE);
    });
  });

  describe('bad headers', () => {
    const cases: [string, Record<string, string | null>][] = [
      ['no protocol version', { 'expo-protocol-version': null }],
      ['protocol version 0', { 'expo-protocol-version': '0' }],
      ['an unknown platform', { 'expo-platform': 'web' }],
      ['no runtime version', { 'expo-runtime-version': null }],
      ['a runtime version that isn’t path-safe', { 'expo-runtime-version': '../pointers' }],
      ['a current update id that isn’t a UUID', { 'expo-current-update-id': 'latest' }],
      ['an embedded update id that isn’t a UUID', { 'expo-embedded-update-id': '1' }],
      ['a client id that isn’t a UUID', { 'eas-client-id': 'phone' }],
      ['failed ids that aren’t an RFC 8941 list', { 'expo-recent-failed-update-ids': 'a, b' }],
    ];
    for (const [label, change] of cases) {
      it(`answers 400 to ${label}`, async () => {
        const headers = new Headers(phoneHeaders('ios', 'rt'));
        for (const [name, value] of Object.entries(change)) {
          if (value === null) headers.delete(name);
          else headers.set(name, value);
        }
        const response = await call('/manifest', { headers });
        expect(response.status).toBe(400);
        expect(response.headers.get('content-type')).toContain('application/json');
        expect(await errorCode(response)).toBe('badHeaders');
      });
    }
  });

  it('answers only GET', async () => {
    const response = await call('/manifest', { method: 'POST', headers: phoneHeaders('ios', 'rt') });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
  });

  it('fails loudly when a pointer names an update that isn’t there', async () => {
    const runtime = unique('rt');
    await env.UPDATES.put(
      `pointers/ios/${runtime}.json`,
      JSON.stringify({ kind: 'update', updateId: crypto.randomUUID() }),
    );
    const response = await askForManifest('ios', runtime);
    expect(response.status).toBe(500);
    expect(await errorCode(response)).toBe('missingUpdate');
  });
});

describe('the phones’ log', () => {
  interface Row {
    client_id: string;
    platform: string;
    runtime_version: string;
    current_update_id: string | null;
    embedded_update_id: string | null;
    recent_failed_update_ids: string;
    last_seen: string;
  }

  function row(clientId: string): Promise<Row | null> {
    return env.DB.prepare('SELECT * FROM clients WHERE client_id = ?1').bind(clientId).first<Row>();
  }

  it('records each phone’s check, keyed by EAS-Client-ID, and updates it on the next', async () => {
    const runtime = unique('rt');
    const clientId = crypto.randomUUID();
    const current = crypto.randomUUID();
    const embedded = crypto.randomUUID();
    const failed = [crypto.randomUUID(), crypto.randomUUID()];
    const before = new Date().toISOString();
    await askForManifest('ios', runtime, {
      'eas-client-id': clientId.toUpperCase(),
      'expo-current-update-id': current,
      'expo-embedded-update-id': embedded,
      'expo-recent-failed-update-ids': failed.map((id) => `"${id}"`).join(', '),
    });
    const first = await row(clientId);
    expect(first).toMatchObject({
      client_id: clientId,
      platform: 'ios',
      runtime_version: runtime,
      current_update_id: current,
      embedded_update_id: embedded,
      recent_failed_update_ids: JSON.stringify(failed),
    });
    expect((first?.last_seen ?? '') >= before).toBe(true);

    const next = crypto.randomUUID();
    await askForManifest('ios', runtime, { 'eas-client-id': clientId, 'expo-current-update-id': next });
    expect(await row(clientId)).toMatchObject({
      current_update_id: next,
      embedded_update_id: null,
      recent_failed_update_ids: '[]',
    });
    const { count } = (await env.DB.prepare('SELECT count(*) AS count FROM clients WHERE client_id = ?1')
      .bind(clientId)
      .first<{ count: number }>()) ?? { count: 0 };
    expect(count).toBe(1);
  });

  it('skips phones that don’t send EAS-Client-ID', async () => {
    const runtime = unique('rt');
    await askForManifest('android', runtime);
    const found = await env.DB.prepare('SELECT count(*) AS count FROM clients WHERE runtime_version = ?1')
      .bind(runtime)
      .first<{ count: number }>();
    expect(found?.count).toBe(0);
  });

  it('lists them for the release scripts, last seen first, filtered by platform and runtime', async () => {
    const runtime = unique('rt');
    const older = crypto.randomUUID();
    const newer = crypto.randomUUID();
    const android = crypto.randomUUID();
    await askForManifest('ios', runtime, { 'eas-client-id': older });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await askForManifest('ios', runtime, {
      'eas-client-id': newer,
      'expo-recent-failed-update-ids': `"${older}"`,
    });
    await askForManifest('android', runtime, { 'eas-client-id': android });

    const response = await call(`/admin/clients?platform=ios&runtime=${runtime}`);
    expect(response.status).toBe(200);
    const rows = z.array(ClientRow).parse(await response.json());
    expect(rows.map(({ lastSeen: _, ...rest }) => rest)).toEqual([
      {
        clientId: newer,
        platform: 'ios',
        runtimeVersion: runtime,
        currentUpdateId: null,
        embeddedUpdateId: null,
        recentFailedUpdateIds: [older],
      },
      {
        clientId: older,
        platform: 'ios',
        runtimeVersion: runtime,
        currentUpdateId: null,
        embeddedUpdateId: null,
        recentFailedUpdateIds: [],
      },
    ]);

    const all = z.array(ClientRow).parse(await (await call(`/admin/clients?runtime=${runtime}`)).json());
    expect(all.map((client) => client.clientId).sort()).toEqual([older, newer, android].sort());
    expect((await call('/admin/clients?platform=web')).status).toBe(400);
  });
});
