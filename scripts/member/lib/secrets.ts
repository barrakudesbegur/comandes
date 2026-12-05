/**
 * The release secrets: each from its environment variable when set (GitHub Actions), else from its local default on
 * the laptop (`.secrets/`, `~/.appstoreconnect/`). Values are never printed. Secrets that tools need as files are
 * written into a private temporary folder, which the caller removes.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { z } from 'zod';

import { ReleaseError, SECRETS_DIR, type Channel } from './config.ts';
import { redactEverywhere } from './proc.ts';

const DEFAULT_ASC_KEY_ID = '3JV8WF5B4S';
const DIST_CERT = 'dist-cert-7FBB50C97F1A0B7AEB203E7EB098363E';

function fromEnv(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

function readLocal(path: string, what: string, envName: string): Buffer {
  if (!existsSync(path)) {
    throw new ReleaseError(`${what} is missing: set ${envName}, or put it at ${path}.`);
  }
  return readFileSync(path);
}

/** A private folder for secret files and work files, removed by `dispose()`. */
export class Scratch {
  readonly dir: string;

  constructor(prefix = 'comandes-release-') {
    this.dir = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? tmpdir(), prefix));
    chmodSync(this.dir, 0o700);
  }

  path(name: string): string {
    return join(this.dir, name);
  }

  /** Writes a file only this user can read. */
  write(name: string, data: string | Uint8Array): string {
    const path = this.path(name);
    writeFileSync(path, data, { mode: 0o600 });
    return path;
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

// App Store Connect ------------------------------------------------------------------------------------------------

export interface AscKey {
  readonly keyId: string;
  readonly issuerId: string;
  readonly privateKeyPem: string;
  /** A `.p8` file for altool. */
  readonly p8Path: string;
}

export function ascKey(scratch: Scratch): AscKey {
  const keyId = fromEnv('ASC_KEY_ID') ?? DEFAULT_ASC_KEY_ID;
  const issuerId = (
    fromEnv('ASC_ISSUER_ID') ??
    readLocal(join(SECRETS_DIR, 'asc-issuer-id'), "App Store Connect's issuer id", 'ASC_ISSUER_ID').toString('utf8')
  ).trim();
  // Not a secret on its own, but it identifies the account: kept out of public CI logs.
  redactEverywhere([issuerId]);
  const envPem = fromEnv('ASC_PRIVATE_KEY');
  if (envPem !== undefined) {
    return { keyId, issuerId, privateKeyPem: envPem, p8Path: scratch.write(`AuthKey_${keyId}.p8`, envPem) };
  }
  const p8Path = join(homedir(), '.appstoreconnect', 'private_keys', `AuthKey_${keyId}.p8`);
  const privateKeyPem = readLocal(p8Path, "App Store Connect's API key", 'ASC_PRIVATE_KEY').toString('utf8');
  return { keyId, issuerId, privateKeyPem, p8Path };
}

// iOS signing ------------------------------------------------------------------------------------------------------

export interface IosSigning {
  readonly p12Path: string;
  readonly p12Password: string;
  readonly profilePath: string;
}

const DistCertJson = z.object({ p12Password: z.string().min(1) });

export function iosSigning(scratch: Scratch, bundleId: string): IosSigning {
  const p12Base64 = fromEnv('IOS_DIST_P12_BASE64');
  let p12Path: string;
  let p12Password: string;
  if (p12Base64 !== undefined) {
    const password = fromEnv('IOS_DIST_P12_PASSWORD');
    if (password === undefined) throw new ReleaseError('IOS_DIST_P12_BASE64 is set, but IOS_DIST_P12_PASSWORD is not.');
    p12Path = scratch.write('distribution.p12', Buffer.from(p12Base64, 'base64'));
    p12Password = password;
  } else {
    p12Path = join(SECRETS_DIR, 'ios', `${DIST_CERT}.p12`);
    readLocal(p12Path, 'The distribution certificate', 'IOS_DIST_P12_BASE64');
    const json = readLocal(
      join(SECRETS_DIR, 'ios', `${DIST_CERT}.json`),
      "The certificate's password",
      'IOS_DIST_P12_PASSWORD',
    );
    p12Password = fromEnv('IOS_DIST_P12_PASSWORD') ?? DistCertJson.parse(JSON.parse(json.toString('utf8'))).p12Password;
  }
  const profileBase64 = fromEnv('IOS_PROFILE_BASE64');
  const profilePath =
    profileBase64 === undefined
      ? join(SECRETS_DIR, 'ios', 'profiles', `${bundleId}.app_store.mobileprovision`)
      : scratch.write('profile.mobileprovision', Buffer.from(profileBase64, 'base64'));
  readLocal(profilePath, `The App Store profile for ${bundleId}`, 'IOS_PROFILE_BASE64');
  return { p12Path, p12Password, profilePath };
}

// Android signing --------------------------------------------------------------------------------------------------

export interface AndroidSigning {
  readonly keystorePath: string;
  readonly keystorePassword: string;
  readonly keyAlias: string;
  readonly keyPassword: string;
}

const KeystoreJson = z.object({
  keystorePassword: z.string().min(1),
  keyAlias: z.string().min(1),
  keyPassword: z.string().min(1),
});

export function androidSigning(scratch: Scratch, packageName: string): AndroidSigning {
  const keystoreBase64 = fromEnv('ANDROID_KEYSTORE_BASE64');
  if (keystoreBase64 !== undefined) {
    const keystorePassword = fromEnv('ANDROID_KEYSTORE_PASSWORD');
    const keyAlias = fromEnv('ANDROID_KEY_ALIAS');
    const keyPassword = fromEnv('ANDROID_KEY_PASSWORD');
    if (keystorePassword === undefined || keyAlias === undefined || keyPassword === undefined) {
      throw new ReleaseError(
        'ANDROID_KEYSTORE_BASE64 is set, but not all of ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD.',
      );
    }
    // Gradle resolves a relative keystore path against the module: this one is absolute.
    const keystorePath = scratch.write('upload.jks', Buffer.from(keystoreBase64, 'base64'));
    return { keystorePath, keystorePassword, keyAlias, keyPassword };
  }
  const keystorePath = join(SECRETS_DIR, 'android', `${packageName}.jks`);
  readLocal(keystorePath, `The upload keystore for ${packageName}`, 'ANDROID_KEYSTORE_BASE64');
  const json = readLocal(
    join(SECRETS_DIR, 'android', `${packageName}.json`),
    "The keystore's passwords",
    'ANDROID_KEYSTORE_PASSWORD',
  );
  return { keystorePath, ...KeystoreJson.parse(JSON.parse(json.toString('utf8'))) };
}

// Google -----------------------------------------------------------------------------------------------------------

export const ServiceAccount = z.object({
  client_email: z.email(),
  private_key: z.string().startsWith('-----BEGIN PRIVATE KEY-----'),
  private_key_id: z.string().min(1),
  token_uri: z.url(),
});
export type ServiceAccount = z.infer<typeof ServiceAccount>;

export function playServiceAccount(): ServiceAccount {
  const text =
    fromEnv('PLAY_SERVICE_ACCOUNT') ??
    readLocal(
      join(SECRETS_DIR, 'play-service-account.json'),
      "Play's service account key",
      'PLAY_SERVICE_ACCOUNT',
    ).toString('utf8');
  const parsed = ServiceAccount.safeParse(JSON.parse(text));
  if (!parsed.success) throw new ReleaseError("Play's service account key isn't a service account JSON key.");
  return parsed.data;
}

/** Firebase's google-services.json: a path (GOOGLE_SERVICES_JSON), or `.secrets/google-services.json`. */
export function googleServicesPath(): string | undefined {
  const path = fromEnv('GOOGLE_SERVICES_JSON') ?? join(SECRETS_DIR, 'google-services.json');
  return existsSync(path) ? path : undefined;
}

// The update Workers -----------------------------------------------------------------------------------------------

export function publishToken(channel: Channel): string {
  const token =
    fromEnv('UPDATES_PUBLISH_TOKEN') ??
    readLocal(
      join(SECRETS_DIR, 'updates', channel, 'publish-token'),
      `The ${channel} publish token`,
      'UPDATES_PUBLISH_TOKEN',
    )
      .toString('utf8')
      .trim();
  if (!/^[\w-]{16,}$/u.test(token)) throw new ReleaseError(`The ${channel} publish token doesn't look like one.`);
  return token;
}

export function signingKeyPem(channel: Channel): string {
  return (
    fromEnv('UPDATES_SIGNING_KEY') ??
    readLocal(
      join(SECRETS_DIR, 'updates', channel, 'private-key.pem'),
      `The ${channel} update signing key`,
      'UPDATES_SIGNING_KEY',
    ).toString('utf8')
  );
}
