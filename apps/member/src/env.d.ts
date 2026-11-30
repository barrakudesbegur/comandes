// The app's build-time variables. Expo inlines `process.env.EXPO_PUBLIC_*` when the name is written out in full,
// so declare each one here and read it with dot access. Never put a secret in one: they ship in the bundle.
declare namespace NodeJS {
  interface ProcessEnv {
    /** The comandes origin the app talks to, e.g. https://comandes-staging.barrakudesbegur.org. */
    readonly EXPO_PUBLIC_API_ORIGIN?: string;
    /** app.config.ts only (build time): the EAS project, once it exists. */
    readonly EAS_PROJECT_ID?: string;
    /** app.config.ts only (build time): `1` adds Stripe Terminal's plugin and the Tap to Pay entitlement. */
    readonly TAP_TO_PAY?: string;
  }
}
