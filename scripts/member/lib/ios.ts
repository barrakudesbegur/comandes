/**
 * The iPhone build, as EAS Build makes it (builds.md › Q1 and Q2): manual signing on the app target only, with the
 * distribution certificate in a temporary keychain and the App Store profile, then `xcodebuild archive` and
 * `-exportArchive`. The finished IPA is checked before anything is uploaded.
 */
import { X509Certificate } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { z } from 'zod';

import { TAP_TO_PAY_ENTITLEMENT } from './checks.ts';
import { APPLE_TEAM_ID, MEMBER_DIR, ReleaseError, type Env } from './config.ts';
import { requireFromMember } from './expo.ts';
import { attempt, capture, log, redactEverywhere, run, runStreaming } from './proc.ts';
import type { IosSigning, Scratch } from './secrets.ts';

// Plists ------------------------------------------------------------------------------------------------------------

/** One value from a plist (`plutil -extract … raw`), or undefined when it isn't there. */
export function plistValue(path: string, keyPath: string): string | undefined {
  const result = attempt('plutil', ['-extract', keyPath, 'raw', '-o', '-', path], { quiet: true });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

const PlistDictionary = z.record(z.string(), z.unknown());

/**
 * A plist dictionary as JSON: the root, or the one at `keyPath`. For keys with dots in them (entitlements), which
 * `plutil -extract` would read as a path. Empty when it isn't there.
 */
export function plistDictionary(path: string, keyPath?: string): Readonly<Record<string, unknown>> {
  const args = keyPath === undefined ? ['-convert', 'json'] : ['-extract', keyPath, 'json'];
  const result = attempt('plutil', [...args, '-o', '-', path], { quiet: true });
  return result.status === 0 ? PlistDictionary.parse(JSON.parse(result.stdout)) : {};
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** `-exportArchive`'s options: App Store Connect, manual signing, our build number kept as it is. */
export function exportOptionsPlist(options: {
  readonly signingCertificate: string;
  readonly bundleId: string;
  readonly profileName: string;
  readonly teamId: string;
}): string {
  const string = (key: string, value: string): string => `  <key>${key}</key>\n  <string>${escapeXml(value)}</string>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    string('method', 'app-store-connect'),
    string('destination', 'export'),
    string('signingStyle', 'manual'),
    string('signingCertificate', options.signingCertificate),
    string('teamID', options.teamId),
    '  <key>provisioningProfiles</key>',
    '  <dict>',
    `    <key>${escapeXml(options.bundleId)}</key>`,
    `    <string>${escapeXml(options.profileName)}</string>`,
    '  </dict>',
    '  <key>manageAppVersionAndBuildNumber</key>',
    '  <false/>',
    '  <key>uploadSymbols</key>',
    '  <true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// The profile -------------------------------------------------------------------------------------------------------

export interface Profile {
  readonly name: string;
  readonly uuid: string;
  readonly teamId: string;
  readonly applicationIdentifier: string;
  readonly apsEnvironment: string | undefined;
  readonly expires: Date;
  readonly hasDevices: boolean;
  /** It carries Tap to Pay on iPhone's entitlement: made after Apple granted it for distribution. */
  readonly tapToPay: boolean;
}

export function readProfile(path: string, scratch: Scratch): Profile {
  const plist = scratch.write('profile.plist', capture('security', ['cms', '-D', '-i', path], { quiet: true }));
  const required = (keyPath: string): string => {
    const value = plistValue(plist, keyPath);
    if (value === undefined || value === '') throw new ReleaseError(`The provisioning profile has no ${keyPath}.`);
    return value;
  };
  return {
    name: required('Name'),
    uuid: required('UUID'),
    teamId: required('TeamIdentifier.0'),
    applicationIdentifier: required('Entitlements.application-identifier'),
    apsEnvironment: plistValue(plist, 'Entitlements.aps-environment'),
    expires: new Date(required('ExpirationDate')),
    hasDevices:
      plistValue(plist, 'ProvisionedDevices.0') !== undefined || plistValue(plist, 'ProvisionsAllDevices') === 'true',
    tapToPay: plistDictionary(plist, 'Entitlements')[TAP_TO_PAY_ENTITLEMENT] === true,
  };
}

/**
 * A profile fit for an App Store build of this app: our team, this bundle id, push, not expired, no devices, and
 * Tap to Pay on iPhone's entitlement when the build asks for it.
 */
export function checkProfile(profile: Profile, bundleId: string, now: Date, tapToPay: boolean): void {
  const problems: string[] = [];
  if (profile.teamId !== APPLE_TEAM_ID) problems.push(`team ${profile.teamId}, not ${APPLE_TEAM_ID}`);
  if (profile.applicationIdentifier !== `${APPLE_TEAM_ID}.${bundleId}`) {
    problems.push(`it's for ${profile.applicationIdentifier}, not ${APPLE_TEAM_ID}.${bundleId}`);
  }
  if (profile.apsEnvironment !== 'production') {
    problems.push(`aps-environment is ${profile.apsEnvironment ?? 'missing'}`);
  }
  if (profile.expires <= now) problems.push(`it expired on ${profile.expires.toISOString()}`);
  if (profile.hasDevices) problems.push("it lists devices (ad hoc), it isn't an App Store profile");
  if (tapToPay && !profile.tapToPay) {
    problems.push(
      `it lacks ${TAP_TO_PAY_ENTITLEMENT}, which this build asks for: make a new App Store profile (docs/ops/mobile.md › Credentials)`,
    );
  }
  if (problems.length > 0) {
    throw new ReleaseError(`The provisioning profile «${profile.name}» won't do: ${problems.join('; ')}.`);
  }
}

/** Where Xcode 16 and later look for profiles (Apple DTS, forums thread 800474). */
export function installProfile(path: string, profile: Profile): void {
  const dir = join(homedir(), 'Library', 'Developer', 'Xcode', 'UserData', 'Provisioning Profiles');
  mkdirSync(dir, { recursive: true });
  copyFileSync(path, join(dir, `${profile.uuid}.mobileprovision`));
  log(`  profile «${profile.name}» (${profile.uuid}) installed.`);
}

// The keychain ------------------------------------------------------------------------------------------------------

/** Lists the user's keychain search list. */
function searchList(): string[] {
  return capture('security', ['list-keychains', '-d', 'user'], { quiet: true })
    .split('\n')
    .map((line) => line.trim().replace(/^"|"$/gu, ''))
    .filter((line) => line !== '');
}

/** Apple's signing certificates' common names: `<kind>: <holder> (<team id>)`. */
const SIGNING_NAME =
  /^(?:Apple|iPhone|iOS|Mac) (?:Distribution|Development|Developer)(?: [A-Za-z]+)?: (.+) \([A-Z0-9]{10}\)$/u;

/**
 * The strings in an Apple signing certificate's subject that name its holder: the common name, the holder's name
 * inside it, and the organisation (on a personal team, the person again). Apple's own certificates (the WWDR
 * intermediate a .p12 may carry) name nobody and give nothing.
 */
export function holderStrings(subject: string): string[] {
  const fields = new Map<string, string>();
  for (const line of subject.split('\n')) {
    const equals = line.indexOf('=');
    if (equals > 0) fields.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
  }
  const commonName = fields.get('CN') ?? '';
  const holder = SIGNING_NAME.exec(commonName)?.[1];
  if (holder === undefined) return [];
  const organisation = fields.get('O');
  return [commonName, holder, ...(organisation === undefined || organisation === 'Apple Inc.' ? [] : [organisation])];
}

/** Every holder string of the certificates in `security find-certificate -a -p` output (PEM blocks). */
export function certificateHolders(pems: string): string[] {
  const blocks = pems.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu) ?? [];
  return blocks.flatMap((pem) => holderStrings(new X509Certificate(pem).subject));
}

/** A distribution identity: its kind (the certificate name's prefix) and SHA-1. */
export interface Identity {
  readonly kind: 'Apple Distribution' | 'iPhone Distribution' | 'iOS Distribution';
  readonly sha1: string;
}

/**
 * The one distribution identity in `security find-identity -v` output. EAS made ours as an «iPhone Distribution»
 * certificate (the older name); Xcode's newer ones are «Apple Distribution». Both sign App Store builds.
 */
export function distributionIdentity(findIdentityOutput: string): Identity {
  const found: Identity[] = [];
  for (const line of findIdentityOutput.split('\n')) {
    const match = /\b([0-9A-F]{40})\s+"(Apple Distribution|iPhone Distribution|iOS Distribution):/u.exec(line);
    const sha1 = match?.[1];
    const kind = match?.[2];
    if (sha1 === undefined) continue;
    if (kind === 'Apple Distribution' || kind === 'iPhone Distribution' || kind === 'iOS Distribution') {
      found.push({ kind, sha1 });
    }
  }
  const [identity, ...others] = found;
  if (identity === undefined || others.length > 0) {
    throw new ReleaseError(`The .p12 should hold one distribution identity; the keychain has ${String(found.length)}.`);
  }
  return identity;
}

/**
 * A keychain of its own for the distribution certificate, in the search list while the build runs. `dispose()`
 * puts the search list back and deletes it, whatever happened.
 */
export class TempKeychain {
  readonly path: string;
  readonly #password: string;
  readonly #original: readonly string[];
  #disposed = false;

  constructor(scratch: Scratch, password: string) {
    this.path = scratch.path('build.keychain-db');
    this.#password = password;
    this.#original = searchList();
    const redact = [password];
    run('security', ['create-keychain', '-p', password, this.path], { redact });
    try {
      run('security', ['set-keychain-settings', '-lut', '21600', this.path]);
      run('security', ['unlock-keychain', '-p', password, this.path], { redact });
      run('security', ['list-keychains', '-d', 'user', '-s', this.path, ...this.#original]);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  importP12(signing: IosSigning): Identity {
    run(
      'security',
      [
        'import',
        signing.p12Path,
        '-k',
        this.path,
        '-P',
        signing.p12Password,
        '-f',
        'pkcs12',
        '-T',
        '/usr/bin/codesign',
        '-T',
        '/usr/bin/security',
      ],
      { redact: [signing.p12Password] },
    );
    // Before anything else can print it: the certificate names its holder, a person (CI logs are public).
    const pems = capture('security', ['find-certificate', '-a', '-p', this.path], { quiet: true });
    redactEverywhere(certificateHolders(pems));
    // Lets codesign use the key without a prompt. Its output describes the key: not printed.
    const partition = attempt(
      'security',
      ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', this.#password, this.path],
      { quiet: true },
    );
    if (partition.status !== 0) {
      throw new ReleaseError(`security set-key-partition-list failed: ${partition.stderr.trim()}`);
    }
    const identity = distributionIdentity(
      capture('security', ['find-identity', '-v', '-p', 'codesigning', this.path], { quiet: true }),
    );
    // The identity's name carries the account holder's name: only its kind and SHA-1 are printed.
    log(`  ${identity.kind} identity ${identity.sha1} imported.`);
    return identity;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    attempt('security', ['list-keychains', '-d', 'user', '-s', ...this.#original], { quiet: true });
    if (existsSync(this.path)) attempt('security', ['delete-keychain', this.path], { quiet: true });
    log('  temporary keychain removed.');
  }
}

// The project -------------------------------------------------------------------------------------------------------

/** The generated project's name (prebuild names it after the app: `Comandes`, `Comandesprova`…). */
export function xcodeProjectName(): string {
  const iosDir = join(MEMBER_DIR, 'ios');
  const workspace = readdirSync(iosDir).find((name) => name.endsWith('.xcworkspace'));
  if (workspace === undefined) throw new ReleaseError('prebuild left no .xcworkspace in apps/member/ios.');
  return workspace.replace(/\.xcworkspace$/u, '');
}

type SetProvisioningProfile = (
  projectRoot: string,
  settings: {
    targetName?: string;
    appleTeamId: string;
    profileName: string;
    buildConfiguration?: string;
    codeSignIdentity?: string;
  },
) => void;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return (typeof value === 'object' || typeof value === 'function') && value !== null;
}

/** `IOSConfig.ProvisioningProfile.setProvisioningProfileForPbxproj`, from the copy prebuild uses. */
function setProvisioningProfileFunction(): SetProvisioningProfile {
  const plugins = requireFromMember('@expo/config-plugins');
  const ios = isRecord(plugins) ? plugins['IOSConfig'] : undefined;
  const profile = isRecord(ios) ? ios['ProvisioningProfile'] : undefined;
  const fn = isRecord(profile) ? profile['setProvisioningProfileForPbxproj'] : undefined;
  if (typeof fn !== 'function') {
    throw new ReleaseError(
      '@expo/config-plugins has no IOSConfig.ProvisioningProfile.setProvisioningProfileForPbxproj.',
    );
  }
  // `as` after the typeof check: the signature is @expo/config-plugins' published one (ProvisioningProfile.d.ts).
  return fn as SetProvisioningProfile;
}

/** Manual signing on the app target only, as EAS does: a global setting would reach the Pods targets too. */
export function setManualSigning(target: string, profileName: string, identity: Identity): void {
  setProvisioningProfileFunction()(MEMBER_DIR, {
    targetName: target,
    appleTeamId: APPLE_TEAM_ID,
    profileName,
    buildConfiguration: 'Release',
    // The certificate's SHA-1, not a selector: «iPhone Distribution» or «Apple Distribution» would match any such
    // certificate in the login keychain (it did, on the laptop), and the full name carries the holder's name.
    codeSignIdentity: identity.sha1,
  });
  log(`  manual signing on target ${target}: ${identity.kind} ${identity.sha1}, profile «${profileName}».`);
}

export interface IosBuildPaths {
  readonly archive: string;
  readonly exportDir: string;
  readonly ipa: string;
}

/**
 * `xcodebuild archive` with the variant's environment (Metro inlines EXPO_PUBLIC_* in the bundle phase, and
 * expo-updates embeds EXPO_UPDATES_FINGERPRINT_OVERRIDE), then `-exportArchive` to an IPA.
 */
export async function archiveAndExport(options: {
  readonly project: string;
  readonly env: Env;
  readonly keychain: TempKeychain;
  readonly identity: Identity;
  readonly bundleId: string;
  readonly profileName: string;
  readonly outDir: string;
  readonly scratch: Scratch;
}): Promise<IosBuildPaths> {
  const iosDir = join(MEMBER_DIR, 'ios');
  const archive = join(options.outDir, `${options.project}.xcarchive`);
  await runStreaming(
    'xcodebuild',
    [
      '-workspace',
      `${options.project}.xcworkspace`,
      '-scheme',
      options.project,
      '-configuration',
      'Release',
      '-destination',
      'generic/platform=iOS',
      '-archivePath',
      archive,
      // Inside ios/, which `prebuild --clean` deletes: each build starts clean.
      '-derivedDataPath',
      join(iosDir, 'build', 'DerivedData'),
      '-quiet',
      'archive',
      `OTHER_CODE_SIGN_FLAGS=--keychain ${options.keychain.path}`,
      'COMPILER_INDEX_STORE_ENABLE=NO',
    ],
    { cwd: iosDir, env: options.env },
  );
  const exportOptions = options.scratch.write(
    'ExportOptions.plist',
    exportOptionsPlist({
      bundleId: options.bundleId,
      profileName: options.profileName,
      teamId: APPLE_TEAM_ID,
      signingCertificate: options.identity.sha1,
    }),
  );
  const exportDir = join(options.outDir, 'export');
  await runStreaming(
    'xcodebuild',
    ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', exportOptions, '-exportPath', exportDir],
    {
      cwd: iosDir,
      env: options.env,
    },
  );
  const ipaName = readdirSync(exportDir).find((name) => name.endsWith('.ipa'));
  if (ipaName === undefined) throw new ReleaseError(`-exportArchive wrote no .ipa into ${exportDir}.`);
  return { archive, exportDir, ipa: join(exportDir, ipaName) };
}

// Checking the IPA --------------------------------------------------------------------------------------------------

export interface IpaContents {
  readonly app: string;
  readonly bundleId: string;
  readonly buildNumber: string;
  readonly fingerprint: string;
  readonly manifest: string;
  readonly bundle: string;
  readonly updatesUrl: string | undefined;
  readonly codeSigningKeyId: string | undefined;
  readonly apsEnvironment: string | undefined;
  readonly getTaskAllow: string | undefined;
  readonly tapToPayEntitlement: boolean;
}

function findFile(dir: string, name: string, prefer: string): string {
  const preferred = join(dir, prefer, name);
  if (existsSync(preferred)) return preferred;
  const found = readdirSync(dir, { recursive: true, encoding: 'utf8' }).find(
    (path) => path.endsWith(`/${name}`) || path === name,
  );
  if (found === undefined) throw new ReleaseError(`No ${name} in ${dir}.`);
  return join(dir, found);
}

/** Unpacks the IPA and reads what the checks need: ids, the embedded runtime and update, the entitlements. */
export function inspectIpa(ipa: string, scratch: Scratch): IpaContents {
  const unpacked = scratch.path('ipa');
  run('ditto', ['-x', '-k', ipa, unpacked], { quiet: true });
  const payload = join(unpacked, 'Payload');
  const appName = readdirSync(payload).find((name) => name.endsWith('.app'));
  if (appName === undefined) throw new ReleaseError('The IPA has no Payload/*.app.');
  const app = join(payload, appName);
  const info = join(app, 'Info.plist');
  run('codesign', ['--verify', '--strict', '--deep', app], { quiet: true });
  const entitlements = scratch.write(
    'entitlements.plist',
    capture('codesign', ['-d', '--entitlements', '-', '--xml', app], { quiet: true }),
  );
  const expoPlist = join(app, 'Expo.plist');
  return {
    app,
    bundleId: plistValue(info, 'CFBundleIdentifier') ?? '',
    buildNumber: plistValue(info, 'CFBundleVersion') ?? '',
    fingerprint: readFileSync(findFile(app, 'fingerprint', 'EXUpdates.bundle'), 'utf8').trim(),
    manifest: findFile(app, 'app.manifest', 'EXUpdates.bundle'),
    bundle: join(app, 'main.jsbundle'),
    updatesUrl: existsSync(expoPlist) ? plistValue(expoPlist, 'EXUpdatesURL') : undefined,
    codeSigningKeyId: existsSync(expoPlist) ? plistValue(expoPlist, 'EXUpdatesCodeSigningMetadata.keyid') : undefined,
    apsEnvironment: plistValue(entitlements, 'aps-environment'),
    getTaskAllow: plistValue(entitlements, 'get-task-allow'),
    tapToPayEntitlement: plistDictionary(entitlements)[TAP_TO_PAY_ENTITLEMENT] === true,
  };
}
