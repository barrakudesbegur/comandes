/**
 * What a build must be before it's uploaded, as pure checks: its config (before the long build) and the finished
 * binary (after). Each returns the problems found, in words; none means it's fine.
 */
import { readFileSync } from 'node:fs';

import { z } from 'zod';

import { UpdateId, type AssetHash } from '../../../apps/updates/src/records.ts';
import { CHANNEL_SETTINGS, manifestUrl, type Channel, type Platform } from './config.ts';
import type { PublicConfig } from './expo.ts';
import { sha256Base64Url } from './manifest.ts';

/**
 * Tap to Pay on iPhone's entitlement. Apple grants it per team and bundle id (docs/ops/mobile.md › 5d); a build with
 * `TAP_TO_PAY_IOS` asks for it, and the App Store profile must carry it or the archive won't sign.
 */
export const TAP_TO_PAY_ENTITLEMENT = 'com.apple.developer.proximity-reader.payment.acceptance';

export interface BuildExpectation {
  readonly channel: Channel;
  readonly platform: Platform;
  readonly buildNumber: number;
  /** The bundle id (iOS) or package (Android). */
  readonly appId: string;
  /** iOS only: the build asks for Tap to Pay on iPhone's entitlement (the variant's `TAP_TO_PAY_IOS`). */
  readonly iphoneTapToPay?: boolean;
  /** Android only: the build offers Tap to Pay (the variant's `TAP_TO_PAY_ANDROID`). */
  readonly androidTapToPay?: boolean;
}

/** The evaluated app config: our build number, our update server, our certificate. */
export function configProblems(config: PublicConfig, expected: BuildExpectation): string[] {
  const problems: string[] = [];
  if (expected.platform === 'ios') {
    if (config.ios?.buildNumber !== String(expected.buildNumber)) {
      problems.push(
        `ios.buildNumber is ${config.ios?.buildNumber ?? 'unset'}, not BUILD_NUMBER (${String(expected.buildNumber)})`,
      );
    }
    if (config.ios?.bundleIdentifier !== expected.appId) {
      problems.push(`ios.bundleIdentifier is ${config.ios?.bundleIdentifier ?? 'unset'}, not ${expected.appId}`);
    }
  } else {
    if (config.android?.versionCode !== expected.buildNumber) {
      problems.push(
        `android.versionCode is ${String(config.android?.versionCode ?? 'unset')}, not BUILD_NUMBER (${String(expected.buildNumber)})`,
      );
    }
    if (config.android?.package !== expected.appId) {
      problems.push(`android.package is ${config.android?.package ?? 'unset'}, not ${expected.appId}`);
    }
  }
  const url = manifestUrl(expected.channel);
  if (config.updates?.url !== url) problems.push(`updates.url is ${config.updates?.url ?? 'unset'}, not ${url}`);
  const keyId = CHANNEL_SETTINGS[expected.channel].keyId;
  if (config.updates?.codeSigningMetadata?.keyid !== keyId) {
    problems.push(
      `updates.codeSigningMetadata.keyid is ${config.updates?.codeSigningMetadata?.keyid ?? 'unset'}, not ${keyId}`,
    );
  }
  if (config.updates?.codeSigningCertificate === undefined) problems.push('updates.codeSigningCertificate is unset');
  return problems;
}

/** What the finished binary says about itself. */
export interface BinaryFacts {
  readonly appId: string;
  readonly buildNumber: string;
  readonly fingerprint: string;
  readonly updatesUrl: string | undefined;
  readonly codeSigningKeyId: string | undefined;
  /** iOS only. */
  readonly apsEnvironment?: string | undefined;
  readonly getTaskAllow?: string | undefined;
  /** iOS only: the signature carries Tap to Pay on iPhone's entitlement. */
  readonly tapToPayEntitlement?: boolean;
  /** Android only: the embedded config offers Tap to Pay, and Stripe's Tap to Pay layout survived R8. */
  readonly tapToPayInConfig?: boolean;
  readonly contactlessLayout?: boolean;
}

export function binaryProblems(
  facts: BinaryFacts,
  expected: BuildExpectation & { readonly fingerprint: string },
): string[] {
  const problems: string[] = [];
  if (facts.appId !== expected.appId) problems.push(`it's ${facts.appId}, not ${expected.appId}`);
  if (facts.buildNumber !== String(expected.buildNumber)) {
    problems.push(`its build number is ${facts.buildNumber}, not ${String(expected.buildNumber)}`);
  }
  if (facts.fingerprint !== expected.fingerprint) {
    problems.push(`its embedded runtime is ${facts.fingerprint}, not the fingerprint ${expected.fingerprint}`);
  }
  if (expected.platform === 'ios') {
    if (facts.apsEnvironment !== 'production') {
      problems.push(`aps-environment is ${facts.apsEnvironment ?? 'missing'}, not production`);
    }
    if (facts.getTaskAllow === 'true') problems.push('get-task-allow is on (a development signature)');
    const wanted = expected.iphoneTapToPay === true;
    if (wanted && facts.tapToPayEntitlement !== true) problems.push(`its signature lacks ${TAP_TO_PAY_ENTITLEMENT}`);
    if (!wanted && facts.tapToPayEntitlement === true) {
      problems.push(`its signature carries ${TAP_TO_PAY_ENTITLEMENT}, which the variant doesn't switch on`);
    }
  } else {
    const wanted = expected.androidTapToPay === true;
    if (wanted !== (facts.tapToPayInConfig === true)) {
      problems.push(
        `its config has Tap to Pay ${wanted ? 'off' : 'on'}, but the variant has it ${wanted ? 'on' : 'off'}`,
      );
    }
    if (wanted && facts.contactlessLayout !== true) {
      problems.push("it lacks Stripe's Tap to Pay layout (res/layout/activity_contactless_payment.xml): R8 dropped it");
    }
  }
  const url = manifestUrl(expected.channel);
  if (facts.updatesUrl !== url) problems.push(`its update URL is ${facts.updatesUrl ?? 'missing'}, not ${url}`);
  const keyId = CHANNEL_SETTINGS[expected.channel].keyId;
  if (facts.codeSigningKeyId !== keyId) {
    problems.push(`its update signing key id is ${facts.codeSigningKeyId ?? 'missing'}, not ${keyId}`);
  }
  return problems;
}

/** The `app.manifest` expo-updates writes into a build: the embedded update's id. */
const EmbeddedManifest = z.object({ id: UpdateId, commitTime: z.number(), assets: z.array(z.unknown()) });

export interface Embedded {
  readonly id: string;
  readonly launchAssetHash: AssetHash;
  readonly bytes: Buffer;
}

export function readEmbedded(manifestPath: string, bundlePath: string): Embedded {
  const { id } = EmbeddedManifest.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const bytes = readFileSync(bundlePath);
  return { id, launchAssetHash: sha256Base64Url(bytes), bytes };
}
