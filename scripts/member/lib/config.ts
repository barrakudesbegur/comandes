/**
 * The member app's release settings (docs/plan-expo-cloud.md, ADR 0016): channels, variants, the update Workers, the
 * stores, and the pure rules the scripts share (build numbers, tags, the environment each command gets).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import { Platform } from '../../../apps/updates/src/records.ts';

export { Platform };

export const ROOT = join(import.meta.dirname, '..', '..', '..');
export const MEMBER_DIR = join(ROOT, 'apps', 'member');
export const SECRETS_DIR = join(ROOT, '.secrets');

export class ReleaseError extends Error {
  override readonly name = 'ReleaseError';
}

export const CHANNELS = ['preview', 'production'] as const;
export type Channel = (typeof CHANNELS)[number];

/** One file per variant in `apps/member/variants/`: the build switches app.config.ts reads. */
export const VARIANTS = ['preview', 'production', 'production-personal'] as const;
export type Variant = (typeof VARIANTS)[number];

export const PLATFORMS = Platform.options;

export function isChannel(value: unknown): value is Channel {
  return CHANNELS.some((channel) => channel === value);
}

export function isVariant(value: unknown): value is Variant {
  return VARIANTS.some((variant) => variant === value);
}

export function isPlatform(value: unknown): value is Platform {
  return PLATFORMS.some((platform) => platform === value);
}

export function channelOf(variant: Variant): Channel {
  return variant === 'preview' ? 'preview' : 'production';
}

/**
 * The variant a channel's builds and updates use on a platform. Production's iPhone app lives on the personal Apple
 * team (`org.barrakudesbegur.comandes.personal`), so iOS takes `production-personal`; its fingerprint equals
 * production's, because fingerprint.config.cjs skips the bundle id.
 */
export function variantFor(channel: Channel, platform: Platform): Variant {
  if (channel === 'preview') return 'preview';
  return platform === 'ios' ? 'production-personal' : 'production';
}

/** Each channel's update Worker and signing key (plan › Decisions 2 and 3). */
export interface ChannelSettings {
  readonly workerOrigin: string;
  readonly keyId: string;
  readonly certificatePath: string;
}

export const CHANNEL_SETTINGS: Readonly<Record<Channel, ChannelSettings>> = {
  preview: {
    workerOrigin: 'https://comandes-updates-staging.barrakudesbegur.org',
    keyId: 'preview-2026',
    certificatePath: join(MEMBER_DIR, 'certs', 'preview', 'certificate.pem'),
  },
  production: {
    workerOrigin: 'https://comandes-updates.barrakudesbegur.org',
    keyId: 'production-2026',
    certificatePath: join(MEMBER_DIR, 'certs', 'production', 'certificate.pem'),
  },
};

/**
 * Testing only: publish to another update Worker, such as `npm run dev -w @comandes/updates` on this machine
 * (`COMANDES_UPDATES_ORIGIN=http://localhost:8788`). Phones never see it: builds carry `manifestUrl` below.
 */
export const ORIGIN_OVERRIDE = 'COMANDES_UPDATES_ORIGIN';

/** The update Worker the scripts publish to. */
export function updatesOrigin(channel: Channel): string {
  const override = process.env[ORIGIN_OVERRIDE];
  if (override === undefined || override === '') return CHANNEL_SETTINGS[channel].workerOrigin;
  if (!/^https?:\/\/[\w.:-]+$/u.test(override)) {
    throw new ReleaseError(`${ORIGIN_OVERRIDE} must be an origin, like http://localhost:8788.`);
  }
  console.error(
    `\n!!! ${ORIGIN_OVERRIDE}=${override}: publishing there, not to ${CHANNEL_SETTINGS[channel].workerOrigin}.`,
  );
  return override;
}

/** The URL the builds ask for updates (app.config.ts › updates.url). */
export function manifestUrl(channel: Channel): string {
  return `${CHANNEL_SETTINGS[channel].workerOrigin}/manifest`;
}

export const APPLE_TEAM_ID = 'QWUV9H4A3G';

export interface IosApp {
  readonly bundleId: string;
  /** The App Store Connect app's Apple ID. */
  readonly ascAppId: string;
  /** The external TestFlight group each build joins and is submitted to Beta App Review for, if any. */
  readonly externalGroup?: string;
}

export interface AndroidApp {
  readonly packageName: string;
  readonly track: 'internal' | 'production';
}

/** Where each variant's builds go (docs/ops/mobile.md › 5, 5b and 6). */
export const STORES: Readonly<Record<Variant, { readonly ios?: IosApp; readonly android?: AndroidApp }>> = {
  preview: {
    // «Comandes prova»: TestFlight internal testing; Play internal testing.
    ios: { bundleId: 'org.barrakudesbegur.comandes.preview', ascAppId: '6841015174' },
    android: { packageName: 'org.barrakudesbegur.comandes.preview', track: 'internal' },
  },
  production: {
    // «Comandes» on Play. Its iPhone app is `production-personal` until the organization's Apple account exists.
    android: { packageName: 'org.barrakudesbegur.comandes', track: 'production' },
  },
  'production-personal': {
    // «Comandes Barrakudes» on TestFlight, with the public link (external group).
    ios: {
      bundleId: 'org.barrakudesbegur.comandes.personal',
      ascAppId: '6841124800',
      externalGroup: 'Membres Barrakudes',
    },
  },
};

// Build numbers ------------------------------------------------------------------------------------------------------

/** Build numbers count minutes since this instant (builds.md › Q5): no state, and they rise on any machine. */
export const BUILD_NUMBER_EPOCH = Date.UTC(2026, 0, 1);

/** Play's largest `versionCode` (developer.android.com › Versioning). Reached in the year 6020. */
const MAX_VERSION_CODE = 2_100_000_000;

export function buildNumberAt(date: Date): number {
  const minutes = Math.floor((date.getTime() - BUILD_NUMBER_EPOCH) / 60_000);
  if (minutes < 1 || minutes > MAX_VERSION_CODE) {
    throw new ReleaseError(`No build number for ${date.toISOString()}: the clock must be after 1 Jan 2026.`);
  }
  return minutes;
}

// Fingerprints and tags ----------------------------------------------------------------------------------------------

/** `@expo/fingerprint`'s hash: hex (SHA-1 today). */
const FINGERPRINT = /^[0-9a-f]{40,128}$/u;

export function assertFingerprint(value: string): string {
  if (!FINGERPRINT.test(value)) throw new ReleaseError(`Not a fingerprint: ${JSON.stringify(value)}`);
  return value;
}

/** The git tag that says «a store build exists for this runtime» (builds.md › Q6, replacing EAS's `get-build`). */
export function nativeTag(channel: Channel, platform: Platform, fingerprint: string): string {
  return `native/${channel}/${platform}/${assertFingerprint(fingerprint)}`;
}

// Environments -------------------------------------------------------------------------------------------------------

/** Everything app.config.ts and the native builds read as a switch: only the variant file and the scripts set them. */
const APP_INPUT =
  /^(?:APP_VARIANT|APPLE_ACCOUNT|EAS_PROJECT_ID|TAP_TO_PAY(?:_IOS|_ANDROID)?|LEGACY_EAS|BUILD_NUMBER|EXPO_UPDATES_FINGERPRINT_OVERRIDE|GOOGLE_SERVICES_JSON|EXPO_PUBLIC_\w+)$/u;

/** The release secrets (secrets.ts). Read by these scripts only: no child process gets them. */
export const SECRET_VARIABLES = [
  'ASC_ISSUER_ID',
  'ASC_PRIVATE_KEY',
  'IOS_DIST_P12_BASE64',
  'IOS_DIST_P12_PASSWORD',
  'IOS_PROFILE_BASE64',
  'ANDROID_KEYSTORE_BASE64',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
  'PLAY_SERVICE_ACCOUNT',
  'UPDATES_PUBLISH_TOKEN',
  'UPDATES_SIGNING_KEY',
] as const;

export type Env = Readonly<Record<string, string>>;

export function variantFile(variant: Variant): string {
  return join(MEMBER_DIR, 'variants', `${variant}.env`);
}

/** A variant file's variables (`KEY=value` lines; `#` comments). */
export function parseVariantFile(text: string): Env {
  const parsed = parseEnv(text);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value === undefined) continue;
    if (!APP_INPUT.test(key)) {
      throw new ReleaseError(`The variant files hold app.config.ts's switches only, not ${key}.`);
    }
    env[key] = value;
  }
  return env;
}

export function readVariant(variant: Variant): Env {
  return parseVariantFile(readFileSync(variantFile(variant), 'utf8'));
}

/**
 * The environment of every Expo, Xcode and Gradle command: the inherited one without app switches or release
 * secrets (so a stray `TAP_TO_PAY_IOS=1` in a shell can't change a build), then the variant file, then `extra`.
 */
export function commandEnv(inherited: NodeJS.ProcessEnv, variant: Env, extra: Env = {}): Env {
  const env: Record<string, string> = {};
  const secrets = new Set<string>(SECRET_VARIABLES);
  for (const [key, value] of Object.entries(inherited)) {
    if (value === undefined || APP_INPUT.test(key) || secrets.has(key)) continue;
    env[key] = value;
  }
  return { ...env, ...variant, EXPO_NO_TELEMETRY: '1', ...extra };
}
