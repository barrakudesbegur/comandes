# The phones' builds, updates and push run on our own infrastructure

The member app is an Expo app. Until December it used Expo's cloud for everything around it:
- EAS Build and EAS Submit for builds and store uploads;
- EAS Workflows for automation;
- EAS environments for build settings;
- Expo for the signing keys and build numbers;
- EAS Update for over-the-air updates;
- Expo Push for notifications.

On the free plan, the CI minutes ran out on 4 Dec and stopped prova's updates silently. Updates there can't be signed without the $199/month plan, so whoever controls the Expo account can ship code to members' phones. The user didn't want to be trapped in a platform for work a laptop, GitHub Actions and Cloudflare can do. The research is in `docs/research/2026-12-05-leaving-expo-services.md` and `docs/research/2026-12-05-expo/`; the plan in `docs/plan-expo-cloud.md`.

So **we keep Expo's open-source code and none of its services**. The app keeps the SDK, Expo Router, the native modules, and the `expo-updates` and `expo-notifications` libraries. Releases use `@expo/fingerprint` and the Expo CLI for `prebuild` and `export`. Everything else is ours:
- **Builds and uploads:** `scripts/member/` runs `prebuild`, `xcodebuild` and Gradle, then uploads with Apple's tools and the Play Developer API. The same scripts run on the Mac and in GitHub Actions.
- **Build settings:** committed per-variant files (`apps/member/variants/`).
- **Signing keys:** in `.secrets/`, the user's password manager and GitHub environments.
- **Build numbers:** minutes since 1 Jan 2026.
- **Updates:** `apps/updates`, a Worker per environment that speaks Expo's open update protocol to the unchanged `expo-updates`.
  - Updates are signed on the laptop. A phone refuses anything else.
  - Each update ships as a bsdiff patch against what the phone runs.
  - The Worker records which version each phone runs.
- **Push:** the API sends to APNs and FCM itself, from the room's alarm, with Expo's payload format, so the app's tap handling doesn't change.

## Consequences

- **Hotfixes reach open apps in minutes.** Phones check our server every 60 s while open, and apply an update at a safe moment: idle, nothing unsent, not mid-payment or mid-typing. That's the user's rule that a hotfix must reach every phone without anyone restarting. Expo's server could be asked that often too, but the safe-moment rule is the app's, and our server adds signing and patches.
- **Changing the update server needs a new build on every phone.** The URL and certificate are baked in. The switch builds go out in December; until the cut on 28 Dec, every update is also published to EAS for phones still on the old builds, from a `LEGACY_EAS=1` branch of `app.config.ts` that reproduces their fingerprints.
- **Push has a kill switch until the cut.** `PUSH_SENDER=expo` sends through Expo again: phones register both tokens until then. It relies on Cloudflare speaking HTTP/2 to Apple, which Cloudflare's engineers confirm but its docs don't promise. We verified it from a Durable Object alarm on 5 Dec.
- **We maintain what Expo maintained:** the release scripts across SDK upgrades, the update Worker, Apple's and Google's push APIs, key rotation. All of it is small, and tested in CI.
- **The production update key lives only on the laptop**, backed up in the user's password manager. Production updates are published from the laptop only. If the key is lost, existing builds take no more updates until a new release.
- **Cost:** €0 a month. GitHub's standard runners are free on public repos, the Cloudflare pieces fit its free allowances, and APNs and FCM are free.

Decided on 5 Dec 2026, by the user.
