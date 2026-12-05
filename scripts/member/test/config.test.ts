import { describe, expect, it } from 'vitest';

import {
  BUILD_NUMBER_EPOCH,
  buildNumberAt,
  channelOf,
  commandEnv,
  manifestUrl,
  nativeTag,
  parseVariantFile,
  readVariant,
  ReleaseError,
  STORES,
  variantFor,
  VARIANTS,
} from '../lib/config.ts';

describe('build numbers', () => {
  it('count whole minutes since 1 Jan 2026 UTC', () => {
    expect(buildNumberAt(new Date(BUILD_NUMBER_EPOCH + 60_000))).toBe(1);
    expect(buildNumberAt(new Date(BUILD_NUMBER_EPOCH + 119_999))).toBe(1);
    expect(buildNumberAt(new Date('2026-12-05T12:00:00Z'))).toBe(487_440);
  });

  it('rise with time, on any machine', () => {
    const earlier = buildNumberAt(new Date('2026-12-05T12:00:00Z'));
    const later = buildNumberAt(new Date('2026-12-05T12:01:00Z'));
    expect(later).toBe(earlier + 1);
  });

  it('are above every EAS build number and below Play’s maximum for millennia', () => {
    expect(buildNumberAt(new Date('2026-12-05T00:00:00Z'))).toBeGreaterThan(9);
    expect(buildNumberAt(new Date('6000-01-01T00:00:00Z'))).toBeLessThan(2_100_000_000);
  });

  it('refuse a clock before 2026', () => {
    expect(() => buildNumberAt(new Date('2025-12-31T23:59:00Z'))).toThrow(ReleaseError);
    expect(() => buildNumberAt(new Date(BUILD_NUMBER_EPOCH))).toThrow(/after 1 Jan 2026/u);
  });
});

describe('channels and variants', () => {
  it('production iPhones use the personal team’s variant', () => {
    expect(variantFor('production', 'ios')).toBe('production-personal');
    expect(variantFor('production', 'android')).toBe('production');
    expect(variantFor('preview', 'ios')).toBe('preview');
    expect(variantFor('preview', 'android')).toBe('preview');
  });

  it('map every variant to its channel', () => {
    expect(VARIANTS.map(channelOf)).toStrictEqual(['preview', 'production', 'production']);
  });

  it('name each variant’s store app', () => {
    expect(STORES.preview.ios?.ascAppId).toBe('6841015174');
    expect(STORES['production-personal'].ios?.bundleId).toBe('org.barrakudesbegur.comandes.personal');
    expect(STORES['production-personal'].ios?.externalGroup).toBe('Membres Barrakudes');
    expect(STORES.production.android).toStrictEqual({
      packageName: 'org.barrakudesbegur.comandes',
      track: 'production',
    });
    expect(STORES.preview.android?.track).toBe('internal');
    expect(STORES.production.ios).toBeUndefined();
  });

  it('point each channel at its update Worker', () => {
    expect(manifestUrl('preview')).toBe('https://comandes-updates-staging.barrakudesbegur.org/manifest');
    expect(manifestUrl('production')).toBe('https://comandes-updates.barrakudesbegur.org/manifest');
  });
});

describe('native tags', () => {
  it('name the channel, platform and fingerprint', () => {
    expect(nativeTag('preview', 'ios', '6db7a3626c70414d65c711d807517a2dade9d56b')).toBe(
      'native/preview/ios/6db7a3626c70414d65c711d807517a2dade9d56b',
    );
  });

  it('refuse anything that isn’t a fingerprint', () => {
    expect(() => nativeTag('preview', 'ios', '../main')).toThrow(/Not a fingerprint/u);
    expect(() => nativeTag('preview', 'ios', '')).toThrow(ReleaseError);
  });
});

describe('variant files', () => {
  it('hold app switches only', () => {
    expect(parseVariantFile('# A comment\nAPP_VARIANT=preview\nEXPO_PUBLIC_API_ORIGIN=https://x.test\n')).toStrictEqual(
      {
        APP_VARIANT: 'preview',
        EXPO_PUBLIC_API_ORIGIN: 'https://x.test',
      },
    );
    expect(() => parseVariantFile('APP_VARIANT=preview\nUPDATES_SIGNING_KEY=x\n')).toThrow(/switches only/u);
  });

  it('are the committed ones', () => {
    expect(readVariant('preview')['APP_VARIANT']).toBe('preview');
    expect(readVariant('production')['APPLE_ACCOUNT']).toBeUndefined();
    expect(readVariant('production-personal')['APPLE_ACCOUNT']).toBe('personal');
  });
});

describe('command environments', () => {
  it('drop inherited app switches and release secrets, then layer the variant', () => {
    const env = commandEnv(
      {
        PATH: '/bin',
        TAP_TO_PAY_IOS: '1',
        EXPO_UPDATES_FINGERPRINT_OVERRIDE: '42abdd1d552fb619c16879dfc328ce0a68264438',
        EXPO_PUBLIC_API_ORIGIN: 'https://wrong.test',
        UPDATES_SIGNING_KEY: 'secret',
        ANDROID_KEYSTORE_PASSWORD: 'secret',
        JAVA_HOME: '/opt/jdk-17',
        UNSET: undefined,
      },
      { APP_VARIANT: 'preview', EXPO_PUBLIC_API_ORIGIN: 'https://right.test' },
      { BUILD_NUMBER: '42' },
    );
    expect(env).toStrictEqual({
      PATH: '/bin',
      JAVA_HOME: '/opt/jdk-17',
      APP_VARIANT: 'preview',
      EXPO_PUBLIC_API_ORIGIN: 'https://right.test',
      EXPO_NO_TELEMETRY: '1',
      BUILD_NUMBER: '42',
    });
  });
});
