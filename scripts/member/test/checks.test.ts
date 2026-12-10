import { describe, expect, it } from 'vitest';

import { manifestMetaData, sha256FromKeytool, signingProperties } from '../lib/android.ts';
import { binaryProblems, configProblems, type BuildExpectation } from '../lib/checks.ts';
import type { PublicConfig } from '../lib/expo.ts';
import { checkProfile, distributionIdentity, exportOptionsPlist, type Profile } from '../lib/ios.ts';

const IOS: BuildExpectation = {
  channel: 'production',
  platform: 'ios',
  buildNumber: 486_000,
  appId: 'org.barrakudesbegur.comandes.personal',
};
const ANDROID: BuildExpectation = {
  channel: 'preview',
  platform: 'android',
  buildNumber: 486_000,
  appId: 'org.barrakudesbegur.comandes.preview',
};

describe('configProblems', () => {
  it('passes our build number, update server and certificate', () => {
    const config: PublicConfig = {
      name: 'Comandes',
      version: '0.1.0',
      ios: { bundleIdentifier: 'org.barrakudesbegur.comandes.personal', buildNumber: '486000' },
      updates: {
        url: 'https://comandes-updates.barrakudesbegur.org/manifest',
        codeSigningCertificate: './certs/production/certificate.pem',
        codeSigningMetadata: { keyid: 'production-2026', alg: 'rsa-v1_5-sha256' },
      },
    };
    expect(configProblems(config, IOS)).toStrictEqual([]);
  });

  it('names what’s missing: a config without our update server', () => {
    const config: PublicConfig = {
      name: 'Comandes prova',
      version: '0.1.0',
      android: { package: 'org.barrakudesbegur.comandes.preview' },
      updates: { url: 'https://updates.example.org/manifest' },
    };
    expect(configProblems(config, ANDROID)).toStrictEqual([
      'android.versionCode is unset, not BUILD_NUMBER (486000)',
      'updates.url is https://updates.example.org/manifest, not https://comandes-updates-staging.barrakudesbegur.org/manifest',
      'updates.codeSigningMetadata.keyid is unset, not preview-2026',
      'updates.codeSigningCertificate is unset',
    ]);
  });
});

describe('binaryProblems', () => {
  const fingerprint = '42abdd1d552fb619c16879dfc328ce0a68264438';
  const good = {
    appId: IOS.appId,
    buildNumber: '486000',
    fingerprint,
    updatesUrl: 'https://comandes-updates.barrakudesbegur.org/manifest',
    codeSigningKeyId: 'production-2026',
    apsEnvironment: 'production',
    getTaskAllow: 'false',
  };

  it('passes a binary that takes its updates and its push', () => {
    expect(binaryProblems(good, { ...IOS, fingerprint })).toStrictEqual([]);
  });

  it('wants Tap to Pay on iPhone’s entitlement exactly when the variant switches it on', () => {
    const tapToPay = { ...IOS, fingerprint, iphoneTapToPay: true };
    expect(binaryProblems({ ...good, tapToPayEntitlement: true }, tapToPay)).toStrictEqual([]);
    expect(binaryProblems({ ...good, tapToPayEntitlement: false }, tapToPay)).toStrictEqual([
      'its signature lacks com.apple.developer.proximity-reader.payment.acceptance',
    ]);
    expect(binaryProblems({ ...good, tapToPayEntitlement: true }, { ...IOS, fingerprint })).toStrictEqual([
      "its signature carries com.apple.developer.proximity-reader.payment.acceptance, which the variant doesn't switch on",
    ]);
  });

  it('catches a runtime other than the fingerprint, development push or signing', () => {
    expect(
      binaryProblems(
        { ...good, fingerprint: 'ffff', apsEnvironment: 'development', getTaskAllow: 'true' },
        { ...IOS, fingerprint },
      ),
    ).toStrictEqual([
      `its embedded runtime is ffff, not the fingerprint ${fingerprint}`,
      'aps-environment is development, not production',
      'get-task-allow is on (a development signature)',
    ]);
  });

  it('wants Android’s Tap to Pay in the config, with Stripe’s layout, exactly when the variant switches it on', () => {
    const android = {
      appId: ANDROID.appId,
      buildNumber: '486000',
      fingerprint,
      updatesUrl: 'https://comandes-updates-staging.barrakudesbegur.org/manifest',
      codeSigningKeyId: 'preview-2026',
    };
    const on = { ...ANDROID, fingerprint, androidTapToPay: true };
    expect(binaryProblems({ ...android, tapToPayInConfig: true, contactlessLayout: true }, on)).toStrictEqual([]);
    expect(binaryProblems({ ...android, tapToPayInConfig: false, contactlessLayout: false }, on)).toStrictEqual([
      'its config has Tap to Pay off, but the variant has it on',
      "it lacks Stripe's Tap to Pay layout (res/layout/activity_contactless_payment.xml): R8 dropped it",
    ]);
    expect(
      binaryProblems({ ...android, tapToPayInConfig: true, contactlessLayout: true }, { ...ANDROID, fingerprint }),
    ).toStrictEqual(['its config has Tap to Pay on, but the variant has it off']);
  });

  it('checks Android’s update URL and key id too, not push entitlements', () => {
    expect(
      binaryProblems(
        {
          appId: ANDROID.appId,
          buildNumber: '486000',
          fingerprint,
          updatesUrl: undefined,
          codeSigningKeyId: 'production-2026',
        },
        { ...ANDROID, fingerprint },
      ),
    ).toStrictEqual([
      'its update URL is missing, not https://comandes-updates-staging.barrakudesbegur.org/manifest',
      'its update signing key id is production-2026, not preview-2026',
    ]);
  });
});

describe('iOS', () => {
  const profile: Profile = {
    name: 'org.barrakudesbegur.comandes.personal AppStore',
    uuid: 'uuid',
    teamId: 'QWUV9H4A3G',
    applicationIdentifier: 'QWUV9H4A3G.org.barrakudesbegur.comandes.personal',
    apsEnvironment: 'production',
    expires: new Date('2027-11-30T00:00:00Z'),
    hasDevices: false,
    tapToPay: false,
  };

  it('accepts the App Store profile for the app', () => {
    expect(() => {
      checkProfile(profile, IOS.appId, new Date('2026-12-05T00:00:00Z'), false);
    }).not.toThrow();
  });

  it('wants Tap to Pay on iPhone’s entitlement in the profile when the build asks for it', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    expect(() => {
      checkProfile(profile, IOS.appId, now, true);
    }).toThrow(/lacks com\.apple\.developer\.proximity-reader\.payment\.acceptance.*new App Store profile/u);
    expect(() => {
      checkProfile({ ...profile, tapToPay: true }, IOS.appId, now, true);
    }).not.toThrow();
    expect(() => {
      checkProfile({ ...profile, tapToPay: true }, IOS.appId, now, false);
    }).not.toThrow();
  });

  it('refuses an ad hoc, expired or other app’s profile', () => {
    expect(() => {
      checkProfile(
        { ...profile, hasDevices: true, expires: new Date('2026-01-01T00:00:00Z') },
        'org.barrakudesbegur.comandes.preview',
        new Date('2026-12-05T00:00:00Z'),
        false,
      );
    }).toThrow(/not QWUV9H4A3G.org.barrakudesbegur.comandes.preview; it expired.*; it lists devices/u);
  });

  it('exports for App Store Connect with manual signing and our build number', () => {
    const plist = exportOptionsPlist({
      bundleId: 'org.barrakudesbegur.comandes.preview',
      profileName: 'A & B',
      teamId: 'QWUV9H4A3G',
      signingCertificate: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
    });
    expect(plist).toContain('<key>method</key>\n  <string>app-store-connect</string>');
    expect(plist).toContain('<key>signingStyle</key>\n  <string>manual</string>');
    expect(plist).toContain('<key>org.barrakudesbegur.comandes.preview</key>\n    <string>A &amp; B</string>');
    expect(plist).toContain('<key>manageAppVersionAndBuildNumber</key>\n  <false/>');
    expect(plist).toContain('<key>destination</key>\n  <string>export</string>');
    expect(plist).toContain(
      '<key>signingCertificate</key>\n  <string>CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC</string>',
    );
  });

  it('finds the one distribution identity, of either kind', () => {
    const line = (sha: string, name: string) => `  1) ${sha} "${name}: Someone (QWUV9H4A3G)"`;
    const a = 'A'.repeat(40);
    const b = 'B'.repeat(40);
    expect(distributionIdentity(`${line(a, 'iPhone Distribution')}\n     1 valid identities found`)).toStrictEqual({
      kind: 'iPhone Distribution',
      sha1: a,
    });
    expect(distributionIdentity(line(b, 'Apple Distribution')).kind).toBe('Apple Distribution');
    expect(() => distributionIdentity(line(a, 'Apple Development'))).toThrow(/has 0/u);
    expect(() => distributionIdentity(`${line(a, 'Apple Distribution')}\n${line(b, 'iPhone Distribution')}`)).toThrow(
      /has 2/u,
    );
  });
});

describe('Android', () => {
  it('signs through AGP’s injected properties', () => {
    expect(
      signingProperties({ keystorePath: '/tmp/k.jks', keystorePassword: 'sp', keyAlias: 'alias', keyPassword: 'kp' }),
    ).toStrictEqual([
      '-Pandroid.injected.signing.store.file=/tmp/k.jks',
      '-Pandroid.injected.signing.store.password=sp',
      '-Pandroid.injected.signing.key.alias=alias',
      '-Pandroid.injected.signing.key.password=kp',
    ]);
  });

  it('reads the update meta-data prebuild writes', () => {
    const xml = `<application>
      <meta-data android:name="expo.modules.updates.EXPO_UPDATE_URL" android:value="https://comandes-updates-staging.barrakudesbegur.org/manifest"/>
      <meta-data android:name="expo.modules.updates.CODE_SIGNING_METADATA" android:value="{&quot;keyid&quot;:&quot;preview-2026&quot;,&quot;alg&quot;:&quot;rsa-v1_5-sha256&quot;}"/>
    </application>`;
    expect(manifestMetaData(xml, 'expo.modules.updates.EXPO_UPDATE_URL')).toBe(
      'https://comandes-updates-staging.barrakudesbegur.org/manifest',
    );
    expect(manifestMetaData(xml, 'expo.modules.updates.CODE_SIGNING_METADATA')).toBe(
      '{"keyid":"preview-2026","alg":"rsa-v1_5-sha256"}',
    );
    expect(manifestMetaData(xml, 'missing')).toBeUndefined();
  });

  it('reads a certificate’s SHA-256 from keytool', () => {
    const sha = Array.from({ length: 32 }, (_, index) => index.toString(16).padStart(2, '0').toUpperCase()).join(':');
    expect(sha256FromKeytool(`Certificate fingerprints:\n\t SHA1: AA\n\t SHA256: ${sha}\n`)).toBe(sha);
    expect(sha256FromKeytool('nothing')).toBeUndefined();
  });
});
