// The app's build-time variables. Expo inlines `process.env.EXPO_PUBLIC_*` when the name is written out in full,
// so declare each one here and read it with dot access. Never put a secret in one: they ship in the bundle.
declare namespace NodeJS {
  interface ProcessEnv {
    /** The comandes origin the app talks to, e.g. https://comandes-staging.barrakudesbegur.org. */
    readonly EXPO_PUBLIC_API_ORIGIN?: string;
    /** Dev builds only: `1` runs the app on an in-memory fake of the API (src/features/orders/dev/fake-api.ts). */
    readonly EXPO_PUBLIC_FAKE_API?: string;
    /** Dev builds only: `1` runs the manager tools, admin and metrics on an in-memory fake (W9, features/manage/data). */
    readonly EXPO_PUBLIC_FAKE_MANAGE?: string;
    /** Dev builds only: `1` runs selling (Nova, the charge sheet) on an in-memory fake of the API (W6, features/selling/fake). */
    readonly EXPO_PUBLIC_SELLING_FAKE?: string;
    /** Dev builds only: `1` connects Tap to Pay to Stripe's simulated reader (test mode). */
    readonly EXPO_PUBLIC_TAP_TO_PAY_SIMULATED?: string;
    /**
     * Staging filming builds only: `1` asks Stripe for a simulated required reader update on every Tap to Pay on
     * iPhone connection (sandbox only), so Apple's configuration progress (3.9.1) shows on film. Never in production.
     */
    readonly EXPO_PUBLIC_TAP_TO_PAY_TEST_UPDATE?: string;
    /**
     * Updates published to EAS for the builds made before the switch (ADR 0016), until the cut on 28 Dec: `1` once
     * the new builds are in the stores, so those phones ask their member to install it (src/platform/new-build.ts).
     */
    readonly EXPO_PUBLIC_NEW_BUILD_AVAILABLE?: string;
    /** app.config.ts only (build time): iOS's `buildNumber` and Android's `versionCode`. */
    readonly BUILD_NUMBER?: string;
    /** app.config.ts only: `1` gives today's config to `eas update`, until the cut on 28 Dec. */
    readonly LEGACY_EAS?: string;
    /** app.config.ts only (build time): `1` adds Stripe Terminal's plugin and the Tap to Pay entitlement. */
    readonly TAP_TO_PAY?: string;
    /** app.config.ts only (build time): `1` turns Tap to Pay on in the iPhone build alone (W6). */
    readonly TAP_TO_PAY_IOS?: string;
    /** app.config.ts only (build time): `1` turns Tap to Pay on in the Android build alone (W6). */
    readonly TAP_TO_PAY_ANDROID?: string;
  }
}
