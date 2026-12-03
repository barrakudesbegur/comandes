import type { ConfigContext, ExpoConfig } from 'expo/config';
import { z } from 'zod';

import { dark, light } from '@comandes/theme';

import { withAppleTapToPayAssets } from './plugins/with-apple-tap-to-pay-assets.ts';

/**
 * The member app's Expo config (ADR 0006: one app for iOS, Android and the web).
 *
 * Build-time switches, read from the environment of `expo start`, `eas build`, `eas update` or the web export, and
 * checked here:
 * - `APP_VARIANT`: `development`, `preview` or `production` (the default). Each is its own app on the phone, with its
 *   own name, ids and icon ground, so the three can sit side by side: «Comandes dev» (green), «Comandes prova»
 *   (orange) and «Comandes» (grape). eas.json sets it per profile.
 * - `APPLE_ACCOUNT=personal`: the iPhone build is signed by the personal Apple account, which can't hold the real
 *   bundle id (a bundle id never moves between accounts). Production then uses `….personal` on iOS, its own TestFlight
 *   app «Comandes Barrakudes» with the public link, apart from prova's. It keeps production's name and icon. The
 *   `production-personal` profile sets it (docs/ops/mobile.md).
 * - `EAS_PROJECT_ID` overrides `EAS_PROJECT` below.
 * - `GOOGLE_SERVICES_JSON`: Firebase's `google-services.json` for Android push (FCM), an EAS file variable
 *   (docs/ops/mobile.md › 8). Without it, Android builds get no push.
 * - `TAP_TO_PAY_IOS=1`, `TAP_TO_PAY_ANDROID=1` (or `TAP_TO_PAY=1` for both): Tap to Pay in that platform's build. iOS
 *   adds the proximity-reader entitlement and the NFC text; Android the NFC permission; either adds Stripe Terminal's
 *   config plugin. Off by default: the personal Apple account can't sign the entitlement (docs/ops/mobile.md), so
 *   iPhone builds keep it off until the organization account has Apple's approval. Set them in the EAS environments.
 *   At runtime the app also asks the API whether Tap to Pay is enabled for this platform and version (W6).
 *
 * Updates (EAS Update) use the `fingerprint` runtime version: an update reaches only the builds whose native side it
 * matches. Anything that changes the native config must be read the same by the build and by `eas update`, so it
 * lives in the EAS environments, never in eas.json's `env`. The variant's names, ids and icons don't count:
 * fingerprint.config.cjs skips them, so `production-personal` builds take production's updates.
 *
 * The Stripe Terminal SDK is linked into every native build (it's a dependency), so the location and Bluetooth usage
 * texts are always there: App Review rejects a binary that references those APIs without them.
 */

/**
 * The EAS project, once the user has run `eas init` (docs/ops/mobile.md › 2): its id and its owner (the
 * organization's slug). Neither is secret: the id is in every update URL. Empty, the app builds and runs without push
 * tokens or updates.
 */
const EAS_PROJECT = { id: '617d4c56-3e84-4d89-80dc-2a596791282c', owner: 'barrakudesbegur' };

const flag = z.enum(['', '0', '1']).optional();
const Env = z.object({
  APP_VARIANT: z.enum(['development', 'preview', 'production']).default('production'),
  APPLE_ACCOUNT: z.enum(['organization', 'personal']).default('organization'),
  EAS_PROJECT_ID: z.uuid().optional(),
  GOOGLE_SERVICES_JSON: z.string().min(1).optional(),
  TAP_TO_PAY: flag,
  TAP_TO_PAY_IOS: flag,
  TAP_TO_PAY_ANDROID: flag,
});
const env = Env.parse(process.env);

const variant = env.APP_VARIANT;
const projectId = env.EAS_PROJECT_ID ?? (EAS_PROJECT.id === '' ? undefined : EAS_PROJECT.id);
const tapToPayIos = env.TAP_TO_PAY === '1' || env.TAP_TO_PAY_IOS === '1';
const tapToPayAndroid = env.TAP_TO_PAY === '1' || env.TAP_TO_PAY_ANDROID === '1';
const tapToPay = tapToPayIos || tapToPayAndroid;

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

const appConfig = ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name,
  slug: 'comandes',
  ...(EAS_PROJECT.owner === '' ? {} : { owner: EAS_PROJECT.owner }),
  version: '0.1.0',
  orientation: 'default',
  icon: `${ART}/icon-${variant}.png`,
  // One scheme for every variant: `comandes://auth` is the redirect registered in the Access app (docs/ops/infra.md).
  scheme: 'comandes',
  userInterfaceStyle: 'automatic',
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    ...(projectId === undefined ? {} : { url: `https://u.expo.dev/${projectId}` }),
    // Each cold start opens the update already on the phone at once and looks for a newer one in the background; a
    // new one applies at the next cold start. src/platform/updates.ts also looks when the app comes back to the
    // foreground, and applies it only on the event picker, when nobody's using the app.
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  ios: {
    // Icon Composer (iOS 26+): Xcode also makes the iOS 18 light, dark and tinted icons from it.
    icon: `${ART}/ios-${variant}.icon`,
    bundleIdentifier: iosBundleId,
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
    // new store builds, not an EAS Update. Revisit with react-native-screens 5's stack.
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
          // three more copies of every native library, half of the old 156 MB APK. One list for every variant,
          // because the fingerprint hashes it and `eas update` never sees APP_VARIANT (docs/ops/mobile.md).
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
    ...(projectId === undefined ? {} : { eas: { projectId } }),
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
