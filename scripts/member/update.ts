/**
 * Over-the-air updates for the member app, on our own update Workers (ADR 0016, docs/plan-expo-cloud.md):
 *
 *   node scripts/member/update.ts publish --channel <preview|production> --message "<text>"
 *        [--platform ios|android|all] [--no-legacy] [--announce-new-build] [--dry-run] [--allow-dirty]
 *   node scripts/member/update.ts rollback --channel <c> --platform <p> [--runtime <r>] [--to <update id>]
 *   node scripts/member/update.ts rollback-to-embedded --channel <c> --platform <p> [--runtime <r>]
 *   node scripts/member/update.ts status --channel <c>
 *   node scripts/member/update.ts list --channel <c> --platform <p> [--runtime <r>]
 *
 * `npm run update:preview -- --message "…"` and `npm run update:production -- --message "…"` publish.
 *
 * publish, per platform: production runs the open-event guard first (`scripts/deploy.ts guard production`, with its
 * COMANDES_DEPLOY_DURING_EVENT override). Then `expo export` with the variant's file, the runtime
 * (`runtimeversion:resolve`), the public config as `extra.expoClient`, the manifest (signed on this machine and
 * checked against apps/member/certs/), the missing assets, bsdiff patches to the new bundle from the last five
 * updates and every build's embedded bundle, the update record, and last the pointer, so phones never see half an
 * update. Then a phone-like smoke test, and, until the cut on 28 Dec, the same update on EAS for the phones on the
 * builds made before the switch (`LEGACY_EAS=1`; `--no-legacy` skips it, `--announce-new-build` makes those phones
 * ask their member to install the new build). A failure on our Worker doesn't hold the legacy publish back; the run
 * still fails, loudly. `--dry-run` does everything before the first upload and prints what it would upload.
 *
 * rollback republishes the update before the current one (or `--to`) under a new id and time: phones only load a
 * newer `createdAt`. Rolling back twice goes back two updates (lib/history.ts). rollback-to-embedded sends phones back to their build's own bundle (a signed directive). Neither
 * runs the guard: they're how a bad update is undone, at the event too. `--runtime` defaults to the runtime of the
 * code here.
 */
import { randomUUID, createPrivateKey, type KeyObject } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import {
  UpdateRecord,
  type AssetHash,
  type EmbeddedRecord,
  type RuntimeVersion,
} from '../../apps/updates/src/records.ts';
import {
  CHANNEL_SETTINGS,
  CHANNELS,
  isChannel,
  isPlatform,
  manifestUrl,
  MEMBER_DIR,
  nativeTag,
  PLATFORMS,
  ReleaseError,
  ROOT,
  updatesOrigin,
  variantFor,
  type Channel,
  type Platform,
} from './lib/config.ts';
import { appConfig, exportUpdate, fingerprint, runtimeVersion, variantEnv } from './lib/expo.ts';
import { remoteTagExists, revision } from './lib/git.ts';
import { rollbackMessage, rollbackTarget } from './lib/history.ts';
import {
  buildManifest,
  ExportMetadata,
  republishManifest,
  rollBackToEmbeddedDirective,
  serializeManifest,
  signAndCheck,
  type UpdateFile,
} from './lib/manifest.ts';
import { makePatch, patchBases, patchTools, type Base, type PatchTools } from './lib/patches.ts';
import { capture, log, onInterrupt, run, step, warn } from './lib/proc.ts';
import { publishToken, Scratch, signingKeyPem } from './lib/secrets.ts';
import { smokeTestDirective, smokeTestUpdate, type PatchBase } from './lib/smoke.ts';
import { ago, summariseClients } from './lib/status.ts';
import { UpdatesClient } from './lib/worker.ts';

const EAS_CLI = 'eas-cli@27.11.0';

const USAGE = `Usage:
  node scripts/member/update.ts publish --channel <${CHANNELS.join('|')}> --message "<text>" [--platform ios|android|all] [--no-legacy] [--announce-new-build] [--dry-run] [--allow-dirty]
  node scripts/member/update.ts rollback --channel <c> --platform <${PLATFORMS.join('|')}> [--runtime <r>] [--to <update id>]
  node scripts/member/update.ts rollback-to-embedded --channel <c> --platform <p> [--runtime <r>]
  node scripts/member/update.ts status --channel <c>
  node scripts/member/update.ts list --channel <c> --platform <p> [--runtime <r>]`;

/** What every command shares for one channel. */
interface Context {
  readonly channel: Channel;
  readonly origin: string;
  readonly keyId: string;
  readonly certificatePem: string;
  readonly scratch: Scratch;
  readonly dryRun: boolean;
}

function context(channel: Channel, scratch: Scratch, dryRun: boolean): Context {
  const settings = CHANNEL_SETTINGS[channel];
  return {
    channel,
    origin: updatesOrigin(channel),
    keyId: settings.keyId,
    certificatePem: readFileSync(settings.certificatePath, 'utf8'),
    scratch,
    dryRun,
  };
}

function signingKey(channel: Channel): KeyObject {
  return createPrivateKey(signingKeyPem(channel));
}

function short(value: string): string {
  return value.slice(0, 12);
}

function kib(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/** The runtime of the code here, for a channel's platform (what `publish` would publish to). */
function currentRuntime(channel: Channel, platform: Platform): RuntimeVersion {
  return runtimeVersion(platform, variantEnv(variantFor(channel, platform)));
}

// Patches -----------------------------------------------------------------------------------------------------------

/** Makes, checks and uploads each patch to `target`. Returns a base with its bytes, for the smoke test. */
async function uploadPatches(
  ctx: Context,
  client: UpdatesClient,
  tools: PatchTools | undefined,
  bases: readonly Base[],
  target: { readonly hash: AssetHash; readonly bytes: Uint8Array },
): Promise<PatchBase | undefined> {
  if (bases.length === 0) {
    log('  no earlier bundle on this runtime: no patches.');
    return undefined;
  }
  if (tools === undefined) {
    warn(
      'bsdiff or bspatch is missing (`brew install bsdiff`; `apt-get install bsdiff`): no patches, phones download the whole bundle.',
    );
    return undefined;
  }
  let smokeBase: PatchBase | undefined;
  for (const [index, base] of bases.entries()) {
    let bytes: Buffer;
    try {
      bytes = await client.getAsset(base.launchAssetHash);
    } catch (error) {
      warn(`No patch from ${base.updateId}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const patch = makePatch(tools, ctx.scratch, bytes, target.bytes, `patch-${String(index)}`);
    if (patch === undefined) {
      log(`  from ${base.updateId}: a patch wouldn't be smaller than the bundle; none.`);
      continue;
    }
    if (ctx.dryRun) {
      log(`  would upload the patch ${short(base.launchAssetHash)} → ${short(target.hash)} (${kib(patch.length)}).`);
    } else {
      await client.putPatch(base.launchAssetHash, target.hash, patch);
      log(`  patch from ${base.updateId}: ${kib(patch.length)} (checked with bspatch).`);
    }
    smokeBase ??= { ...base, bytes };
  }
  return smokeBase;
}

/** The bases for a new launch asset, from the Worker. In a dry run, an unreachable Worker means none. */
async function readBases(
  ctx: Context,
  client: UpdatesClient,
  platform: Platform,
  runtime: RuntimeVersion,
  target: AssetHash,
): Promise<{ readonly bases: Base[]; readonly embedded: EmbeddedRecord[] }> {
  try {
    const updates = await client.listUpdates(platform, runtime);
    const embedded = await client.listEmbedded(platform, runtime);
    if (embedded === undefined) warn("The Worker doesn't list embedded updates: no patches from builds' bundles.");
    return { bases: patchBases(updates, embedded ?? [], target), embedded: embedded ?? [] };
  } catch (error) {
    if (!ctx.dryRun) throw error;
    warn(
      `Dry run: couldn't read the Worker (${error instanceof Error ? error.message : String(error)}). Assuming it's empty.`,
    );
    return { bases: [], embedded: [] };
  }
}

// Publish -----------------------------------------------------------------------------------------------------------

interface PublishOptions {
  readonly message: string;
  readonly platforms: readonly Platform[];
  readonly legacy: boolean;
  readonly announceNewBuild: boolean;
  readonly allowDirty: boolean;
}

function readExport(
  dir: string,
  platform: Platform,
): { readonly launch: Buffer; readonly assets: { bytes: Buffer; ext: string }[] } {
  const metadata = ExportMetadata.parse(JSON.parse(readFileSync(join(dir, 'metadata.json'), 'utf8')));
  const files = metadata.fileMetadata[platform];
  if (files === undefined) throw new ReleaseError(`expo export wrote nothing for ${platform}.`);
  return {
    launch: readFileSync(join(dir, files.bundle)),
    assets: files.assets.map((asset) => ({ bytes: readFileSync(join(dir, asset.path)), ext: asset.ext })),
  };
}

/** Uploads the files the Worker lacks. A dry run only lists them (all of them, if the Worker can't be reached). */
async function uploadAssets(ctx: Context, client: UpdatesClient, files: readonly UpdateFile[]): Promise<void> {
  const missing: UpdateFile[] = [];
  let reachable = true;
  for (const file of files) {
    let has = false;
    if (reachable) {
      try {
        has = await client.hasAsset(file.hash);
      } catch (error) {
        if (!ctx.dryRun) throw error;
        reachable = false;
        warn(`Dry run: couldn't reach ${ctx.origin} (${error instanceof Error ? error.message : String(error)}).`);
      }
    }
    if (has) continue;
    missing.push(file);
    if (!ctx.dryRun) await client.putAsset(file.hash, file.bytes, file.contentType);
  }
  const byType = new Map<string, { count: number; bytes: number }>();
  for (const file of missing) {
    const entry = byType.get(file.contentType) ?? { count: 0, bytes: 0 };
    byType.set(file.contentType, { count: entry.count + 1, bytes: entry.bytes + file.bytes.byteLength });
  }
  const summary = [...byType.entries()].map(([type, entry]) => `${String(entry.count)} ${type} (${kib(entry.bytes)})`);
  log(
    `  ${String(files.length)} files, ${String(missing.length)} ${ctx.dryRun ? 'to upload' : 'uploaded'}` +
      `${summary.length === 0 ? '' : `: ${summary.join(', ')}`}.`,
  );
}

function keepRecord(record: UpdateRecord): string {
  const dir = join(ROOT, 'temp', 'member-updates');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${record.platform}-${record.id}.json`);
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  return path;
}

/** Stores the record, then moves the pointer to it: the last write of a publish. */
async function storeAndPoint(ctx: Context, client: UpdatesClient, record: UpdateRecord): Promise<void> {
  const kept = keepRecord(record);
  if (ctx.dryRun) {
    log(`  would PUT /admin/updates/${record.platform}/${record.runtimeVersion}/${record.id} (kept in ${kept})`);
    log(`  would PUT /admin/pointers/${record.platform}/${record.runtimeVersion} → ${record.id}`);
    return;
  }
  await client.putUpdate(record);
  await client.putPointer(record.platform, record.runtimeVersion, { kind: 'update', updateId: record.id });
  log(`  update ${record.id} is live for ${record.platform} ${record.runtimeVersion}.`);
}

/** The phone-like check after the pointer moved. A failure says so loudly, with the way back. */
async function smoke(
  ctx: Context,
  client: UpdatesClient,
  record: UpdateRecord,
  extra: {
    readonly smokeBase: PatchBase | undefined;
    readonly embedded: readonly EmbeddedRecord[];
    readonly tools: PatchTools | undefined;
  },
): Promise<void> {
  try {
    await smokeTestUpdate(client, {
      phone: { platform: record.platform, runtime: record.runtimeVersion, keyId: ctx.keyId },
      certificatePem: ctx.certificatePem,
      manifestBody: record.manifest,
      ...(extra.smokeBase === undefined ? {} : { patchBase: extra.smokeBase }),
      ...(extra.embedded[0] === undefined ? {} : { embeddedUpdateId: extra.embedded[0].id }),
      ...(extra.tools === undefined ? {} : { patchTools: extra.tools }),
      scratch: ctx.scratch,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ReleaseError(
      `THE SMOKE TEST FAILED for ${record.platform} ${record.id}, which the pointer already names: ${reason}\n` +
        `Phones may get a broken update. Undo: node scripts/member/update.ts rollback --channel ${ctx.channel} ` +
        `--platform ${record.platform} --runtime ${record.runtimeVersion} (or rollback-to-embedded).`,
    );
  }
}

async function publishPlatform(
  ctx: Context,
  client: UpdatesClient,
  key: KeyObject,
  tools: PatchTools | undefined,
  platform: Platform,
  options: PublishOptions,
  gitCommit: string,
): Promise<void> {
  const variant = variantFor(ctx.channel, platform);
  const env = variantEnv(variant);

  step(`${platform}: export (${variant})`);
  const dir = ctx.scratch.path(`export-${platform}`);
  exportUpdate(platform, env, dir);
  const exported = readExport(dir, platform);

  step(`${platform}: runtime and config`);
  const runtime = runtimeVersion(platform, env);
  log(`  runtime ${runtime}`);
  if (!remoteTagExists(nativeTag(ctx.channel, platform, runtime))) {
    warn(
      `No ${ctx.channel} ${platform} build has runtime ${runtime} yet (no tag ${nativeTag(ctx.channel, platform, runtime)}): ` +
        'no phone takes this update until one does.',
    );
  }
  const { raw } = appConfig(env, 'public');
  const { config } = appConfig(env, 'full');
  if (config.updates?.url !== manifestUrl(ctx.channel) || config.updates.codeSigningMetadata?.keyid !== ctx.keyId) {
    warn(
      `app.config.ts gives updates.url ${config.updates?.url ?? 'unset'} and key id ` +
        `${config.updates?.codeSigningMetadata?.keyid ?? 'unset'}, not ${manifestUrl(ctx.channel)} and ${ctx.keyId}.`,
    );
  }

  step(`${platform}: manifest`);
  const createdAt = new Date();
  const { manifest, files } = buildManifest({
    id: randomUUID(),
    createdAt,
    runtimeVersion: runtime,
    workerOrigin: ctx.origin,
    launch: exported.launch,
    assets: exported.assets,
    expoClient: raw,
  });
  const body = serializeManifest(manifest);
  const signature = signAndCheck(body, key, ctx.keyId, ctx.certificatePem);
  const record = UpdateRecord.parse({
    id: manifest.id,
    platform,
    runtimeVersion: runtime,
    createdAt: manifest.createdAt,
    manifest: body,
    signature,
    launchAssetHash: manifest.launchAsset.hash,
    assetHashes: files.map((file) => file.hash),
    message: options.message,
    gitCommit,
  });
  log(
    `  update ${record.id}: bundle ${record.launchAssetHash} (${kib(exported.launch.length)}), ` +
      `${String(manifest.assets.length)} assets; signed with ${ctx.keyId} and checked against the certificate.`,
  );

  step(`${platform}: assets`);
  await uploadAssets(ctx, client, files);

  step(`${platform}: patches`);
  const { bases, embedded } = await readBases(ctx, client, platform, runtime, record.launchAssetHash);
  const smokeBase = await uploadPatches(ctx, client, tools, bases, {
    hash: record.launchAssetHash,
    bytes: exported.launch,
  });

  step(`${platform}: record and pointer`);
  await storeAndPoint(ctx, client, record);
  if (ctx.dryRun) return;

  step(`${platform}: smoke test, as a phone`);
  await smoke(ctx, client, record, { smokeBase, embedded, tools });
}

const EasUpdates = z.array(
  z.looseObject({ id: z.string(), platform: z.string(), runtimeVersion: z.string(), group: z.string().optional() }),
);
/** `eas build:list --json`: each build's runtime is `runtime.version` (checked against eas-cli 27.11.0's output). */
const EasBuilds = z.array(z.looseObject({ runtime: z.looseObject({ version: z.string() }).nullish() }));

/** The same update on EAS for the phones on today's builds (plan › Decisions 6), until the cut on 28 Dec. */
function publishLegacy(ctx: Context, platform: Platform, options: PublishOptions): void {
  const variant = variantFor(ctx.channel, platform);
  const env = variantEnv(variant, {
    LEGACY_EAS: '1',
    ...(options.announceNewBuild ? { EXPO_PUBLIC_NEW_BUILD_AVAILABLE: '1' } : {}),
  });
  step(
    `${platform}: the legacy update on EAS (LEGACY_EAS=1${options.announceNewBuild ? ', announcing the new build' : ''})`,
  );
  const legacyRuntime = fingerprint(platform, env);
  const args = [
    '--yes',
    EAS_CLI,
    'update',
    '--channel',
    ctx.channel,
    '--environment',
    ctx.channel,
    '--platform',
    platform,
    '--message',
    options.message,
    '--clear-cache',
    '--json',
  ];
  if (ctx.dryRun) {
    log(`  would run in apps/member: npx ${args.join(' ')}`);
    log(`  for runtime ${legacyRuntime} (today's builds').`);
    return;
  }
  const published = EasUpdates.parse(JSON.parse(capture('npx', args, { cwd: MEMBER_DIR, env })));
  for (const update of published) {
    log(`  EAS update ${update.id}: ${update.platform}, runtime ${update.runtimeVersion}`);
  }
  const runtimes = new Set(published.map((update) => update.runtimeVersion));
  if (!runtimes.has(legacyRuntime)) {
    warn(`EAS computed ${[...runtimes].join(', ')}, not the legacy fingerprint ${legacyRuntime}.`);
  }
  const builds = EasBuilds.parse(
    JSON.parse(
      capture(
        'npx',
        [
          '--yes',
          EAS_CLI,
          'build:list',
          '--platform',
          platform,
          '--channel',
          ctx.channel,
          '--status',
          'finished',
          '--limit',
          '50',
          '--json',
          '--non-interactive',
        ],
        { cwd: MEMBER_DIR, env },
      ),
    ),
  );
  const built = new Set(builds.map((build) => build.runtime?.version));
  const reached = [...runtimes].filter((runtime) => built.has(runtime));
  if (reached.length === 0) {
    warn(
      `No EAS ${ctx.channel} ${platform} build has runtime ${[...runtimes].join(', ')}: this legacy update reaches no phone.`,
    );
  } else {
    log(`  it reaches EAS's ${ctx.channel} ${platform} builds on ${reached.join(', ')}.`);
  }
}

async function publish(channel: Channel, options: PublishOptions, dryRun: boolean): Promise<void> {
  const rev = revision();
  if (rev.dirty) {
    if (channel === 'production' && !dryRun && !options.allowDirty) {
      throw new ReleaseError(
        'The working tree has uncommitted changes. Production publishes a commit: commit first, or pass --allow-dirty.',
      );
    }
    warn(`The working tree has uncommitted changes: this update isn't exactly ${short(rev.commit)}.`);
  }
  if (channel === 'production') {
    step('The open-event guard');
    try {
      run(process.execPath, [join(ROOT, 'scripts', 'deploy.ts'), 'guard', 'production']);
    } catch (error) {
      if (!dryRun) throw error;
      warn('Dry run: the guard would stop this publish (above).');
    }
  }
  const scratch = new Scratch();
  const forget = onInterrupt(() => {
    scratch.dispose();
  });
  try {
    const ctx = context(channel, scratch, dryRun);
    const key = signingKey(channel);
    let token: string | undefined;
    try {
      token = publishToken(channel);
    } catch (error) {
      if (!dryRun) throw error;
      warn(`Dry run without the publish token: ${error instanceof Error ? error.message : String(error)}`);
    }
    const client = new UpdatesClient(ctx.origin, token);
    const tools = patchTools();
    console.error(
      `Publishing to ${channel} (${options.platforms.join(', ')}) at ${short(rev.commit)}${dryRun ? ', dry run' : ''}: «${options.message}»`,
    );
    // A failure on our Worker doesn't hold back the legacy publish: phones on today's builds need the fix all the
    // same. It's reported, and the run fails, after it.
    const failures: string[] = [];
    for (const platform of options.platforms) {
      try {
        await publishPlatform(ctx, client, key, tools, platform, options, rev.commit);
      } catch (error) {
        if (!(error instanceof ReleaseError) || dryRun || !options.legacy) throw error;
        failures.push(`${platform}: ${error.message}`);
        warn(`${platform} on ${ctx.origin} failed; the legacy publish still goes out.\n${error.message}`);
      }
    }
    if (options.legacy) {
      for (const platform of options.platforms) publishLegacy(ctx, platform, options);
    }
    if (failures.length > 0) {
      throw new ReleaseError(`Published to EAS, but not to ${ctx.origin}:\n${failures.join('\n')}`);
    }
    console.error(dryRun ? '\nDry run done: nothing was uploaded.' : '\nPublished.');
  } finally {
    scratch.dispose();
    forget();
  }
}

// Rollbacks ---------------------------------------------------------------------------------------------------------

async function rollback(
  channel: Channel,
  platform: Platform,
  runtimeOption: string | undefined,
  to: string | undefined,
): Promise<void> {
  const scratch = new Scratch();
  try {
    const ctx = context(channel, scratch, false);
    const runtime = runtimeOption ?? currentRuntime(channel, platform);
    const client = new UpdatesClient(ctx.origin, publishToken(channel));
    const records = await client.listUpdates(platform, runtime);
    const pointer = await client.getPointer(platform, runtime);
    let target: UpdateRecord | undefined;
    if (to !== undefined) {
      target = records.find((record) => record.id === to.toLowerCase());
      if (target === undefined) throw new ReleaseError(`No update ${to} on ${platform} ${runtime}.`);
    } else {
      if (pointer?.kind !== 'update') {
        throw new ReleaseError(
          `Phones on ${platform} ${runtime} ${pointer === undefined ? 'have no update' : 'are rolled back to their build'}: ` +
            'name the update to republish with --to (`update.ts list`).',
        );
      }
      target = rollbackTarget(records, pointer.updateId);
      if (target === undefined) {
        throw new ReleaseError(
          `Nothing before ${pointer.updateId} on ${platform} ${runtime}: use rollback-to-embedded.`,
        );
      }
    }
    step(`Republish ${target.id} («${target.message}», ${target.createdAt})`);
    const createdAt = new Date();
    const body = republishManifest(target.manifest, randomUUID(), createdAt);
    const signature = signAndCheck(body, signingKey(channel), ctx.keyId, ctx.certificatePem);
    const id = z.object({ id: z.string() }).parse(JSON.parse(body)).id;
    const record = UpdateRecord.parse({
      ...target,
      id,
      createdAt: createdAt.toISOString(),
      manifest: body,
      signature,
      message: rollbackMessage(target),
    });

    step('Patches');
    const launch = await client.getAsset(record.launchAssetHash);
    const { bases, embedded } = await readBases(ctx, client, platform, runtime, record.launchAssetHash);
    const tools = patchTools();
    const smokeBase = await uploadPatches(ctx, client, tools, bases, { hash: record.launchAssetHash, bytes: launch });

    step('Record and pointer');
    await storeAndPoint(ctx, client, record);

    step('Smoke test, as a phone');
    await smoke(ctx, client, record, { smokeBase, embedded, tools });
    console.error(`\nRolled back: phones on ${platform} ${runtime} get ${target.id}'s code as ${record.id}.`);
  } finally {
    scratch.dispose();
  }
}

async function rollbackToEmbedded(
  channel: Channel,
  platform: Platform,
  runtimeOption: string | undefined,
): Promise<void> {
  const scratch = new Scratch();
  try {
    const ctx = context(channel, scratch, false);
    const runtime = runtimeOption ?? currentRuntime(channel, platform);
    const client = new UpdatesClient(ctx.origin, publishToken(channel));
    const directive = rollBackToEmbeddedDirective(new Date());
    const signature = signAndCheck(directive, signingKey(channel), ctx.keyId, ctx.certificatePem);
    step(`Roll ${platform} ${runtime} back to the builds' own bundle`);
    await client.putPointer(platform, runtime, { kind: 'rollBackToEmbedded', directive, signature });
    step('Smoke test, as a phone');
    await smokeTestDirective(client, { platform, runtime, keyId: ctx.keyId }, directive, ctx.certificatePem);
    console.error(`\nPhones on ${platform} ${runtime} go back to their build's bundle at their next check.`);
  } finally {
    scratch.dispose();
  }
}

// Status and list ---------------------------------------------------------------------------------------------------

async function status(channel: Channel): Promise<void> {
  const origin = updatesOrigin(channel);
  const client = new UpdatesClient(origin, publishToken(channel));
  const now = new Date();
  const summaries = summariseClients(await client.listClients());
  console.log(`${channel}: ${String(summaries.reduce((sum, group) => sum + group.phones, 0))} phones (${origin})`);
  for (const group of summaries) {
    const pointer = await client.getPointer(group.platform, group.runtime);
    const records = await client.listUpdates(group.platform, group.runtime);
    const messages = new Map(records.map((record) => [record.id, record.message]));
    const newest =
      pointer?.kind === 'update'
        ? pointer.updateId
        : pointer === undefined
          ? 'nothing published'
          : 'rollBackToEmbedded';
    console.log(`\n${group.platform} ${group.runtime}: ${String(group.phones)} phones; serving ${newest}`);
    const entries = [...group.byUpdate.entries()].toSorted(([, a], [, b]) => b.phones - a.phones);
    for (const [update, entry] of entries) {
      const mark = update === newest ? ' ← newest' : '';
      const message = messages.get(update);
      console.log(
        `  ${String(entry.phones).padStart(3)} on ${update}${message === undefined ? '' : ` «${message}»`}${mark} (last seen ${ago(entry.lastSeen, now)})`,
      );
    }
    for (const [failed, phones] of group.failures) {
      console.log(`  !!! ${String(phones)} phones report ${failed} failed`);
    }
  }
}

async function list(channel: Channel, platform: Platform, runtimeOption: string | undefined): Promise<void> {
  const runtime = runtimeOption ?? currentRuntime(channel, platform);
  const origin = updatesOrigin(channel);
  const client = new UpdatesClient(origin, publishToken(channel));
  const pointer = await client.getPointer(platform, runtime);
  const records = await client.listUpdates(platform, runtime);
  const embedded = (await client.listEmbedded(platform, runtime)) ?? [];
  console.log(`${channel} ${platform} ${runtime} (${origin})`);
  console.log(
    pointer === undefined
      ? 'Pointer: nothing published.'
      : pointer.kind === 'update'
        ? `Pointer: ${pointer.updateId}`
        : 'Pointer: rollBackToEmbedded (phones run their build’s bundle)',
  );
  console.log('\nUpdates, newest first:');
  for (const record of records) {
    const mark = pointer?.kind === 'update' && pointer.updateId === record.id ? '→' : ' ';
    console.log(
      `${mark} ${record.createdAt}  ${record.id}  bundle ${short(record.launchAssetHash)}  ${short(record.gitCommit ?? '')}  ${record.message}`,
    );
  }
  console.log('\nBuilds (embedded updates):');
  for (const record of embedded) {
    console.log(
      `  build ${String(record.buildNumber)}  ${record.id}  bundle ${short(record.launchAssetHash)}  ${record.recordedAt}`,
    );
  }
}

// Main --------------------------------------------------------------------------------------------------------------

const COMMANDS = ['publish', 'rollback', 'rollback-to-embedded', 'status', 'list'] as const;
type Command = (typeof COMMANDS)[number];

function isCommand(value: unknown): value is Command {
  return COMMANDS.some((command) => command === value);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      channel: { type: 'string' },
      platform: { type: 'string' },
      message: { type: 'string' },
      runtime: { type: 'string' },
      to: { type: 'string' },
      legacy: { type: 'boolean', default: true },
      'announce-new-build': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'allow-dirty': { type: 'boolean', default: false },
    },
  });
  const [command, ...extra] = positionals;
  const { channel } = values;
  if (!isCommand(command) || extra.length > 0 || !isChannel(channel)) throw new ReleaseError(USAGE);

  if (command === 'status') {
    await status(channel);
    return;
  }
  if (command === 'publish') {
    const message = values.message?.trim() ?? '';
    if (message === '' || message.length > 1000) {
      throw new ReleaseError(`publish needs --message "<text>" (up to 1000 characters).\n${USAGE}`);
    }
    const platform = values.platform ?? 'all';
    if (platform !== 'all' && !isPlatform(platform)) throw new ReleaseError(USAGE);
    await publish(
      channel,
      {
        message,
        platforms: platform === 'all' ? PLATFORMS : [platform],
        legacy: values.legacy,
        announceNewBuild: values['announce-new-build'],
        allowDirty: values['allow-dirty'],
      },
      values['dry-run'],
    );
    return;
  }
  const { platform } = values;
  if (!isPlatform(platform)) throw new ReleaseError(USAGE);
  switch (command) {
    case 'rollback':
      await rollback(channel, platform, values.runtime, values.to);
      return;
    case 'rollback-to-embedded':
      await rollbackToEmbedded(channel, platform, values.runtime);
      return;
    case 'list':
      await list(channel, platform, values.runtime);
      return;
  }
}

try {
  await main();
} catch (error) {
  if (!(error instanceof ReleaseError)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
