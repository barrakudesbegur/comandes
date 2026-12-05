import { readFileSync, statSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { androidSigning, ascKey, iosSigning, publishToken, Scratch, signingKeyPem } from '../lib/secrets.ts';

// Only the environment-variable path (CI) is tested: the local defaults read .secrets/, which CI doesn't have.
describe('secrets from the environment', () => {
  let scratch: Scratch;

  beforeEach(() => {
    scratch = new Scratch('comandes-test-');
  });

  afterEach(() => {
    scratch.dispose();
    vi.unstubAllEnvs();
  });

  it('write a keystore to a private file, with an absolute path', () => {
    vi.stubEnv('ANDROID_KEYSTORE_BASE64', Buffer.from('keystore bytes').toString('base64'));
    vi.stubEnv('ANDROID_KEYSTORE_PASSWORD', 'store');
    vi.stubEnv('ANDROID_KEY_ALIAS', 'alias');
    vi.stubEnv('ANDROID_KEY_PASSWORD', 'key');
    const signing = androidSigning(scratch, 'org.barrakudesbegur.comandes.preview');
    expect(signing.keystorePath.startsWith(scratch.dir)).toBe(true);
    expect(readFileSync(signing.keystorePath, 'utf8')).toBe('keystore bytes');
    expect(statSync(signing.keystorePath).mode & 0o777).toBe(0o600);
    expect(statSync(scratch.dir).mode & 0o777).toBe(0o700);
    expect(signing).toMatchObject({ keystorePassword: 'store', keyAlias: 'alias', keyPassword: 'key' });
  });

  it('need every Android variable together', () => {
    vi.stubEnv('ANDROID_KEYSTORE_BASE64', 'AAAA');
    vi.stubEnv('ANDROID_KEYSTORE_PASSWORD', 'store');
    expect(() => androidSigning(scratch, 'x')).toThrow(/not all of/u);
  });

  it('write the certificate and profile for iOS', () => {
    vi.stubEnv('IOS_DIST_P12_BASE64', Buffer.from('p12').toString('base64'));
    vi.stubEnv('IOS_DIST_P12_PASSWORD', 'pw');
    vi.stubEnv('IOS_PROFILE_BASE64', Buffer.from('profile').toString('base64'));
    const signing = iosSigning(scratch, 'org.barrakudesbegur.comandes.preview');
    expect(readFileSync(signing.p12Path, 'utf8')).toBe('p12');
    expect(readFileSync(signing.profilePath, 'utf8')).toBe('profile');
    expect(signing.p12Password).toBe('pw');
  });

  it('write App Store Connect’s key where altool reads it', () => {
    vi.stubEnv('ASC_KEY_ID', 'KEY123');
    vi.stubEnv('ASC_ISSUER_ID', ' issuer \n');
    vi.stubEnv('ASC_PRIVATE_KEY', '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n');
    const key = ascKey(scratch);
    expect(key).toMatchObject({ keyId: 'KEY123', issuerId: 'issuer' });
    expect(key.p8Path).toBe(scratch.path('AuthKey_KEY123.p8'));
  });

  it('take the publish token and signing key', () => {
    vi.stubEnv('UPDATES_PUBLISH_TOKEN', 'f'.repeat(64));
    vi.stubEnv('UPDATES_SIGNING_KEY', '-----BEGIN PRIVATE KEY-----');
    expect(publishToken('preview')).toBe('f'.repeat(64));
    expect(signingKeyPem('preview')).toBe('-----BEGIN PRIVATE KEY-----');
    vi.stubEnv('UPDATES_PUBLISH_TOKEN', 'short');
    expect(() => publishToken('preview')).toThrow(/doesn't look like one/u);
  });
});
