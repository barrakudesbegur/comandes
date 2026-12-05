import { createHash, generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  MAX_DEOBFUSCATION_BYTES,
  PlayClient,
  playAccessToken,
  serviceAccountAssertion,
  trackRelease,
  uploadToPlay,
} from '../lib/play.ts';
import type { ServiceAccount } from '../lib/secrets.ts';
import { fakeFetch, json, type RecordedRequest } from './fixtures.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT: ServiceAccount = {
  client_email: 'release@example.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  private_key_id: 'kid1',
  token_uri: 'https://oauth2.googleapis.com/token',
};
const PACKAGE = 'org.barrakudesbegur.comandes.preview';
const AAB = Buffer.from('aab bytes');
const AAB_SHA = createHash('sha256').update(AAB).digest('hex');

function decode(part: string | undefined): unknown {
  return JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8'));
}

describe('the service account', () => {
  it('signs an RS256 assertion for the androidpublisher scope', () => {
    const assertion = serviceAccountAssertion(ACCOUNT, new Date('2026-12-05T12:00:00Z'));
    const [head, body, signature] = assertion.split('.');
    expect(decode(head)).toStrictEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid1' });
    expect(decode(body)).toStrictEqual({
      iss: ACCOUNT.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: ACCOUNT.token_uri,
      iat: 1_796_472_000,
      exp: 1_796_475_600,
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${head ?? ''}.${body ?? ''}`),
        publicKey,
        Buffer.from(signature ?? '', 'base64url'),
      ),
    ).toBe(true);
  });

  it('trades it for an access token', async () => {
    const { fetch, requests } = fakeFetch(() => json({ access_token: 'ya29.token', expires_in: 3599 }));
    expect(await playAccessToken(ACCOUNT, fetch)).toBe('ya29.token');
    const form = new URLSearchParams(requests[0]?.body?.toString('utf8'));
    expect(requests[0]?.url).toBe(ACCOUNT.token_uri);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(form.get('assertion')?.split('.')).toHaveLength(3);
  });
});

describe('uploadToPlay', () => {
  function play(fail?: (request: RecordedRequest) => boolean) {
    return fakeFetch((request) => {
      if (fail?.(request) === true) return json({ error: { message: 'nope' } }, 403);
      if (request.url.endsWith('/edits') && request.method === 'POST') return json({ id: 'e1' });
      if (request.url.includes('/bundles?')) return json({ versionCode: 486_000, sha256: AAB_SHA, sha1: 'x' });
      return json({});
    });
  }
  const upload = {
    packageName: PACKAGE,
    track: 'internal' as const,
    versionCode: 486_000,
    aab: AAB,
    aabSha256Hex: AAB_SHA,
    mapping: Buffer.from('mapping'),
  };

  it('makes one edit: bundle, mapping, track, commit', async () => {
    const { fetch, requests } = play();
    await uploadToPlay(new PlayClient('ya29.token', fetch), upload);
    const api = 'https://androidpublisher.googleapis.com';
    expect(requests.map((request) => `${request.method} ${request.url.replace(api, '')}`)).toStrictEqual([
      `POST /androidpublisher/v3/applications/${PACKAGE}/edits`,
      `POST /upload/androidpublisher/v3/applications/${PACKAGE}/edits/e1/bundles?uploadType=media`,
      `POST /upload/androidpublisher/v3/applications/${PACKAGE}/edits/e1/apks/486000/deobfuscationFiles/proguard?uploadType=media`,
      `PUT /androidpublisher/v3/applications/${PACKAGE}/edits/e1/tracks/internal`,
      `POST /androidpublisher/v3/applications/${PACKAGE}/edits/e1:commit`,
    ]);
    expect(requests[1]?.headers['content-type']).toBe('application/octet-stream');
    expect(requests[1]?.body).toStrictEqual(AAB);
    expect(requests[2]?.body?.toString('utf8')).toBe('mapping');
    expect(JSON.parse(requests[3]?.body?.toString('utf8') ?? '')).toStrictEqual(trackRelease('internal', 486_000));
    expect(requests.every((request) => request.headers['authorization'] === 'Bearer ya29.token')).toBe(true);
  });

  it('releases to everyone on the track', () => {
    expect(trackRelease('production', 486_000)).toStrictEqual({
      track: 'production',
      releases: [{ versionCodes: ['486000'], status: 'completed' }],
    });
  });

  it('deletes the edit when a step fails', async () => {
    const { fetch, requests } = play((request) => request.url.includes('/tracks/'));
    await expect(uploadToPlay(new PlayClient('t', fetch), upload)).rejects.toThrow(/Play answered 403/u);
    expect(requests.at(-1)?.method).toBe('DELETE');
    expect(requests.at(-1)?.url).toMatch(/\/edits\/e1$/u);
  });

  it('goes on without the mapping when Play refuses it', async () => {
    const { fetch, requests } = play((request) => request.url.includes('/deobfuscationFiles/'));
    await uploadToPlay(new PlayClient('t', fetch), upload);
    expect(requests.map((request) => request.method)).toStrictEqual(['POST', 'POST', 'POST', 'PUT', 'POST']);
    expect(requests.at(-1)?.url).toMatch(/:commit$/u);
  });

  it('skips a mapping over the limit', async () => {
    const { fetch, requests } = play();
    await uploadToPlay(new PlayClient('t', fetch), { ...upload, maxMappingBytes: 3 });
    expect(requests.some((request) => request.url.includes('/deobfuscationFiles/'))).toBe(false);
    expect(requests.at(-1)?.url).toMatch(/:commit$/u);
  });

  it('takes the API’s own limit by default', () => {
    expect(MAX_DEOBFUSCATION_BYTES).toBe(2_097_152_000);
  });

  it('refuses a bundle Play read differently', async () => {
    const { fetch, requests } = play();
    await expect(uploadToPlay(new PlayClient('t', fetch), { ...upload, versionCode: 1 })).rejects.toThrow(
      /versionCode 486000, not 1/u,
    );
    expect(requests.at(-1)?.method).toBe('DELETE');
  });
});
