/**
 * App Store Connect: the upload with `xcrun altool` (builds.md › Q3), then TestFlight through the App Store Connect
 * API (the same ES256 key as ~/.config/comandes/tools/asc.mjs). Since Xcode 26, altool can exit 0 on a failed upload,
 * so its JSON output decides.
 */
import { createPrivateKey, sign } from 'node:crypto';

import { z } from 'zod';

import { ReleaseError } from './config.ts';
import { attempt, log } from './proc.ts';
import type { AscKey } from './secrets.ts';
import type { Fetch } from './worker.ts';

const API = 'https://api.appstoreconnect.apple.com';

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A 20-minute App Store Connect token (Apple's maximum), ES256. */
export function ascToken(key: Pick<AscKey, 'keyId' | 'issuerId' | 'privateKeyPem'>, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const head = base64UrlJson({ alg: 'ES256', kid: key.keyId, typ: 'JWT' });
  const body = base64UrlJson({ iss: key.issuerId, iat, exp: iat + 20 * 60, aud: 'appstoreconnect-v1' });
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), {
    key: createPrivateKey(key.privateKeyPem),
    dsaEncoding: 'ieee-p1363',
  });
  return `${head}.${body}.${signature.toString('base64url')}`;
}

// altool -----------------------------------------------------------------------------------------------------------

export interface AltoolResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly deliveryId: string | undefined;
  /** With `--wait`: what App Store Connect made of the build (`VALID` once processed). */
  readonly buildStatus: string | undefined;
}

const AltoolJson = z.looseObject({
  'success-message': z.string().optional(),
  'product-errors': z
    .array(z.looseObject({ message: z.string().optional(), code: z.union([z.number(), z.string()]).optional() }))
    .optional(),
  details: z.looseObject({ 'delivery-uuid': z.string().optional() }).optional(),
  'delivery-uuid': z.string().optional(),
  'build-status': z.string().optional(),
});

/**
 * The top-level JSON objects in a text, in order. altool prints more than one: with `--wait`, the build's status,
 * then the upload's result. A brace-depth scan that skips strings (and their escapes); text between objects, and
 * anything that isn't JSON, is ignored.
 */
export function jsonObjects(text: string): unknown[] {
  const objects: unknown[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf('{', from);
    if (start === -1) return objects;
    const end = matchingBrace(text, start);
    const parsed = end === undefined ? undefined : parseJson(text.slice(start, end + 1));
    if (end === undefined || parsed === undefined) {
      // Not JSON from here (a stray brace in altool's prose): try the next one.
      from = start + 1;
      continue;
    }
    objects.push(parsed.value);
    from = end + 1;
  }
}

/** The index of the brace closing the one at `start`, skipping strings and their escapes. */
function matchingBrace(text: string, start: number): number | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return undefined;
}

function parseJson(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

const FAILED_BUILD = new Set(['INVALID', 'FAILED']);

/**
 * Reads altool's `--output-format json` standard output. It went through only with a success message somewhere, no
 * product errors anywhere, and, when there's a build status, not a failed one. Standard error never decides: altool
 * logs harmless «ERROR:» lines there (CDUploaderStateInfoResumeFilePath).
 */
export function parseAltool(stdout: string): AltoolResult {
  const objects = jsonObjects(stdout).flatMap((object) => {
    const parsed = AltoolJson.safeParse(object);
    return parsed.success ? [parsed.data] : [];
  });
  if (objects.length === 0) {
    return {
      ok: false,
      errors: [`altool printed no JSON: ${stdout.trim()}`],
      deliveryId: undefined,
      buildStatus: undefined,
    };
  }
  const errors = objects.flatMap((object) =>
    (object['product-errors'] ?? []).map(
      (error) => `${error.message ?? 'Unknown error'}${error.code === undefined ? '' : ` (${String(error.code)})`}`,
    ),
  );
  const succeeded = objects.some((object) => object['success-message'] !== undefined);
  const buildStatus = objects.find((object) => object['build-status'] !== undefined)?.['build-status'];
  if (buildStatus !== undefined && FAILED_BUILD.has(buildStatus)) {
    errors.push(`App Store Connect says the build is ${buildStatus}.`);
  }
  if (!succeeded && errors.length === 0) errors.push(`altool reported no success: ${stdout.trim()}`);
  const deliveryId = objects
    .map((object) => object.details?.['delivery-uuid'] ?? object['delivery-uuid'])
    .find((id) => id !== undefined);
  return { ok: succeeded && errors.length === 0, errors, deliveryId, buildStatus };
}

export function altoolArgs(ipa: string, key: Pick<AscKey, 'keyId' | 'issuerId' | 'p8Path'>): string[] {
  return [
    'altool',
    '--upload-package',
    ipa,
    '--api-key',
    key.keyId,
    '--api-issuer',
    key.issuerId,
    '--p8-file-path',
    key.p8Path,
    '--wait',
    '--output-format',
    'json',
  ];
}

/** Uploads the IPA to App Store Connect, and throws unless altool's JSON says it went through. */
export function uploadIpa(ipa: string, key: AscKey): AltoolResult {
  // The issuer id stays out of public logs (secrets.ts also registers it for redaction).
  const result = attempt('xcrun', altoolArgs(ipa, key), { redact: [key.issuerId] });
  const parsed = parseAltool(result.stdout);
  if (result.status !== 0 || !parsed.ok) {
    // Its standard error only as context: it never decides.
    const stderr = result.stderr.trim();
    throw new ReleaseError(
      `altool's upload failed (exit ${String(result.status)}):\n${parsed.errors.join('\n')}${stderr === '' ? '' : `\naltool's log:\n${stderr}`}`,
    );
  }
  return parsed;
}

// The App Store Connect API ----------------------------------------------------------------------------------------

export class AscError extends ReleaseError {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class AscClient {
  readonly #key: AscKey;
  readonly #fetch: Fetch;

  constructor(key: AscKey, fetchImpl: Fetch = fetch) {
    this.#key = key;
    this.#fetch = fetchImpl;
  }

  async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await this.#fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${ascToken(this.#key, new Date())}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new AscError(
        `${method} ${path}: App Store Connect answered ${String(response.status)}. ${text.slice(0, 2000)}`,
        response.status,
      );
    }
    return text === '' ? undefined : JSON.parse(text);
  }
}

const BuildsPage = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      attributes: z.looseObject({ version: z.string(), processingState: z.string() }),
    }),
  ),
});

export interface AscBuild {
  readonly id: string;
  readonly processingState: string;
}

export function buildQuery(appId: string, buildNumber: number): string {
  const query = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': String(buildNumber),
    'fields[builds]': 'version,processingState',
    limit: '1',
  });
  return `/v1/builds?${query.toString()}`;
}

export async function findBuild(client: AscClient, appId: string, buildNumber: number): Promise<AscBuild | undefined> {
  const page = BuildsPage.parse(await client.request('GET', buildQuery(appId, buildNumber)));
  const build = page.data[0];
  return build === undefined ? undefined : { id: build.id, processingState: build.attributes.processingState };
}

/** Waits until Apple has processed the build (usually about 10 minutes). */
export async function waitForProcessing(
  client: AscClient,
  appId: string,
  buildNumber: number,
  { timeoutMs = 60 * 60_000, intervalMs = 30_000 } = {},
): Promise<AscBuild> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const build = await findBuild(client, appId, buildNumber);
    if (build?.processingState === 'VALID') return build;
    if (build !== undefined && ['INVALID', 'FAILED'].includes(build.processingState)) {
      throw new ReleaseError(`App Store Connect rejected build ${String(buildNumber)}: ${build.processingState}.`);
    }
    if (Date.now() > deadline) {
      throw new ReleaseError(`Build ${String(buildNumber)} still isn't processed. Check TestFlight.`);
    }
    log(`  build ${String(buildNumber)}: ${build?.processingState ?? 'not listed yet'}…`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

const GroupsPage = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      attributes: z.looseObject({
        name: z.string(),
        isInternalGroup: z.boolean(),
        hasAccessToAllBuilds: z.boolean().nullish(),
      }),
    }),
  ),
});

export interface BetaGroup {
  readonly id: string;
  readonly name: string;
  readonly internal: boolean;
  readonly allBuilds: boolean;
}

export async function betaGroups(client: AscClient, appId: string): Promise<BetaGroup[]> {
  const page = GroupsPage.parse(await client.request('GET', `/v1/apps/${appId}/betaGroups?limit=200`));
  return page.data.map((group) => ({
    id: group.id,
    name: group.attributes.name,
    internal: group.attributes.isInternalGroup,
    allBuilds: group.attributes.hasAccessToAllBuilds === true,
  }));
}

export function addToGroupRequest(buildId: string): unknown {
  return { data: [{ type: 'builds', id: buildId }] };
}

export function betaReviewRequest(buildId: string): unknown {
  return {
    data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: buildId } } } },
  };
}

const BetaDetail = z.object({
  data: z.object({
    attributes: z.looseObject({ externalBuildState: z.string().nullish(), internalBuildState: z.string().nullish() }),
  }),
});

/**
 * Gives a processed build to its testers: every internal group that doesn't take all builds by itself, and the
 * external group (the public link), which needs Beta App Review when Apple asks for it.
 */
export async function distribute(
  client: AscClient,
  appId: string,
  buildId: string,
  externalGroup: string | undefined,
): Promise<void> {
  const groups = await betaGroups(client, appId);
  for (const group of groups.filter((candidate) => candidate.internal && !candidate.allBuilds)) {
    await client.request('POST', `/v1/betaGroups/${group.id}/relationships/builds`, addToGroupRequest(buildId));
    log(`  added to the internal group «${group.name}».`);
  }
  if (externalGroup === undefined) return;
  const external = groups.find((group) => !group.internal && group.name === externalGroup);
  if (external === undefined) {
    throw new ReleaseError(`No external TestFlight group «${externalGroup}» on app ${appId}.`);
  }
  await client.request('POST', `/v1/betaGroups/${external.id}/relationships/builds`, addToGroupRequest(buildId));
  log(`  added to the external group «${external.name}».`);
  const detail = BetaDetail.parse(await client.request('GET', `/v1/builds/${buildId}/buildBetaDetail`));
  const state = detail.data.attributes.externalBuildState ?? 'unknown';
  if (state === 'READY_FOR_BETA_SUBMISSION') {
    await client.request('POST', '/v1/betaAppReviewSubmissions', betaReviewRequest(buildId));
    log('  submitted for Beta App Review.');
  } else if (state === 'MISSING_EXPORT_COMPLIANCE') {
    throw new ReleaseError(
      'TestFlight asks for export compliance: Info.plist should say ITSAppUsesNonExemptEncryption = NO.',
    );
  } else {
    log(`  external testing state: ${state} (no review submission needed).`);
  }
}
