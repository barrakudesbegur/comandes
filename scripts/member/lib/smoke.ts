/**
 * After a publish, ask the Worker the way a phone does (expo-updates 58's FileDownloader headers) and check what it
 * serves: the exact signed manifest or directive, a signature the build's certificate accepts, every asset with the
 * right hash, and a bsdiff patch that rebuilds the new bundle. Any mismatch throws: the publish is reported failed.
 */
import { randomUUID } from 'node:crypto';

import type { AssetHash, Platform, RuntimeVersion } from '../../../apps/updates/src/records.ts';
import { ReleaseError } from './config.ts';
import { Manifest, sha256Base64Url, verifyBody } from './manifest.ts';
import { boundaryOf, parseMultipart, partName, type Part } from './multipart.ts';
import { applyPatch, type PatchTools } from './patches.ts';
import { log, warn } from './proc.ts';
import type { Scratch } from './secrets.ts';
import type { UpdatesClient } from './worker.ts';

/** The smoke test's `EAS-Client-ID`: fixed, so `update.ts status` leaves it out of the phones. */
export const SMOKE_CLIENT_ID = '5e1f7e57-0000-4000-8000-000000000000';

export interface PhoneState {
  readonly platform: Platform;
  readonly runtime: RuntimeVersion;
  readonly keyId: string;
  /** The update the phone runs (`Expo-Current-Update-ID`). */
  readonly currentUpdateId: string;
  readonly embeddedUpdateId: string;
}

/** The headers expo-updates sends for a manifest (updates.md › §3). */
export function phoneHeaders(phone: PhoneState): Record<string, string> {
  return {
    accept: 'multipart/mixed,application/expo+json,application/json',
    'expo-protocol-version': '1',
    'expo-api-version': '1',
    'expo-platform': phone.platform,
    'expo-runtime-version': phone.runtime,
    'expo-updates-environment': 'BARE',
    'expo-json-error': 'true',
    'eas-client-id': SMOKE_CLIENT_ID,
    'expo-current-update-id': phone.currentUpdateId,
    'expo-embedded-update-id': phone.embeddedUpdateId,
    'expo-expect-signature': `sig, keyid="${phone.keyId}", alg="rsa-v1_5-sha256"`,
  };
}

async function manifestParts(client: UpdatesClient, phone: PhoneState): Promise<Part[]> {
  const response = await client.phoneGet('/manifest', phoneHeaders(phone));
  if (response.status !== 200) {
    throw new ReleaseError(
      `GET /manifest answered ${String(response.status)}: ${(await response.text()).slice(0, 500)}`,
    );
  }
  if (response.headers.get('expo-protocol-version') !== '1') {
    throw new ReleaseError('GET /manifest: no expo-protocol-version 1.');
  }
  if (response.headers.get('expo-sfv-version') !== '0') throw new ReleaseError('GET /manifest: no expo-sfv-version 0.');
  const contentType = response.headers.get('content-type') ?? '';
  return parseMultipart(new Uint8Array(await response.arrayBuffer()), boundaryOf(contentType));
}

function signedPart(
  parts: readonly Part[],
  name: string,
  expectedBody: string,
  certificatePem: string,
  keyId: string,
): Part {
  const part = parts.find((candidate) => partName(candidate) === name);
  if (part === undefined) {
    const names = parts.map((candidate) => partName(candidate) ?? '?').join(', ');
    throw new ReleaseError(`GET /manifest has no ${name} part (parts: ${names === '' ? 'none' : names}).`);
  }
  if (part.body.toString('utf8') !== expectedBody) {
    throw new ReleaseError(`GET /manifest serves a ${name} other than the one just signed.`);
  }
  const signature = part.headers.get('expo-signature');
  if (signature === undefined) throw new ReleaseError(`GET /manifest's ${name} part has no expo-signature.`);
  if (!verifyBody(part.body, signature, certificatePem, keyId)) {
    throw new ReleaseError(`GET /manifest's ${name} signature fails against the build's certificate (${keyId}).`);
  }
  return part;
}

/** An asset's path on this Worker. Its URL must be exactly `<origin>/assets/<hash>`, as the Worker requires. */
function assetPath(client: UpdatesClient, url: string, hash: AssetHash): string {
  const path = `/assets/${hash}`;
  if (url !== `${client.origin}${path}`) throw new ReleaseError(`An asset URL off this Worker: ${url}`);
  return path;
}

export interface PatchBase {
  readonly updateId: string;
  readonly launchAssetHash: AssetHash;
  readonly bytes: Uint8Array;
}

export interface UpdateCheck {
  readonly phone: Omit<PhoneState, 'currentUpdateId' | 'embeddedUpdateId'>;
  readonly certificatePem: string;
  readonly manifestBody: string;
  /** A base the publish uploaded a patch from, to request the launch asset as a patch. */
  readonly patchBase?: PatchBase;
  readonly embeddedUpdateId?: string;
  readonly patchTools?: PatchTools;
  readonly scratch: Scratch;
}

/** Checks a published update the way a phone on an older update sees it. */
export async function smokeTestUpdate(client: UpdatesClient, check: UpdateCheck): Promise<void> {
  const current = check.patchBase?.updateId ?? randomUUID();
  const phone: PhoneState = {
    ...check.phone,
    currentUpdateId: current,
    embeddedUpdateId: check.embeddedUpdateId ?? current,
  };
  const parts = await manifestParts(client, phone);
  const part = signedPart(parts, 'manifest', check.manifestBody, check.certificatePem, phone.keyId);
  const manifest = Manifest.parse(JSON.parse(part.body.toString('utf8')));
  log(`  manifest ${manifest.id}: the body and signature match.`);

  const mistyped: string[] = [];
  for (const asset of [manifest.launchAsset, ...manifest.assets]) {
    const response = await client.phoneGet(assetPath(client, asset.url, asset.hash), {});
    if (response.status !== 200) throw new ReleaseError(`${asset.url} answered ${String(response.status)}.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha256Base64Url(bytes) !== asset.hash) throw new ReleaseError(`${asset.url} serves other bytes than its hash.`);
    // Phones check the hash, not the type. An asset keeps the type it was first stored with (content-addressed,
    // immutable), so a later change in manifest.ts's table only warns.
    const type = response.headers.get('content-type') ?? '';
    if (!type.startsWith(asset.contentType)) mistyped.push(`${asset.hash} (${type}, not ${asset.contentType})`);
  }
  log(`  ${String(manifest.assets.length + 1)} assets: every hash matches.`);
  if (mistyped.length > 0) warn(`Served with another content type than the manifest says: ${mistyped.join(', ')}`);

  const base = check.patchBase;
  if (base === undefined || check.patchTools === undefined) return;
  const response = await client.phoneGet(assetPath(client, manifest.launchAsset.url, manifest.launchAsset.hash), {
    ...phoneHeaders(phone),
    'a-im': 'bsdiff',
    accept: '*/*',
  });
  if (response.status !== 226 || response.headers.get('im') !== 'bsdiff') {
    throw new ReleaseError(
      `The launch asset, asked as a patch from ${base.updateId}, came back ${String(response.status)} ` +
        `(im: ${response.headers.get('im') ?? 'none'}), not 226 bsdiff.`,
    );
  }
  const baseHeader = response.headers.get('expo-base-update-id');
  if (baseHeader !== null && baseHeader.toLowerCase() !== base.updateId.toLowerCase()) {
    throw new ReleaseError(`The patch names base ${baseHeader}, not ${base.updateId}.`);
  }
  const rebuilt = applyPatch(
    check.patchTools,
    check.scratch,
    base.bytes,
    new Uint8Array(await response.arrayBuffer()),
    'smoke',
  );
  if (sha256Base64Url(rebuilt) !== manifest.launchAsset.hash) {
    throw new ReleaseError(`The served patch from ${base.updateId} doesn't rebuild the new bundle.`);
  }
  log(`  the patch from ${base.updateId} rebuilds the new bundle.`);
}

/** Checks a published `rollBackToEmbedded` directive. */
export async function smokeTestDirective(
  client: UpdatesClient,
  phone: Omit<PhoneState, 'currentUpdateId' | 'embeddedUpdateId'>,
  directiveBody: string,
  certificatePem: string,
): Promise<void> {
  const embedded = randomUUID();
  const parts = await manifestParts(client, { ...phone, currentUpdateId: randomUUID(), embeddedUpdateId: embedded });
  signedPart(parts, 'directive', directiveBody, certificatePem, phone.keyId);
  log('  the directive body and signature match.');
}
