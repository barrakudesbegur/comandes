import { generateKeyPairSync } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { AssetHash, Signature, UpdateRecord } from '../../../apps/updates/src/records.ts';
import {
  buildManifest,
  contentTypeFor,
  ExportMetadata,
  formatSignature,
  LAUNCH_CONTENT_TYPE,
  Manifest,
  md5Hex,
  parseSignature,
  republishManifest,
  rollBackToEmbeddedDirective,
  serializeManifest,
  sha256Base64Url,
  signAndCheck,
  signBody,
  verifyBody,
} from '../lib/manifest.ts';
import { makeSigningFixture, type SigningFixture } from './fixtures.ts';

const ORIGIN = 'https://comandes-updates-staging.barrakudesbegur.org';
const ID = '0a6f1b9e-3c3b-4c43-9a51-7cbd5a1e2f10';
const NOW = new Date('2026-12-05T12:00:00.000Z');

let fixture: SigningFixture;

beforeAll(() => {
  fixture = makeSigningFixture();
});

function sample(): ReturnType<typeof buildManifest> {
  return buildManifest({
    id: ID,
    createdAt: NOW,
    runtimeVersion: '42abdd1d552fb619c16879dfc328ce0a68264438',
    workerOrigin: ORIGIN,
    launch: Buffer.from('bundle bytes'),
    assets: [
      { bytes: Buffer.from('png'), ext: 'png' },
      { bytes: Buffer.from('font'), ext: 'ttf' },
      // The same file twice (two modules, one image): listed once.
      { bytes: Buffer.from('png'), ext: 'png' },
    ],
    expoClient: { name: 'Comandes prova', version: '0.1.0' },
  });
}

describe('hashes', () => {
  it('are SHA-256 in base64url without padding, as the protocol names them', () => {
    expect(sha256Base64Url(Buffer.from(''))).toBe('47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU');
    expect(AssetHash.safeParse(sha256Base64Url(Buffer.from('x'))).success).toBe(true);
    expect(md5Hex(Buffer.from(''))).toBe('d41d8cd98f00b204e9800998ecf8427e');
  });
});

describe('manifests', () => {
  it('describe the launch asset and each asset once, content-addressed on the Worker', () => {
    const { manifest, files } = sample();
    expect(manifest.id).toBe(ID);
    expect(manifest.createdAt).toBe('2026-12-05T12:00:00.000Z');
    expect(manifest.launchAsset).toStrictEqual({
      hash: sha256Base64Url(Buffer.from('bundle bytes')),
      key: md5Hex(Buffer.from('bundle bytes')),
      contentType: LAUNCH_CONTENT_TYPE,
      fileExtension: '.bundle',
      url: `${ORIGIN}/assets/${sha256Base64Url(Buffer.from('bundle bytes'))}`,
    });
    expect(manifest.assets.map((asset) => [asset.contentType, asset.fileExtension])).toStrictEqual([
      ['image/png', '.png'],
      ['font/ttf', '.ttf'],
    ]);
    for (const asset of manifest.assets) expect(asset.url).toBe(`${ORIGIN}/assets/${asset.hash}`);
    expect(manifest.metadata).toStrictEqual({});
    expect(manifest.extra.expoClient).toStrictEqual({ name: 'Comandes prova', version: '0.1.0' });
    expect(files.map((file) => file.hash)).toStrictEqual([
      manifest.launchAsset.hash,
      ...manifest.assets.map((a) => a.hash),
    ]);
  });

  it('make a record the Worker accepts', () => {
    const { manifest, files } = sample();
    const body = serializeManifest(manifest);
    const record = UpdateRecord.safeParse({
      id: manifest.id,
      platform: 'ios',
      runtimeVersion: manifest.runtimeVersion,
      createdAt: manifest.createdAt,
      manifest: body,
      signature: signBody(body, fixture.privateKey, 'preview-2026'),
      launchAssetHash: manifest.launchAsset.hash,
      assetHashes: files.map((file) => file.hash),
      message: 'Arregla el cobrament',
      gitCommit: '4e603ee',
    });
    expect(record.success).toBe(true);
  });

  it('serialise once, in a fixed order', () => {
    const body = serializeManifest(sample().manifest);
    expect(Object.keys(JSON.parse(body) as object)).toStrictEqual([
      'id',
      'createdAt',
      'runtimeVersion',
      'launchAsset',
      'assets',
      'metadata',
      'extra',
    ]);
    expect(serializeManifest(sample().manifest)).toBe(body);
  });

  it('republish under a new id and time, nothing else changed', () => {
    const body = serializeManifest(sample().manifest);
    const id = '1b7a2c9e-0000-4c43-9a51-7cbd5a1e2f10';
    const later = new Date('2026-12-06T08:00:00.000Z');
    const republished = Manifest.parse(JSON.parse(republishManifest(body, id, later)));
    expect(republished).toStrictEqual({ ...Manifest.parse(JSON.parse(body)), id, createdAt: later.toISOString() });
    expect(Object.keys(republished)[0]).toBe('id');
  });

  it('take expo export’s metadata', () => {
    const metadata = ExportMetadata.parse({
      version: 0,
      bundler: 'metro',
      fileMetadata: {
        ios: { bundle: '_expo/static/js/ios/entry-abc.hbc', assets: [{ path: 'assets/0123', ext: 'png' }] },
      },
    });
    expect(metadata.fileMetadata['ios']?.assets).toHaveLength(1);
  });

  it('give each asset its content type', () => {
    expect(contentTypeFor('png')).toBe('image/png');
    expect(contentTypeFor('.TTF')).toBe('font/ttf');
    expect(contentTypeFor('wav')).toBe('audio/wav');
    expect(contentTypeFor('xml')).toBe('application/xml');
    expect(contentTypeFor('weird')).toBe('application/octet-stream');
  });
});

describe('directives', () => {
  it('roll back to the embedded update at a commit time', () => {
    expect(rollBackToEmbeddedDirective(NOW)).toBe(
      '{"type":"rollBackToEmbedded","parameters":{"commitTime":"2026-12-05T12:00:00.000Z"}}',
    );
  });
});

describe('signatures', () => {
  it('are `sig="…", keyid="…"`, the header the Worker stores and phones read', () => {
    const header = signBody('{"a":1}', fixture.privateKey, 'preview-2026');
    expect(Signature.safeParse(header).success).toBe(true);
    expect(header).toMatch(/^sig="[A-Za-z0-9+/=]+", keyid="preview-2026"$/u);
    expect(parseSignature(header).keyid).toBe('preview-2026');
  });

  it('read the protocol’s dictionary, with or without alg', () => {
    expect(parseSignature('sig="abc=", keyid="main", alg="rsa-v1_5-sha256"')).toStrictEqual({
      sig: 'abc=',
      keyid: 'main',
      alg: 'rsa-v1_5-sha256',
    });
    expect(formatSignature('abc=', 'production-2026')).toBe('sig="abc=", keyid="production-2026"');
    expect(() => parseSignature('keyid="main"')).toThrow(/without sig/u);
    expect(() => parseSignature('sig=abc')).toThrow(/Not an expo-signature/u);
  });

  it('verify against the certificate, for these exact bytes and key id only', () => {
    const body = serializeManifest(sample().manifest);
    const header = signBody(body, fixture.privateKey, 'preview-2026');
    expect(verifyBody(body, header, fixture.certificatePem, 'preview-2026')).toBe(true);
    expect(verifyBody(Buffer.from(body), header, fixture.certificatePem, 'preview-2026')).toBe(true);
    expect(verifyBody(`${body} `, header, fixture.certificatePem, 'preview-2026')).toBe(false);
    expect(verifyBody(body, header, fixture.certificatePem, 'production-2026')).toBe(false);
  });

  it('are checked before anything is uploaded: a key that isn’t the certificate’s fails', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(signAndCheck('{}', fixture.privateKey, 'preview-2026', fixture.certificatePem)).toMatch(/^sig="/u);
    expect(() => signAndCheck('{}', other, 'preview-2026', fixture.certificatePem)).toThrow(
      /doesn't match the certificate/u,
    );
  });

  it('need an RSA key', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    expect(() => signBody('{}', ec, 'preview-2026')).toThrow(/RSA/u);
  });
});
