/**
 * Builds the member app for a store, on the Mac or in GitHub Actions, the way EAS Build did (ADR 0016,
 * docs/research/2026-12-05-expo/builds.md):
 *
 *   node scripts/member/build.ts --variant <preview|production|production-personal> --platform <ios|android>
 *        [--upload] [--out <dir>] [--allow-dirty]
 *   node scripts/member/build.ts --record-embedded <out dir>
 *
 * 1. The variant's file (apps/member/variants/), `BUILD_NUMBER` (minutes since 1 Jan 2026 UTC), Firebase's file.
 * 2. The config check: our build number, update server and certificate (a warning without --upload).
 * 3. The fingerprint, passed to the native build as EXPO_UPDATES_FINGERPRINT_OVERRIDE.
 * 4. `expo prebuild --clean`; then iOS: profile, temporary keychain, manual signing, archive and export to an IPA;
 *    Android: `gradlew :app:bundleRelease`, signed with the upload key.
 * 5. Checks of the binary: ids, build number, embedded runtime = fingerprint, update URL and key id; iOS
 *    `aps-environment` production; Android the upload key's signature and google-services.
 * 6. With --upload: App Store Connect (altool, then TestFlight's groups and review) or Play (an edit with the
 *    bundle and mapping.txt); then the embedded update recorded on the update Worker (the base for patches); then
 *    the tag `native/<channel>/<platform>/<fingerprint>`, which says a build exists for that runtime.
 *
 * `--record-embedded <out dir>` only does the Worker step again, from a build's `build.json` (if it failed after
 * the store took the build). Secrets: lib/secrets.ts (environment variables in CI, `.secrets/` on the laptop).
 * CI logs are public: everything printed, tools' output included, is redacted of the signing certificate holder's
 * name and the App Store Connect issuer id (lib/proc.ts › redactEverywhere).
 * The binary and `build.json` stay in `--out` (default `temp/member-builds/<variant>-<platform>-<build number>`).
 */
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { HERO_ASSETS } from '../../apps/member/src/features/selling/tap-to-pay/hero.ts';
import { AssetHash, type EmbeddedRecord, Platform, RuntimeVersion, UpdateId } from '../../apps/updates/src/records.ts';
import {
  aabSignerSha256,
  bundleRelease,
  gradleIds,
  inspectAab,
  keystoreSha256,
  updatesMetaData,
} from './lib/android.ts';
import { AscClient, distribute, uploadIpa, waitForProcessing } from './lib/asc.ts';
import {
  binaryProblems,
  configProblems,
  readEmbedded,
  TAP_TO_PAY_ENTITLEMENT,
  type BinaryFacts,
  type BuildExpectation,
} from './lib/checks.ts';
import {
  buildNumberAt,
  channelOf,
  isPlatform,
  isVariant,
  MEMBER_DIR,
  nativeTag,
  PLATFORMS,
  ReleaseError,
  ROOT,
  STORES,
  VARIANTS,
  type AndroidApp,
  type Channel,
  type Env,
  type IosApp,
  type Variant,
  updatesOrigin,
} from './lib/config.ts';
import { appConfig, fingerprint, prebuild, variantEnv } from './lib/expo.ts';
import { pushTag, remoteTagExists, revision, type Revision } from './lib/git.ts';
import {
  archiveAndExport,
  checkProfile,
  inspectIpa,
  installProfile,
  readProfile,
  setManualSigning,
  TempKeychain,
  xcodeProjectName,
} from './lib/ios.ts';
import { LAUNCH_CONTENT_TYPE } from './lib/manifest.ts';
import { PlayClient, playAccessToken, uploadToPlay } from './lib/play.ts';
import { describeError, log, onInterrupt, runStreaming, step, warn } from './lib/proc.ts';
import {
  androidSigning,
  ascKey,
  googleServicesPath,
  iosSigning,
  playServiceAccount,
  publishToken,
  Scratch,
  type AscKey,
  type ServiceAccount,
} from './lib/secrets.ts';
import { UpdatesClient } from './lib/worker.ts';

const USAGE = [
  `Usage: node scripts/member/build.ts --variant <${VARIANTS.join('|')}> --platform <${PLATFORMS.join('|')}> [--upload] [--out <dir>] [--allow-dirty]`,
  '       node scripts/member/build.ts --record-embedded <out dir>',
].join('\n');

/** What a build leaves in its folder, for the record and for `--record-embedded`. */
const BuildJson = z.object({
  variant: z.enum(VARIANTS),
  platform: Platform,
  channel: z.enum(['preview', 'production']),
  buildNumber: z.int().positive(),
  fingerprint: RuntimeVersion,
  gitCommit: z.string(),
  dirty: z.boolean(),
  binary: z.string(),
  embedded: z.object({ id: UpdateId, launchAssetHash: AssetHash, bundle: z.string() }),
  builtAt: z.iso.datetime(),
});
type BuildJson = z.infer<typeof BuildJson>;

interface Options {
  readonly variant: Variant;
  readonly platform: Platform;
  readonly upload: boolean;
  readonly outDir: string | undefined;
  readonly allowDirty: boolean;
}

/** Store credentials, read before the long build so a missing one fails in seconds. */
interface UploadCredentials {
  readonly asc?: AscKey;
  readonly play?: ServiceAccount;
  readonly publishToken: string;
}

function storeApp(variant: Variant, platform: Platform): IosApp | AndroidApp {
  const app = STORES[variant][platform];
  if (app !== undefined) return app;
  const hint =
    platform === 'ios'
      ? "Production iPhones use --variant production-personal (the organization Apple account doesn't exist yet)."
      : 'Android production uses --variant production.';
  throw new ReleaseError(`No ${platform} app for the ${variant} variant. ${hint}`);
}

function minutes(since: number): string {
  return `${((Date.now() - since) / 60_000).toFixed(1)} min`;
}

// Recording the embedded update -------------------------------------------------------------------------------------

async function recordEmbedded(channel: Channel, token: string, record: BuildJson): Promise<void> {
  const origin = updatesOrigin(channel);
  step(`Record the embedded update on ${origin}`);
  const client = new UpdatesClient(origin, token);
  const bytes = readFileSync(record.embedded.bundle);
  const { launchAssetHash } = record.embedded;
  if (await client.hasAsset(launchAssetHash)) {
    log(`  bundle ${launchAssetHash} is there already.`);
  } else {
    await client.putAsset(launchAssetHash, bytes, LAUNCH_CONTENT_TYPE);
    log(`  bundle ${launchAssetHash} uploaded (${String(bytes.length)} bytes).`);
  }
  const embedded: EmbeddedRecord = {
    id: record.embedded.id,
    platform: record.platform,
    runtimeVersion: record.fingerprint,
    launchAssetHash,
    buildNumber: record.buildNumber,
    recordedAt: new Date().toISOString(),
  };
  await client.putEmbedded(embedded);
  log(`  embedded update ${embedded.id} recorded for runtime ${embedded.runtimeVersion}.`);
}

/** After the store took the build: the Worker's record, then the tag. The tag goes out even if the record fails. */
async function afterStore(build: BuildJson, token: string, outDir: string): Promise<void> {
  let failure: string | undefined;
  try {
    await recordEmbedded(build.channel, token, build);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  step('Tag the runtime');
  pushTag(nativeTag(build.channel, build.platform, build.fingerprint), build.gitCommit);
  if (failure !== undefined) {
    throw new ReleaseError(
      `The store has the build and the tag is pushed, but the embedded update wasn't recorded: ${failure}\n` +
        `Phones on this build get full bundles until it is. Retry: node scripts/member/build.ts --record-embedded ${outDir}`,
    );
  }
}

// iOS ---------------------------------------------------------------------------------------------------------------

const HERO_DIR = join(MEMBER_DIR, 'assets', 'apple-tap-to-pay');

/** The files of Apple's Hero tile (hero.ts) that `dir` lacks. */
function missingHeroFiles(dir: string): string[] {
  return Object.values(HERO_ASSETS)
    .map(({ file }) => file)
    .filter((file) => !existsSync(join(dir, file)));
}

/**
 * Apple's Hero tile (the Tap to Pay on iPhone Marketing Toolkit, in Catalan) is gitignored, so it's only on the Mac it
 * was copied to (docs/ops/mobile.md › 5d), never in CI. Without it, plugins/with-apple-tap-to-pay-assets.ts copies
 * nothing and the announcement falls back to text, which isn't what Apple reviewed: an upload refuses that, a local
 * build only warns.
 */
function appleTapToPayImages(upload: boolean): void {
  const missing = missingHeroFiles(HERO_DIR);
  if (missing.length === 0) return;
  const message = `Apple's Hero tile isn't in ${HERO_DIR} (${missing.join(', ')}): iPhone Tap to Pay builds are made on the Mac that has it (docs/ops/mobile.md › 5d).`;
  if (upload) throw new ReleaseError(message);
  warn(`${message}\n(Not uploading, so this only warns.)`);
}

async function buildIos(
  options: Options,
  app: IosApp,
  env: Env,
  hash: string,
  outDir: string,
  scratch: Scratch,
  expectation: BuildExpectation,
): Promise<{
  readonly binary: string;
  readonly mapping: undefined;
  readonly manifest: string;
  readonly bundle: string;
}> {
  const signing = iosSigning(scratch, app.bundleId);
  const profile = readProfile(signing.profilePath, scratch);
  checkProfile(profile, app.bundleId, new Date(), expectation.iphoneTapToPay === true);

  step('Signing identity');
  const keychain = new TempKeychain(scratch, randomBytes(24).toString('hex'));
  const forget = onInterrupt(() => {
    keychain.dispose();
  });
  let ipa: string;
  try {
    // First of all: importing registers the certificate holder's name for redaction, before any tool can print it.
    const identity = keychain.importP12(signing);

    step('Prebuild');
    prebuild('ios', env);
    await runStreaming('pod', ['install'], { cwd: join(MEMBER_DIR, 'ios'), env });
    const project = xcodeProjectName();
    setManualSigning(project, profile.name, identity);
    installProfile(signing.profilePath, profile);

    step('Archive and export');
    const paths = await archiveAndExport({
      project,
      env: { ...env, EXPO_UPDATES_FINGERPRINT_OVERRIDE: hash },
      keychain,
      identity,
      bundleId: app.bundleId,
      profileName: profile.name,
      outDir,
      scratch,
    });
    ipa = paths.ipa;
  } finally {
    keychain.dispose();
    forget();
  }

  step('Check the IPA');
  const contents = inspectIpa(ipa, scratch);
  const facts: BinaryFacts = {
    appId: contents.bundleId,
    buildNumber: contents.buildNumber,
    fingerprint: contents.fingerprint,
    updatesUrl: contents.updatesUrl,
    codeSigningKeyId: contents.codeSigningKeyId,
    apsEnvironment: contents.apsEnvironment,
    getTaskAllow: contents.getTaskAllow,
    tapToPayEntitlement: contents.tapToPayEntitlement,
  };
  report(facts, { ...expectation, fingerprint: hash }, options.upload);
  if (expectation.iphoneTapToPay === true) {
    const missing = missingHeroFiles(contents.app);
    if (missing.length === 0) log("  Tap to Pay on iPhone: entitled, with Apple's Hero tile.");
    else {
      const message = `The IPA lacks Apple's Hero tile (${missing.join(', ')}).`;
      if (options.upload) throw new ReleaseError(message);
      warn(message);
    }
  }
  return { binary: ipa, mapping: undefined, manifest: contents.manifest, bundle: contents.bundle };
}

// Android -----------------------------------------------------------------------------------------------------------

function buildAndroid(
  options: Options,
  app: AndroidApp,
  env: Env,
  hash: string,
  outDir: string,
  scratch: Scratch,
  expectation: BuildExpectation,
): {
  readonly binary: string;
  readonly mapping: string | undefined;
  readonly manifest: string;
  readonly bundle: string;
} {
  const signing = androidSigning(scratch, app.packageName);
  if (googleServicesPath() === undefined) {
    throw new ReleaseError('No google-services.json (GOOGLE_SERVICES_JSON or .secrets/): the build would get no push.');
  }

  step('Prebuild');
  prebuild('android', env);

  step('Bundle');
  const paths = bundleRelease({ ...env, EXPO_UPDATES_FINGERPRINT_OVERRIDE: hash }, signing);
  const binary = join(outDir, `${app.packageName}-${String(expectation.buildNumber)}.aab`);
  copyFileSync(paths.aab, binary);
  const mapping = paths.mapping === undefined ? undefined : join(outDir, 'mapping.txt');
  if (paths.mapping !== undefined && mapping !== undefined) copyFileSync(paths.mapping, mapping);
  log(`  google-services processed (${basename(paths.googleServicesValues)}).`);

  step('Check the AAB');
  const signer = aabSignerSha256(binary);
  if (signer !== keystoreSha256(signing)) {
    throw new ReleaseError(`The AAB is signed by ${signer}, not the upload key: Play would refuse it.`);
  }
  log(`  signed with the upload key (SHA-256 ${signer.slice(0, 23)}…).`);
  const ids = gradleIds();
  const contents = inspectAab(binary, scratch);
  const facts: BinaryFacts = {
    appId: ids.applicationId,
    buildNumber: String(ids.versionCode),
    fingerprint: contents.fingerprint,
    ...updatesMetaData(),
    tapToPayInConfig: contents.tapToPay,
    contactlessLayout: contents.contactlessLayout,
  };
  report(facts, { ...expectation, fingerprint: hash }, options.upload);
  if (expectation.androidTapToPay === true) log("  Tap to Pay: on, with Stripe's Tap to Pay layout.");
  return { binary, mapping, manifest: contents.manifest, bundle: contents.bundle };
}

function report(
  facts: BinaryFacts,
  expected: BuildExpectation & { readonly fingerprint: string },
  strict: boolean,
): void {
  const problems = binaryProblems(facts, expected);
  if (problems.length === 0) {
    log(
      `  ${facts.appId} (${facts.buildNumber}): runtime ${facts.fingerprint}, updates from ${facts.updatesUrl ?? '?'}.`,
    );
    return;
  }
  // The embedded runtime is always checked: a build that can't take its updates must never ship.
  const fatal = strict || facts.fingerprint !== expected.fingerprint || facts.appId !== expected.appId;
  const message = `The built binary is wrong:\n- ${problems.join('\n- ')}`;
  if (fatal) throw new ReleaseError(message);
  warn(`${message}\n(Not uploading, so this only warns.)`);
}

// Main --------------------------------------------------------------------------------------------------------------

function parseOptions(): Options | { readonly recordEmbedded: string } {
  const { values } = parseArgs({
    options: {
      variant: { type: 'string' },
      platform: { type: 'string' },
      upload: { type: 'boolean', default: false },
      out: { type: 'string' },
      'allow-dirty': { type: 'boolean', default: false },
      'record-embedded': { type: 'string' },
    },
  });
  if (values['record-embedded'] !== undefined) return { recordEmbedded: values['record-embedded'] };
  const { variant, platform } = values;
  if (!isVariant(variant) || !isPlatform(platform)) throw new ReleaseError(USAGE);
  return { variant, platform, upload: values.upload, outDir: values.out, allowDirty: values['allow-dirty'] };
}

function checkRevision(options: Options, channel: Channel): Revision {
  const rev = revision();
  if (!rev.dirty) return rev;
  if (options.upload && channel === 'production' && !options.allowDirty) {
    throw new ReleaseError(
      'The working tree has uncommitted changes. A production build names a commit: commit first, or pass --allow-dirty.',
    );
  }
  warn(`The working tree has uncommitted changes: this build isn't exactly ${rev.commit.slice(0, 12)}.`);
  return rev;
}

function uploadCredentials(options: Options, channel: Channel, scratch: Scratch): UploadCredentials | undefined {
  if (!options.upload) return undefined;
  return {
    ...(options.platform === 'ios' ? { asc: ascKey(scratch) } : { play: playServiceAccount() }),
    publishToken: publishToken(channel),
  };
}

async function upload(
  build: BuildJson,
  app: IosApp | AndroidApp,
  credentials: UploadCredentials,
  mapping: string | undefined,
  outDir: string,
): Promise<void> {
  if ('bundleId' in app) {
    if (credentials.asc === undefined) throw new ReleaseError('No App Store Connect key.');
    step(`Upload to App Store Connect (app ${app.ascAppId})`);
    const result = uploadIpa(build.binary, credentials.asc);
    log(`  uploaded${result.deliveryId === undefined ? '' : `, delivery ${result.deliveryId}`}.`);
    await afterStore(build, credentials.publishToken, outDir);
    step('TestFlight');
    const client = new AscClient(credentials.asc);
    const processed = await waitForProcessing(client, app.ascAppId, build.buildNumber);
    await distribute(client, app.ascAppId, processed.id, app.externalGroup);
    return;
  }
  if (credentials.play === undefined) throw new ReleaseError('No Play service account.');
  step(`Upload to Play (${app.packageName}, ${app.track} track)`);
  const aab = readFileSync(build.binary);
  await uploadToPlay(new PlayClient(await playAccessToken(credentials.play)), {
    packageName: app.packageName,
    track: app.track,
    versionCode: build.buildNumber,
    aab,
    aabSha256Hex: createHash('sha256').update(aab).digest('hex'),
    mapping: mapping === undefined ? undefined : readFileSync(mapping),
  });
  await afterStore(build, credentials.publishToken, outDir);
}

async function build(options: Options): Promise<void> {
  const started = Date.now();
  const { variant, platform } = options;
  const channel = channelOf(variant);
  const app = storeApp(variant, platform);
  const appId = 'bundleId' in app ? app.bundleId : app.packageName;
  const rev = checkRevision(options, channel);
  const buildNumber = buildNumberAt(new Date(started));
  // Absolute: xcodebuild runs in apps/member/ios.
  const outDir = resolve(
    options.outDir ?? join(ROOT, 'temp', 'member-builds', `${variant}-${platform}-${String(buildNumber)}`),
  );
  mkdirSync(outDir, { recursive: true });
  log(
    `Building ${appId} (${variant}, ${platform}) ${String(buildNumber)} at ${rev.commit.slice(0, 12)}${options.upload ? ', then uploading' : ''}.`,
  );

  const scratch = new Scratch();
  const forget = onInterrupt(() => {
    scratch.dispose();
  });
  try {
    const credentials = uploadCredentials(options, channel, scratch);
    const env = variantEnv(variant, { BUILD_NUMBER: String(buildNumber) });
    const config = appConfig(env, 'full').config;
    const expectation: BuildExpectation = {
      channel,
      platform,
      buildNumber,
      appId,
      ...(platform === 'ios'
        ? { iphoneTapToPay: config.ios?.entitlements?.[TAP_TO_PAY_ENTITLEMENT] === true }
        : { androidTapToPay: config.extra?.tapToPay?.android === true }),
    };

    step('Config');
    if (expectation.iphoneTapToPay === true) appleTapToPayImages(options.upload);
    const problems = configProblems(config, expectation);
    if (problems.length > 0) {
      const message = `app.config.ts doesn't give what this build needs:\n- ${problems.join('\n- ')}`;
      if (options.upload) throw new ReleaseError(message);
      warn(`${message}\n(Not uploading, so this only warns.)`);
    }

    step('Fingerprint');
    const hash = fingerprint(platform, env);
    log(`  ${hash}`);
    if (options.upload && remoteTagExists(nativeTag(channel, platform, hash))) {
      warn(`origin already has a ${channel} ${platform} build for ${hash}: building another one.`);
    }

    const built =
      'bundleId' in app
        ? await buildIos(options, app, env, hash, outDir, scratch, expectation)
        : buildAndroid(options, app, env, hash, outDir, scratch, expectation);

    const embedded = readEmbedded(built.manifest, built.bundle);
    const bundleCopy = join(outDir, platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle');
    copyFileSync(built.bundle, bundleCopy);
    const record: BuildJson = BuildJson.parse({
      variant,
      platform,
      channel,
      buildNumber,
      fingerprint: hash,
      gitCommit: rev.commit,
      dirty: rev.dirty,
      binary: built.binary,
      embedded: { id: embedded.id, launchAssetHash: embedded.launchAssetHash, bundle: bundleCopy },
      builtAt: new Date().toISOString(),
    });
    writeFileSync(join(outDir, 'build.json'), `${JSON.stringify(record, null, 2)}\n`);

    step('Fingerprint, again');
    const after = fingerprint(platform, env);
    if (after !== hash) {
      warn(
        `The fingerprint changed during the build (${after}): something it hashes was written. The binary embeds ${hash}, ` +
          'which is what updates from a clean checkout compute.',
      );
    }

    log(
      `\nBuilt in ${minutes(started)}: ${record.binary}\n  runtime ${hash}\n  embedded update ${embedded.id} (bundle ${embedded.launchAssetHash})`,
    );
    if (credentials === undefined) return;
    await upload(record, app, credentials, built.mapping, outDir);
    log(`\nDone in ${minutes(started)}.`);
  } finally {
    scratch.dispose();
    forget();
  }
}

async function recordAgain(dir: string): Promise<void> {
  const file = join(dir, 'build.json');
  if (!existsSync(file)) throw new ReleaseError(`No build.json in ${dir}.`);
  const record = BuildJson.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (record.dirty) warn(`This build was made from uncommitted changes at ${record.gitCommit.slice(0, 12)}.`);
  await recordEmbedded(record.channel, publishToken(record.channel), record);
}

async function main(): Promise<void> {
  const options = parseOptions();
  if ('recordEmbedded' in options) {
    await recordAgain(options.recordEmbedded);
    return;
  }
  await build(options);
}

try {
  await main();
} catch (error) {
  // Redacted, a bug's stack included: CI logs are public (lib/proc.ts › redactEverywhere).
  console.error(`\n${describeError(error, !(error instanceof ReleaseError))}`);
  process.exitCode = 1;
}
