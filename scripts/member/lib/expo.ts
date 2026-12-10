/**
 * The Expo tools the releases keep (ADR 0016): `@expo/fingerprint` through expo-updates' CLI, and the Expo CLI for
 * `prebuild`, `export` and `config`. They're resolved from apps/member, the versions its builds use, and always run
 * with a variant's environment (config.ts › commandEnv), so the build and the update hash the same config.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { z } from 'zod';

import { RuntimeVersion } from '../../../apps/updates/src/records.ts';
import {
  assertFingerprint,
  commandEnv,
  MEMBER_DIR,
  readVariant,
  ReleaseError,
  type Env,
  type Platform,
  type Variant,
} from './config.ts';
import { capture, run } from './proc.ts';
import { googleServicesPath } from './secrets.ts';

const memberRequire = createRequire(join(MEMBER_DIR, 'package.json'));

export const EXPO_UPDATES_CLI = join(dirname(memberRequire.resolve('expo-updates/package.json')), 'bin', 'cli.js');
export const EXPO_CLI = join(dirname(memberRequire.resolve('expo/package.json')), 'bin', 'cli');

/** Loads a module the way apps/member resolves it (`@expo/config-plugins`: prebuild's own copy). */
export function requireFromMember(id: string): unknown {
  const loaded: unknown = memberRequire(id);
  return loaded;
}

/** The environment of every Expo command for a variant, with Firebase's file when it's here. */
export function variantEnv(variant: Variant, extra: Env = {}): Env {
  const googleServices = googleServicesPath();
  return commandEnv(process.env, readVariant(variant), {
    ...(googleServices === undefined ? {} : { GOOGLE_SERVICES_JSON: googleServices }),
    ...extra,
  });
}

const FingerprintOutput = z.object({ hash: z.string(), sources: z.array(z.unknown()) });

function lastJsonLine(stdout: string, what: string): unknown {
  const line = stdout
    .trim()
    .split('\n')
    .reverse()
    .find((candidate) => candidate.startsWith('{'));
  if (line === undefined) throw new ReleaseError(`${what} printed no JSON:\n${stdout}`);
  return JSON.parse(line);
}

/** `expo-updates fingerprint:generate`: the hash a build embeds as its runtime version. */
export function fingerprint(platform: Platform, env: Env): string {
  const stdout = capture(process.execPath, [EXPO_UPDATES_CLI, 'fingerprint:generate', '--platform', platform], {
    cwd: MEMBER_DIR,
    env,
  });
  const { hash } = FingerprintOutput.parse(lastJsonLine(stdout, 'fingerprint:generate'));
  return assertFingerprint(hash);
}

const RuntimeOutput = z.object({ runtimeVersion: RuntimeVersion.nullable() });

/** `expo-updates runtimeversion:resolve`: the runtime an update is for (the same fingerprint policy). */
export function runtimeVersion(platform: Platform, env: Env): string {
  const stdout = capture(process.execPath, [EXPO_UPDATES_CLI, 'runtimeversion:resolve', '--platform', platform], {
    cwd: MEMBER_DIR,
    env,
  });
  const { runtimeVersion: runtime } = RuntimeOutput.parse(lastJsonLine(stdout, 'runtimeversion:resolve'));
  if (runtime === null) throw new ReleaseError('app.config.ts gives no runtime version.');
  return runtime;
}

const PublicConfig = z.looseObject({
  name: z.string(),
  version: z.string(),
  ios: z
    .looseObject({
      bundleIdentifier: z.string().optional(),
      buildNumber: z.string().optional(),
      entitlements: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
  android: z.looseObject({ package: z.string().optional(), versionCode: z.number().optional() }).optional(),
  extra: z.looseObject({ tapToPay: z.looseObject({ ios: z.boolean(), android: z.boolean() }).optional() }).optional(),
  updates: z
    .looseObject({
      url: z.string().optional(),
      codeSigningCertificate: z.string().optional(),
      codeSigningMetadata: z.looseObject({ keyid: z.string().optional(), alg: z.string().optional() }).optional(),
    })
    .optional(),
});
export type PublicConfig = z.infer<typeof PublicConfig>;

/**
 * The evaluated app config. `public` is what a build embeds and an update carries as `extra.expoClient`; it leaves
 * out the code signing settings, so `full` is the one to check them in.
 */
export function appConfig(
  env: Env,
  type: 'public' | 'full',
): { readonly config: PublicConfig; readonly raw: Readonly<Record<string, unknown>> } {
  const args = [EXPO_CLI, 'config', ...(type === 'public' ? ['--type', 'public'] : []), '--json'];
  const stdout = capture(process.execPath, args, { cwd: MEMBER_DIR, env });
  const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(stdout));
  return { config: PublicConfig.parse(raw), raw };
}

/** `expo prebuild --clean` for one platform. `--no-install`: dependencies come from scripts/dep.sh only. */
export function prebuild(platform: Platform, env: Env): void {
  run(process.execPath, [EXPO_CLI, 'prebuild', '--platform', platform, '--clean', '--no-install'], {
    cwd: MEMBER_DIR,
    env,
  });
}

/**
 * `expo export`'s flags for a platform, so its Hermes bytecode matches the bundle inside that platform's builds, and
 * a phone's first update is a patch of a few hundred bytes instead of a few hundred kilobytes (measured 5 Dec: 262 B
 * against 828 KiB on Android).
 * - Android: React Native's Gradle plugin compiles with `hermesc -O -output-source-map` (its default `hermesFlags`),
 *   which moves the debug info into the map: 7.4 MB instead of 9.0 MB. `expo export` passes `-output-source-map`
 *   only when it writes source maps, hence `--source-maps`.
 * - iOS: react-native-xcode.sh adds `-output-source-map` only with SOURCEMAP_FILE, which our builds don't set.
 * What still differs is the bundle's last two comments (`sourceMappingURL`, `debugId`): Hermes stores a SHA-1 of the
 * source text in the bytecode's header and footer, so 40 bytes can never match.
 */
export function exportFlags(platform: Platform): string[] {
  return platform === 'android' ? ['--source-maps'] : [];
}

/** `expo export` for one platform (Hermes bytecode, as in the builds), into `outputDir`. */
export function exportUpdate(platform: Platform, env: Env, outputDir: string): void {
  run(
    process.execPath,
    [EXPO_CLI, 'export', '--platform', platform, '--output-dir', outputDir, '--clear', ...exportFlags(platform)],
    { cwd: MEMBER_DIR, env },
  );
}
