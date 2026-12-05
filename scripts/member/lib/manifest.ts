/**
 * Expo Updates protocol v1 manifests and directives (https://docs.expo.dev/technical-specs/expo-updates-1/), built
 * from `expo export`'s output and signed with RSA-SHA256 (PKCS#1 v1.5). Pure: no files, no network.
 *
 * A manifest is serialised once. Those exact bytes are signed, stored by the Worker and served to phones, which
 * check the signature against the certificate in their build (app.config.ts › updates.codeSigningCertificate).
 */
import { createHash, sign, verify, X509Certificate, type KeyObject } from 'node:crypto';

import { z } from 'zod';

import { AssetHash, Signature, UpdateId, type RuntimeVersion } from '../../../apps/updates/src/records.ts';
import { ReleaseError } from './config.ts';

/** A file's SHA-256, base64url without padding: the protocol's `hash`, and the Worker's asset key. */
export function sha256Base64Url(data: Uint8Array): AssetHash {
  return createHash('sha256').update(data).digest('base64url');
}

export function md5Hex(data: Uint8Array): string {
  return createHash('md5').update(data).digest('hex');
}

// `expo export`'s metadata.json -------------------------------------------------------------------------------------

export const ExportMetadata = z.object({
  version: z.literal(0),
  bundler: z.literal('metro'),
  fileMetadata: z.record(
    z.string(),
    z.object({
      bundle: z.string().min(1),
      assets: z.array(z.object({ path: z.string().min(1), ext: z.string() })),
    }),
  ),
});
export type ExportMetadata = z.infer<typeof ExportMetadata>;

// The manifest -----------------------------------------------------------------------------------------------------

export const ManifestAsset = z.object({
  hash: AssetHash,
  key: z.string().min(1),
  contentType: z.string().min(1),
  fileExtension: z.string().startsWith('.'),
  url: z.url(),
});
export type ManifestAsset = z.infer<typeof ManifestAsset>;

export const Manifest = z.object({
  id: UpdateId,
  createdAt: z.iso.datetime(),
  runtimeVersion: z.string().min(1),
  launchAsset: ManifestAsset,
  assets: z.array(ManifestAsset),
  metadata: z.record(z.string(), z.string()),
  extra: z.looseObject({ expoClient: z.record(z.string(), z.unknown()) }),
});
export type Manifest = z.infer<typeof Manifest>;

/** The launch asset's content type, whatever the bundle's format (Hermes bytecode included), as Expo serves it. */
export const LAUNCH_CONTENT_TYPE = 'application/javascript';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  caf: 'audio/x-caf',
  mp4: 'video/mp4',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  txt: 'text/plain',
  pdf: 'application/pdf',
};

export function contentTypeFor(ext: string): string {
  return CONTENT_TYPES[ext.replace(/^\./u, '').toLowerCase()] ?? 'application/octet-stream';
}

/** One file of the update, with what the Worker needs to store it. */
export interface UpdateFile {
  readonly hash: AssetHash;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

export interface ExportedFile {
  readonly bytes: Uint8Array;
  readonly ext: string;
}

export interface ManifestInput {
  readonly id: string;
  readonly createdAt: Date;
  readonly runtimeVersion: RuntimeVersion;
  readonly workerOrigin: string;
  readonly launch: Uint8Array;
  readonly assets: readonly ExportedFile[];
  readonly expoClient: Readonly<Record<string, unknown>>;
}

function describe(bytes: Uint8Array, ext: string, contentType: string, workerOrigin: string): ManifestAsset {
  const hash = sha256Base64Url(bytes);
  // Expo's reference server: the key is the file's MD5 (what Metro names assets), the extension has its dot.
  return { hash, key: md5Hex(bytes), contentType, fileExtension: `.${ext}`, url: `${workerOrigin}/assets/${hash}` };
}

/**
 * The manifest for one platform's export, and the files it names (launch asset first, each file once). Asset URLs
 * are content-addressed on the Worker, so they never change content.
 */
export function buildManifest(input: ManifestInput): {
  readonly manifest: Manifest;
  readonly files: readonly UpdateFile[];
} {
  const launchAsset = describe(input.launch, 'bundle', LAUNCH_CONTENT_TYPE, input.workerOrigin);
  const files = new Map<AssetHash, UpdateFile>([
    [launchAsset.hash, { hash: launchAsset.hash, contentType: LAUNCH_CONTENT_TYPE, bytes: input.launch }],
  ]);
  const assets: ManifestAsset[] = [];
  for (const file of input.assets) {
    const asset = describe(file.bytes, file.ext, contentTypeFor(file.ext), input.workerOrigin);
    if (files.has(asset.hash)) continue;
    files.set(asset.hash, { hash: asset.hash, contentType: asset.contentType, bytes: file.bytes });
    assets.push(asset);
  }
  const manifest = Manifest.parse({
    id: input.id,
    createdAt: input.createdAt.toISOString(),
    runtimeVersion: input.runtimeVersion,
    launchAsset,
    assets,
    metadata: {},
    extra: { expoClient: input.expoClient },
  });
  return { manifest, files: [...files.values()] };
}

/** The one serialisation of a manifest: signed, stored and served as these exact bytes. */
export function serializeManifest(manifest: Manifest): string {
  return JSON.stringify(manifest);
}

/** A stored manifest republished under a new id and time (a rollback: phones only load a newer `createdAt`). */
export function republishManifest(body: string, id: string, createdAt: Date): string {
  const manifest = Manifest.parse(JSON.parse(body));
  return serializeManifest({ ...manifest, id: UpdateId.parse(id), createdAt: createdAt.toISOString() });
}

/** The signed body of a `rollBackToEmbedded` directive: phones go back to their build's own bundle. */
export function rollBackToEmbeddedDirective(commitTime: Date): string {
  return JSON.stringify({ type: 'rollBackToEmbedded', parameters: { commitTime: commitTime.toISOString() } });
}

// Signatures -------------------------------------------------------------------------------------------------------

/** The `expo-signature` value: an RFC 8941 dictionary, `sig="<base64>", keyid="<key id>"`. */
export function formatSignature(signatureBase64: string, keyId: string): Signature {
  return Signature.parse(`sig="${signatureBase64}", keyid="${keyId}"`);
}

export interface ParsedSignature {
  readonly sig: string;
  readonly keyid: string | undefined;
  readonly alg: string | undefined;
}

/** Reads an `expo-signature` dictionary (string members only, as the protocol sends them). */
export function parseSignature(header: string): ParsedSignature {
  const members = new Map<string, string>();
  for (const member of header.split(',')) {
    const match = /^\s*([a-z][\w-]*)\s*=\s*"([^"]*)"\s*$/u.exec(member);
    if (match?.[1] === undefined || match[2] === undefined) {
      throw new ReleaseError(`Not an expo-signature header: ${header}`);
    }
    members.set(match[1], match[2]);
  }
  const sig = members.get('sig');
  if (sig === undefined) throw new ReleaseError(`An expo-signature without sig: ${header}`);
  return { sig, keyid: members.get('keyid'), alg: members.get('alg') };
}

/** Signs exactly these bytes with RSA-SHA256, PKCS#1 v1.5 (`rsa-v1_5-sha256`, the only algorithm the client takes). */
export function signBody(body: string, privateKey: KeyObject, keyId: string): Signature {
  if (privateKey.asymmetricKeyType !== 'rsa') throw new ReleaseError('The update signing key must be an RSA key.');
  return formatSignature(sign('sha256', Buffer.from(body, 'utf8'), privateKey).toString('base64'), keyId);
}

/** Checks a body and its `expo-signature` against the certificate builds carry, as a phone does. */
export function verifyBody(body: string | Uint8Array, header: string, certificatePem: string, keyId: string): boolean {
  const { sig, keyid, alg } = parseSignature(header);
  if (keyid !== keyId || (alg !== undefined && alg !== 'rsa-v1_5-sha256')) return false;
  const certificate = new X509Certificate(certificatePem);
  const now = new Date();
  if (new Date(certificate.validFrom) > now || new Date(certificate.validTo) < now) return false;
  const data = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  return verify('sha256', data, certificate.publicKey, Buffer.from(sig, 'base64'));
}

/** Signs and checks against the certificate before anything leaves the laptop: a wrong key never gets uploaded. */
export function signAndCheck(body: string, privateKey: KeyObject, keyId: string, certificatePem: string): Signature {
  const signature = signBody(body, privateKey, keyId);
  if (!verifyBody(body, signature, certificatePem, keyId)) {
    throw new ReleaseError(
      `The signing key doesn't match the certificate builds carry (key id ${keyId}). Nothing was uploaded.`,
    );
  }
  return signature;
}
