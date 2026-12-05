import { generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  addToGroupRequest,
  altoolArgs,
  AscClient,
  ascToken,
  betaReviewRequest,
  buildQuery,
  distribute,
  parseAltool,
} from '../lib/asc.ts';
import type { AscKey } from '../lib/secrets.ts';
import { fakeFetch, json } from './fixtures.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEY: AscKey = {
  keyId: 'TESTKEY123',
  issuerId: '00000000-0000-0000-0000-000000000000',
  privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  p8Path: '/tmp/AuthKey_TESTKEY123.p8',
};

function decode(part: string | undefined): unknown {
  return JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8'));
}

describe('ascToken', () => {
  it('is an ES256 JWT for App Store Connect, valid 20 minutes', () => {
    const token = ascToken(KEY, new Date('2026-12-05T12:00:00Z'));
    const [head, body, signature] = token.split('.');
    expect(decode(head)).toStrictEqual({ alg: 'ES256', kid: 'TESTKEY123', typ: 'JWT' });
    expect(decode(body)).toStrictEqual({
      iss: KEY.issuerId,
      iat: 1_796_472_000,
      exp: 1_796_473_200,
      aud: 'appstoreconnect-v1',
    });
    const ok = verify(
      'sha256',
      Buffer.from(`${head ?? ''}.${body ?? ''}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature ?? '', 'base64url'),
    );
    expect(ok).toBe(true);
  });
});

describe('altool', () => {
  it('uploads with the API key and JSON output', () => {
    expect(altoolArgs('/out/Comandes.ipa', KEY)).toStrictEqual([
      'altool',
      '--upload-package',
      '/out/Comandes.ipa',
      '--api-key',
      'TESTKEY123',
      '--api-issuer',
      KEY.issuerId,
      '--p8-file-path',
      '/tmp/AuthKey_TESTKEY123.p8',
      '--wait',
      '--output-format',
      'json',
    ]);
  });

  it('reads a success', () => {
    const result = parseAltool(
      'Some warning line\n{"os-version":"27.0","success-message":"No errors uploading \'Comandes.ipa\'","details":{"delivery-uuid":"abc-123"}}\n',
    );
    expect(result).toStrictEqual({ ok: true, errors: [], deliveryId: 'abc-123' });
  });

  it('reads product errors as a failure, even after exit 0', () => {
    const result = parseAltool(
      '{"tool-version":"27","product-errors":[{"code":409,"message":"The bundle version must be higher than the previously uploaded version."}]}',
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toStrictEqual([
      'The bundle version must be higher than the previously uploaded version. (409)',
    ]);
  });

  it('treats no JSON, or JSON without a success, as a failure', () => {
    expect(parseAltool('*** Error: something').ok).toBe(false);
    expect(parseAltool('{"tool-version":"27"}').ok).toBe(false);
    expect(parseAltool('{not json}').ok).toBe(false);
  });
});

describe('the App Store Connect API', () => {
  it('finds a build by app and build number', () => {
    expect(buildQuery('6841124800', 486_000)).toBe(
      '/v1/builds?filter%5Bapp%5D=6841124800&filter%5Bversion%5D=486000&fields%5Bbuilds%5D=version%2CprocessingState&limit=1',
    );
  });

  it('shapes the group and review requests', () => {
    expect(addToGroupRequest('b1')).toStrictEqual({ data: [{ type: 'builds', id: 'b1' }] });
    expect(betaReviewRequest('b1')).toStrictEqual({
      data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: 'b1' } } } },
    });
  });

  it('gives a build to the groups that need it, then submits it for Beta App Review when Apple asks', async () => {
    const { fetch, requests } = fakeFetch((request) => {
      if (request.url.includes('/betaGroups?')) {
        return json({
          data: [
            { id: 'g-all', attributes: { name: 'Equip', isInternalGroup: true, hasAccessToAllBuilds: true } },
            { id: 'g-int', attributes: { name: 'Altres', isInternalGroup: true, hasAccessToAllBuilds: false } },
            {
              id: 'g-ext',
              attributes: { name: 'Membres Barrakudes', isInternalGroup: false, hasAccessToAllBuilds: null },
            },
          ],
        });
      }
      if (request.url.endsWith('/buildBetaDetail')) {
        return json({ data: { attributes: { externalBuildState: 'READY_FOR_BETA_SUBMISSION' } } });
      }
      return new Response(null, { status: request.method === 'POST' ? 201 : 200 });
    });
    await distribute(new AscClient(KEY, fetch), '6841124800', 'b1', 'Membres Barrakudes');
    const calls = requests.map(
      (request) => `${request.method} ${request.url.replace('https://api.appstoreconnect.apple.com', '')}`,
    );
    expect(calls).toStrictEqual([
      'GET /v1/apps/6841124800/betaGroups?limit=200',
      'POST /v1/betaGroups/g-int/relationships/builds',
      'POST /v1/betaGroups/g-ext/relationships/builds',
      'GET /v1/builds/b1/buildBetaDetail',
      'POST /v1/betaAppReviewSubmissions',
    ]);
    expect(requests[0]?.headers['authorization']).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/u);
  });

  it('doesn’t submit when Apple doesn’t ask, and needs the external group to exist', async () => {
    const groups = {
      data: [{ id: 'g', attributes: { name: 'Equip', isInternalGroup: true, hasAccessToAllBuilds: true } }],
    };
    const { fetch, requests } = fakeFetch(() => json(groups));
    await distribute(new AscClient(KEY, fetch), '6841015174', 'b1', undefined);
    expect(requests).toHaveLength(1);
    await expect(distribute(new AscClient(KEY, fetch), '6841015174', 'b1', 'Membres Barrakudes')).rejects.toThrow(
      /No external TestFlight group/u,
    );
  });
});
