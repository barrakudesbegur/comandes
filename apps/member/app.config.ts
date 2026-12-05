import type { ConfigContext, ExpoConfig } from 'expo/config';
import { z } from 'zod';

import { dark, light } from '@comandes/theme';

import { withAppleTapToPayAssets } from './plugins/with-apple-tap-to-pay-assets.ts';
import { EXPO_PROJECT_ID } from './src/platform/expo-project.ts';

/**
 * The member app's Expo config (ADR 0006: one app for iOS, Android and the web).
 *
 * Build-time switches, read from the environment of `expo start`, the release scripts (scripts/member/, which load
 * `variants/<variant>.env`) or the web export, and checked here:
 * - `APP_VARIANT`: `development`, `preview` or `production` (the default). Each is its own app on the phone, with its
 *   own name, ids and icon ground, so the three can sit side by side: «Comandes dev» (green), «Comandes prova»
 *   (orange) and «Comandes» (grape).
 * - `APPLE_ACCOUNT=personal`: the iPhone build is signed by the personal Apple account, which can't hold the real
 *   bundle id (a bundle id never moves between accounts). Production then uses `….personal` on iOS, its own TestFlight
 *   app «Comandes Barrakudes» with the public link, apart from prova's. It keeps production's name and icon
 *   (`variants/production-personal.env`, docs/ops/mobile.md).
 * - `BUILD_NUMBER`: the build's number, iOS's `buildNumber` and Android's `versionCode` (the release scripts use the
 *   minutes since 1 Jan 2026 UTC, so it rises on any machine). Absent, prebuild keeps its own (1). The fingerprint
 *   skips it (`ExpoConfigVersions`), so it never splits a build from its updates.
 * - `GOOGLE_SERVICES_JSON`: the path to Firebase's `google-services.json` for Android push (FCM), from `.secrets/` or
 *   the GitHub environment (docs/ops/mobile.md). Without it, Android builds get no push.
 * - `TAP_TO_PAY_IOS=1`, `TAP_TO_PAY_ANDROID=1` (or `TAP_TO_PAY=1` for both): Tap to Pay in that platform's build. iOS
 *   adds the proximity-reader entitlement and the NFC text; Android the NFC permission; either adds Stripe Terminal's
 *   config plugin. Off by default: the personal Apple account can't sign the entitlement (docs/ops/mobile.md), so
 *   iPhone builds keep it off until the organization account has Apple's approval. At runtime the app also asks the
 *   API whether Tap to Pay is enabled for this platform and version (W6).
 * - `LEGACY_EAS=1`: today's config, exactly, for `eas update` only, until the cut on 28 Dec (docs/plan-expo-cloud.md ›
 *   Decisions, 6). The builds members installed before the switch take their updates from EAS Update (`u.expo.dev`)
 *   and are matched by a fingerprint of their config, so this branch gives back what those builds were made from: the
 *   Expo owner and project id, the `u.expo.dev` URL, no code signing, no build number. fingerprint.config.cjs does the
 *   same for the one file that changed since. Nothing else may change their fingerprint before the cut; delete the
 *   branch then.
 *
 * Updates (expo-updates, ADR 0016) come from our own servers, one per environment (apps/updates): prova builds from
 * `comandes-updates-staging`, production builds from `comandes-updates`. The URL tells them apart, so there's no
 * channel. Each build checks the update's signature against its environment's certificate (`certs/<variant>/`, keys
 * `preview-2026` and `production-2026`; the private keys live in `.secrets/updates/`, never here) and refuses anything
 * else. Rotating a key means a new `keyid` (the fingerprint hashes the path and the key id, not the certificate) and new
 * builds. Development builds take no updates: they load from Metro.
 *
 * The `fingerprint` runtime version: an update reaches only the builds whose native side it matches. Anything that
 * changes the native config must be read the same by the build and by the update script, so it lives in
 * `variants/*.env`. The variant's names, ids and icons don't count: fingerprint.config.cjs skips them, so
 * `production-personal` builds take production's updates. The update URL and certificate do count, so prova's and
 * production's runtimes differ.
 *
 * The Stripe Terminal SDK is linked into every native build (it's a dependency), so the location and Bluetooth usage
 * texts are always there: App Review rejects a binary that references those APIs without them.
 */

const flag = z.enum(['', '0', '1']).optional();
const Env = z.object({
  APP_VARIANT: z.enum(['development', 'preview', 'production']).default('production'),
  APPLE_ACCOUNT: z.enum(['organization', 'personal']).default('organization'),
  // Android's versionCode tops out at 2,100,000,000.
  BUILD_NUMBER: z
    .union([
      z.literal('').transform(() => undefined),
      z
        .string()
        .regex(/^[1-9]\d{0,9}$/u)
        .transform(Number)
        .pipe(z.int().max(2_100_000_000)),
    ])
    .optional(),
  GOOGLE_SERVICES_JSON: z.string().min(1).optional(),
  LEGACY_EAS: flag,
  TAP_TO_PAY: flag,
  TAP_TO_PAY_IOS: flag,
  TAP_TO_PAY_ANDROID: flag,
});
const env = Env.parse(process.env);

const variant = env.APP_VARIANT;
const legacyEas = env.LEGACY_EAS === '1';
const tapToPayIos = env.TAP_TO_PAY === '1' || env.TAP_TO_PAY_IOS === '1';
const tapToPayAndroid = env.TAP_TO_PAY === '1' || env.TAP_TO_PAY_ANDROID === '1';
const tapToPay = tapToPayIos || tapToPayAndroid;
// `LEGACY_EAS` builds nothing, and today's builds had no number in their config.
const buildNumber = legacyEas ? undefined : env.BUILD_NUMBER;

const VARIANTS = {
  development: { name: 'Comandes dev', id: 'org.barrakudesbegur.comandes.dev' },
  preview: { name: 'Comandes prova', id: 'org.barrakudesbegur.comandes.preview' },
  production: { name: 'Comandes', id: 'org.barrakudesbegur.comandes' },
} as const;

// Production's iPhone app while it lives on the personal Apple account (APPLE_ACCOUNT above).
const PERSONAL_IOS_ID = 'org.barrakudesbegur.comandes.personal';

const { name } = VARIANTS[variant];
const androidPackage = VARIANTS[variant].id;
const iosBundleId =
  variant === 'production' && env.APPLE_ACCOUNT === 'personal' ? PERSONAL_IOS_ID : VARIANTS[variant].id;

// The icon, splash and web icons are drawn in design/app-icon (python3 design/app-icon/build.py).
const ART = './assets/app-icon';

const usage = {
  location: "La ubicació cal per cobrar amb targeta a l'esdeveniment.",
  bluetooth: 'El Bluetooth serveix per connectar lectors de targetes.',
  localNetwork: 'La xarxa local serveix per connectar lectors de targetes.',
  nfc: 'El NFC serveix per cobrar amb Tap to Pay.',
} as const;

// Native splash screens and the web manifest take plain colours: the theme's tokens.
const LIGHT_GROUND = light.colors.bg;
const DARK_GROUND = dark.colors.bg;
const GRAPE = light.colors.primary;

/** The update server and signing certificate of each variant that takes updates (ADR 0016). */
const UPDATE_SERVERS = {
  preview: {
    url: 'https://comandes-updates-staging.barrakudesbegur.org/manifest',
    certificate: './certs/preview/certificate.pem',
    keyid: 'preview-2026',
  },
  production: {
    url: 'https://comandes-updates.barrakudesbegur.org/manifest',
    certificate: './certs/production/certificate.pem',
    keyid: 'production-2026',
  },
} as const;

/** Today's builds' Expo project link, for `LEGACY_EAS` only (the header). */
const LEGACY_EXPO_OWNER = 'barrakudesbegur';

function updatesConfig(): NonNullable<ExpoConfig['updates']> {
  // Each cold start opens the update already on the phone at once and looks for a newer one in the background. While
  // the app is open, src/platform/updates.ts looks every minute and applies a new one at a safe moment.
  const checks = { checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0 } as const;
  if (legacyEas) return { url: `https://u.expo.dev/${EXPO_PROJECT_ID}`, ...checks };
  if (variant === 'development') return checks;
  const server = UPDATE_SERVERS[variant];
  return {
    url: server.url,
    ...checks,
    codeSigningCertificate: server.certificate,
    codeSigningMetadata: { keyid: server.keyid, alg: 'rsa-v1_5-sha256' },
  };
}

const appConfig = ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name,
  slug: 'comandes',
  ...(legacyEas ? { owner: LEGACY_EXPO_OWNER } : {}),
  version: '0.1.0',
  orientation: 'default',
  icon: `${ART}/icon-${variant}.png`,
  // One scheme for every variant: `comandes://auth` is the redirect registered in the Access app (docs/ops/infra.md).
  scheme: 'comandes',
  userInterfaceStyle: 'automatic',
  runtimeVersion: { policy: 'fingerprint' },
  updates: updatesConfig(),
  ios: {
    // Icon Composer (iOS 26+): Xcode also makes the iOS 18 light, dark and tinted icons from it.
    icon: `${ART}/ios-${variant}.icon`,
    bundleIdentifier: iosBundleId,
    ...(buildNumber === undefined ? {} : { buildNumber: String(buildNumber) }),
    supportsTablet: true,
    // Tap to Pay's PIN entry needs iOS 16.4 (docs/ops/infra.md › Stripe Terminal); the SDK's pod wants 16.
    deploymentTarget: '16.4',
    infoPlist: {
      // The app speaks Catalan, so the system's own texts in it (permission buttons, share sheets) do too.
      CFBundleDevelopmentRegion: 'ca',
      NSLocationWhenInUseUsageDescription: usage.location,
      NSBluetoothAlwaysUsageDescription: usage.bluetooth,
      NSBluetoothPeripheralUsageDescription: usage.bluetooth,
      NSLocalNetworkUsageDescription: usage.localNetwork,
      ...(tapToPayIos
        ? {
            NFCReaderUsageDescription: usage.nfc,
            // The region alone wasn't enough for Apple's own screens: with no localization declared, Tap to Pay on
            // iPhone's payment and PIN screens came up in English and «How to Tap» in the phone's language (1 Dec,
            // filming for Apple's review). Apple's guide asks the app to set its language so they're localized.
            // Only in these builds: Android's fingerprint hashes the whole config, iOS keys included.
            CFBundleLocalizations: ['ca'],
          }
        : {}),
      ITSAppUsesNonExemptEncryption: false,
    },
    ...(tapToPayIos ? { entitlements: { 'com.apple.developer.proximity-reader.payment.acceptance': true } } : {}),
  },
  android: {
    package: androidPackage,
    ...(buildNumber === undefined ? {} : { versionCode: buildNumber }),
    ...(env.GOOGLE_SERVICES_JSON === undefined ? {} : { googleServicesFile: env.GOOGLE_SERVICES_JSON }),
    adaptiveIcon: {
      foregroundImage: `${ART}/android-foreground.png`,
      backgroundImage: `${ART}/android-background-${variant}.png`,
      monochromeImage: `${ART}/android-monochrome.png`,
    },
    // Android's predictive back stays off (3 Dec, plan.md › Decisions log): react-native-screens 4's native stack, the
    // one expo-router's Stack uses, has no predictive animation, and with it on, back skips React Native's handlers
    // (expo/expo#39092, react-native#58407), so a gesture leaves the app instead of closing a sheet or popping a
    // screen. Back still pops screens with the stack's own animation. Turning it on changes the native fingerprint:
    // new store builds, not an update. Revisit with react-native-screens 5's stack.
    predictiveBackGestureEnabled: false,
    permissions: tapToPayAndroid ? ['android.permission.NFC'] : [],
    // Expo's template and some libraries ask for these; the app needs none of them. No files are read or written
    // (storage), nothing draws over other apps, nothing records, and no notification is scheduled to survive a reboot.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.RECORD_AUDIO',
      'android.permission.RECEIVE_BOOT_COMPLETED',
    ],
  },
  web: {
    output: 'single',
    lang: 'ca',
    favicon: `${ART}/favicon.png`,
    name,
    shortName: name,
    description: "Comandes i cobraments a l'esdeveniment, per a l'equip.",
    themeColor: GRAPE,
    backgroundColor: LIGHT_GROUND,
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: LIGHT_GROUND,
        image: `${ART}/splash.png`,
        // The sticker sits inside the circle Android 12+ keeps (192 dp of a 288 dp splash icon).
        imageWidth: 180,
        // The same sticker on the dark ground: without its own `image`, Android takes the light drawables instead of
        // shipping a second, identical set (drawable-night-*), and iOS uses the one image for both appearances.
        dark: { backgroundColor: DARK_GROUND },
      },
    ],
    'expo-updates',
    // Face ID isn't used (sessions aren't behind biometrics); `false` leaves its usage text out.
    ['expo-secure-store', { faceIDPermission: false }],
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false }],
    [
      'expo-notifications',
      {
        icon: `${ART}/notification.png`,
        color: GRAPE,
        defaultChannel: 'orders',
        enableBackgroundRemoteNotifications: false,
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          // Stripe Terminal's Android SDK needs 26.
          minSdkVersion: 26,
          // 64-bit ARM only. Every phone the app supports is arm64 (Tap to Pay needs it), and so are the emulators
          // on Apple silicon, so the dev client needs nothing else. The default adds armeabi-v7a, x86 and x86_64:
          // three more copies of every native library, half of the old 156 MB APK. One list for every variant, so
          // the variants' builds differ only where they must (docs/ops/mobile.md).
          buildArchs: ['arm64-v8a'],
          // R8 (SDK 58's default, stated here so it can't silently go away) and resource shrinking. Stripe Terminal's
          // AARs, Reanimated, Worklets and expo-modules ship their own keep rules; Nitro and MMKV mark theirs with
          // @DoNotStrip and @Keep, which React Native's rules honour; JS assets are kept by the bundler's
          // res/raw/keep.xml. Tap to Pay reads its layouts from code R8 can't see, kept by Stripe's
          // `-keep class com.stripe.cots.R$* { <fields>; }`; R8 9.4 (AGP 9.4) stops that keeping the resources
          // (stripe/stripe-terminal-android#760): check `layout/activity_contactless_payment` is still in the APK
          // (aapt2 dump resources) before moving to AGP 9.4, or set android.r8.optimizedResourceShrinking=false.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          // `-dontrepackage`: since AGP 9.1, R8 moves classes into the default package. Tap to Pay's rules keep only
          // some links of Kotlin's package-private multifile chains (CollectionsKt__*), so R8 moved the others away
          // from their superclass and the app crashed at launch with IllegalAccessError (it did, before this).
          extraProguardRules: '-dontrepackage',
          // React Native's <Image> decodes no GIF or WebP here (expo-image draws every picture, with its own
          // decoders), so Fresco's GIF and WebP libraries stay out.
          gifEnabled: false,
          webpEnabled: false,
        },
      },
    ],
    ...(tapToPay
      ? [
          [
            '@stripe/stripe-terminal-react-native',
            {
              locationWhenInUsePermission: usage.location,
              bluetoothAlwaysUsagePermission: usage.bluetooth,
              bluetoothPeripheralPermission: usage.bluetooth,
              localNetworkUsagePermission: usage.localNetwork,
              tapToPayCheck: true,
            },
          ] satisfies [string, Record<string, unknown>],
        ]
      : []),
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    ...(legacyEas ? { eas: { projectId: EXPO_PROJECT_ID } } : {}),
    tapToPay: { ios: tapToPayIos, android: tapToPayAndroid },
  },
});

// Apple's Tap to Pay on iPhone toolkit images (gitignored) go into the iPhone bundle when they're there. A function
// plugin can't sit in `plugins` above (ExpoConfig types it as names only), so it wraps the config, and only for
// builds with Tap to Pay on iPhone.
export default (context: ConfigContext): ExpoConfig => {
  const expo = appConfig(context);
  return tapToPayIos ? withAppleTapToPayAssets(expo) : expo;
};
