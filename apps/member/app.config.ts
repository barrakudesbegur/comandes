import type { ConfigContext, ExpoConfig } from 'expo/config';

import { dark, light } from '@comandes/theme';

/**
 * The member app's Expo config (ADR 0006: one app for iOS, Android and the web).
 *
 * Build-time switches, read from the environment of `expo start`, `eas build` or the web export:
 * - `EAS_PROJECT_ID`: the EAS project, once it exists. It turns on push tokens and OTA updates. Until then the app
 *   builds and runs without them.
 * - `TAP_TO_PAY_IOS=1`, `TAP_TO_PAY_ANDROID=1` (or `TAP_TO_PAY=1` for both): Tap to Pay in that platform's build. iOS
 *   adds the proximity-reader entitlement and the NFC text; Android the NFC permission; either adds Stripe Terminal's
 *   config plugin. Off by default: the personal Apple account can't sign the entitlement (docs/ops/mobile.md), so
 *   iPhone builds keep it off until the organization account has Apple's approval. Set them in the EAS environments.
 *   At runtime the app also asks the API whether Tap to Pay is enabled for this platform and version (W6).
 *
 * The Stripe Terminal SDK is linked into every native build (it's a dependency), so the location and Bluetooth usage
 * texts are always there: App Review rejects a binary that references those APIs without them.
 */
const projectId = process.env.EAS_PROJECT_ID;
const tapToPayBoth = process.env.TAP_TO_PAY === '1';
const tapToPayIos = tapToPayBoth || process.env.TAP_TO_PAY_IOS === '1';
const tapToPayAndroid = tapToPayBoth || process.env.TAP_TO_PAY_ANDROID === '1';
const tapToPay = tapToPayIos || tapToPayAndroid;

const BUNDLE_ID = 'org.barrakudesbegur.comandes';

const usage = {
  location: "La ubicació cal per cobrar amb targeta a l'esdeveniment.",
  bluetooth: 'El Bluetooth serveix per connectar lectors de targetes.',
  localNetwork: 'La xarxa local serveix per connectar lectors de targetes.',
  nfc: 'El NFC serveix per cobrar amb Tap to Pay.',
} as const;

// Native splash screens, the Android icon's ground and the web manifest take plain colours: the theme's tokens.
const LIGHT_GROUND = light.colors.bg;
const DARK_GROUND = dark.colors.bg;
const GRAPE = light.colors.primary;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'comandes',
  slug: 'comandes',
  version: '0.1.0',
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'comandes',
  userInterfaceStyle: 'automatic',
  ...(projectId === undefined
    ? {}
    : {
        runtimeVersion: { policy: 'appVersion' },
        updates: { url: `https://u.expo.dev/${projectId}` },
      }),
  ios: {
    icon: './assets/expo.icon',
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: true,
    // Tap to Pay's PIN entry needs iOS 16.4 (docs/ops/infra.md › Stripe Terminal); the SDK's pod wants 16.
    deploymentTarget: '16.4',
    infoPlist: {
      NSLocationWhenInUseUsageDescription: usage.location,
      NSBluetoothAlwaysUsageDescription: usage.bluetooth,
      NSBluetoothPeripheralUsageDescription: usage.bluetooth,
      NSLocalNetworkUsageDescription: usage.localNetwork,
      ...(tapToPayIos ? { NFCReaderUsageDescription: usage.nfc } : {}),
      ITSAppUsesNonExemptEncryption: false,
    },
    ...(tapToPayIos ? { entitlements: { 'com.apple.developer.proximity-reader.payment.acceptance': true } } : {}),
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: {
      backgroundColor: LIGHT_GROUND,
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    permissions: tapToPayAndroid ? ['android.permission.NFC'] : [],
  },
  web: {
    output: 'single',
    favicon: './assets/images/favicon.png',
    name: 'comandes',
    themeColor: GRAPE,
    backgroundColor: LIGHT_GROUND,
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: LIGHT_GROUND,
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
        dark: { backgroundColor: DARK_GROUND, image: './assets/images/splash-icon.png' },
      },
    ],
    // Face ID isn't used (sessions aren't behind biometrics); `false` leaves its usage text out.
    ['expo-secure-store', { faceIDPermission: false }],
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false }],
    [
      'expo-notifications',
      {
        color: GRAPE,
        defaultChannel: 'orders',
        enableBackgroundRemoteNotifications: false,
      },
    ],
    [
      'expo-build-properties',
      {
        // Stripe Terminal's Android SDK needs 26.
        android: { minSdkVersion: 26 },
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
