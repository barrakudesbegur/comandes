/**
 * The Android build, as EAS Build makes it (builds.md › Q1): `gradlew :app:bundleRelease`, signed with the upload key
 * through AGP's `android.injected.signing.*` properties (no Gradle code). The AAB is checked before any upload.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { z } from 'zod';

import { commandEnv, MEMBER_DIR, ReleaseError, type Env } from './config.ts';
import { capture, run } from './proc.ts';
import type { AndroidSigning, Scratch } from './secrets.ts';

/** The JDK 17 on the Mac (Homebrew's keg-only openjdk@17); CI's setup-java sets JAVA_HOME itself. */
const MAC_JAVA_HOME = '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home';

export function javaHome(): string {
  const fromEnv = process.env['JAVA_HOME'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  if (existsSync(MAC_JAVA_HOME)) return MAC_JAVA_HOME;
  throw new ReleaseError('No JDK: set JAVA_HOME (JDK 17), or `brew install openjdk@17` on the Mac.');
}

/** The Android SDK: ANDROID_HOME (CI), else Android Studio's default folder on the Mac. */
export function androidHome(): string {
  const fromEnv = process.env['ANDROID_HOME'] ?? process.env['ANDROID_SDK_ROOT'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  const studio = join(homedir(), 'Library', 'Android', 'sdk');
  if (existsSync(studio)) return studio;
  throw new ReleaseError('No Android SDK: set ANDROID_HOME.');
}

/**
 * The build JVM's memory. The template's `-Xmx2048m -XX:MaxMetaspaceSize=512m` ran out of Metaspace on the release
 * build (R8 and lint, 5 Dec); EAS's builders set their own. From the command line, so no Gradle file changes.
 */
export const GRADLE_JVM_ARGS = '-Xmx6g -XX:MaxMetaspaceSize=2g -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8';

export function signingProperties(signing: AndroidSigning): string[] {
  return [
    `-Pandroid.injected.signing.store.file=${signing.keystorePath}`,
    `-Pandroid.injected.signing.store.password=${signing.keystorePassword}`,
    `-Pandroid.injected.signing.key.alias=${signing.keyAlias}`,
    `-Pandroid.injected.signing.key.password=${signing.keyPassword}`,
  ];
}

export interface AndroidBuildPaths {
  readonly aab: string;
  readonly mapping: string | undefined;
  readonly googleServicesValues: string;
}

const ANDROID_DIR = join(MEMBER_DIR, 'android');

export function bundleRelease(env: Env, signing: AndroidSigning): AndroidBuildPaths {
  const javaHomeDir = javaHome();
  run(
    join(ANDROID_DIR, 'gradlew'),
    [
      ':app:bundleRelease',
      '--no-daemon',
      '--console=plain',
      `-Dorg.gradle.jvmargs=${GRADLE_JVM_ARGS}`,
      ...signingProperties(signing),
    ],
    {
      cwd: ANDROID_DIR,
      env: { ...env, JAVA_HOME: javaHomeDir, ANDROID_HOME: androidHome() },
      redact: [signing.keystorePassword, signing.keyPassword, signing.keyAlias],
    },
  );
  const aab = join(ANDROID_DIR, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
  if (!existsSync(aab)) throw new ReleaseError(`Gradle wrote no ${aab}.`);
  const mapping = join(ANDROID_DIR, 'app', 'build', 'outputs', 'mapping', 'release', 'mapping.txt');
  return { aab, mapping: existsSync(mapping) ? mapping : undefined, googleServicesValues: googleServicesValues() };
}

/** google-services' generated values: proof Firebase (FCM push) went into this build. */
function googleServicesValues(): string {
  const generated = join(ANDROID_DIR, 'app', 'build', 'generated', 'res');
  const dir = existsSync(generated)
    ? readdirSync(generated).find((name) => name.toLowerCase() === 'processreleasegoogleservices')
    : undefined;
  const values = dir === undefined ? undefined : join(generated, dir, 'values', 'values.xml');
  if (values === undefined || !existsSync(values) || !readFileSync(values, 'utf8').includes('google_app_id')) {
    throw new ReleaseError(
      "processReleaseGoogleServices didn't run: this build would get no push (FCM). Is GOOGLE_SERVICES_JSON set?",
    );
  }
  return values;
}

/** What prebuild wrote into app/build.gradle: the package and version code Gradle built. */
export function gradleIds(): { readonly applicationId: string; readonly versionCode: number } {
  const gradle = readFileSync(join(ANDROID_DIR, 'app', 'build.gradle'), 'utf8');
  const applicationId = /applicationId\s+['"]([\w.]+)['"]/u.exec(gradle)?.[1];
  const versionCode = /versionCode\s+(\d+)/u.exec(gradle)?.[1];
  if (applicationId === undefined || versionCode === undefined) {
    throw new ReleaseError('No applicationId or versionCode in android/app/build.gradle.');
  }
  return { applicationId, versionCode: Number(versionCode) };
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** One `<meta-data android:name=… android:value=…/>` of an AndroidManifest.xml. */
export function manifestMetaData(xml: string, name: string): string | undefined {
  for (const match of xml.matchAll(/<meta-data\b[^>]*>/gu)) {
    const tag = match[0];
    if (!tag.includes(`android:name="${name}"`)) continue;
    const value = /android:value="([^"]*)"/u.exec(tag)?.[1];
    return value === undefined ? undefined : decodeXml(value);
  }
  return undefined;
}

/** The update URL and signing key id prebuild wrote into the app's AndroidManifest.xml. */
export function updatesMetaData(): {
  readonly updatesUrl: string | undefined;
  readonly codeSigningKeyId: string | undefined;
} {
  const xml = readFileSync(join(ANDROID_DIR, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const metadata = manifestMetaData(xml, 'expo.modules.updates.CODE_SIGNING_METADATA');
  const parsed = metadata === undefined ? undefined : z.object({ keyid: z.string() }).safeParse(JSON.parse(metadata));
  return {
    updatesUrl: manifestMetaData(xml, 'expo.modules.updates.EXPO_UPDATE_URL'),
    codeSigningKeyId: parsed?.success === true ? parsed.data.keyid : undefined,
  };
}

/** `keytool`'s SHA-256 of a certificate, from its output. */
export function sha256FromKeytool(output: string): string | undefined {
  return /SHA-?256:\s*([0-9A-F:]{95})/iu.exec(output)?.[1]?.toUpperCase();
}

/** The upload certificate's SHA-256: the AAB's signer must be this one, or Play refuses the bundle. */
export function keystoreSha256(signing: AndroidSigning): string {
  const keytool = join(javaHome(), 'bin', 'keytool');
  const output = capture(
    keytool,
    [
      '-list',
      '-v',
      '-keystore',
      signing.keystorePath,
      '-alias',
      signing.keyAlias,
      '-storepass:env',
      'COMANDES_STOREPASS',
    ],
    { quiet: true, env: commandEnv(process.env, {}, { COMANDES_STOREPASS: signing.keystorePassword }) },
  );
  const sha = sha256FromKeytool(output);
  if (sha === undefined) throw new ReleaseError("keytool didn't print the upload certificate's SHA-256.");
  return sha;
}

export function aabSignerSha256(aab: string): string {
  const keytool = join(javaHome(), 'bin', 'keytool');
  const sha = sha256FromKeytool(capture(keytool, ['-printcert', '-jarfile', aab], { quiet: true }));
  if (sha === undefined) throw new ReleaseError("The AAB isn't signed (keytool -printcert found no certificate).");
  return sha;
}

export interface AabContents {
  readonly fingerprint: string;
  readonly manifest: string;
  readonly bundle: string;
  /** The embedded app config's `extra.tapToPay.android`: the app offers Tap to Pay (TapToPayProvider). */
  readonly tapToPay: boolean;
  /** Stripe's Tap to Pay screen is in the bundle (`res/layout/activity_contactless_payment.xml`). */
  readonly contactlessLayout: boolean;
}

/**
 * Stripe's Tap to Pay activity inflates this layout from code R8 can't see. Stripe's keep rule holds it up to AGP 9.3;
 * R8 9.4 drops it (stripe/stripe-terminal-android#760, app.config.ts › expo-build-properties).
 */
export const CONTACTLESS_LAYOUT = 'base/res/layout/activity_contactless_payment.xml';

const EmbeddedTapToPay = z
  .object({ extra: z.object({ tapToPay: z.object({ android: z.boolean() }) }) })
  .transform((config) => config.extra.tapToPay.android)
  .catch(false);

/**
 * Unpacks the AAB's assets: the embedded runtime (`fingerprint`), update (`app.manifest`), bundle and app config;
 * and lists its entries for Stripe's Tap to Pay layout.
 */
export function inspectAab(aab: string, scratch: Scratch): AabContents {
  const dir = scratch.path('aab');
  run('unzip', ['-q', '-o', aab, 'base/assets/*', '-d', dir], { quiet: true });
  const assets = join(dir, 'base', 'assets');
  const path = (name: string): string => {
    const file = join(assets, name);
    if (!existsSync(file)) throw new ReleaseError(`The AAB has no base/assets/${name}.`);
    return file;
  };
  const entries = capture('unzip', ['-Z1', aab], { quiet: true }).split('\n');
  return {
    fingerprint: readFileSync(path('fingerprint'), 'utf8').trim(),
    manifest: path('app.manifest'),
    bundle: path('index.android.bundle'),
    tapToPay: EmbeddedTapToPay.parse(JSON.parse(readFileSync(path('app.config'), 'utf8'))),
    contactlessLayout: entries.includes(CONTACTLESS_LAYOUT),
  };
}
