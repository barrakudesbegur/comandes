# Phone and tablet builds

How the member app gets onto iPhones, Android phones and the bar tablets. Since 5 Dec 2026 it all runs on our own infrastructure (ADR 0016, `docs/plan-expo-cloud.md`):
- **builds and store uploads:** `scripts/member/`, on the Mac or in GitHub Actions;
- **over-the-air updates:** our update Workers (`apps/updates`), signed on the laptop;
- **push:** the API sends to Apple (APNs) and Google (FCM) itself.

From Expo we keep only open-source code: the SDK, Expo Router, the native modules, `expo-updates`, `expo-notifications`, `@expo/fingerprint`, and the Expo CLI for `prebuild` and `export`. Until the cut on Mon 28 Dec, EAS Update and Expo Push stay on as fallbacks for the phones on the old builds ([Transition until 28 Dec](#transition-until-28-dec)).

The web build is in [deploy.md](deploy.md), the secrets in [secrets.md](secrets.md), the Workers in [infra.md](infra.md).

## In short

| What | How | Where |
|---|---|---|
| Build settings | one committed file per variant | `apps/member/variants/*.env` |
| Builds | `expo prebuild`, then `xcodebuild` or Gradle, signed by hand | `node scripts/member/build.ts` |
| Store uploads | `xcrun altool` and the App Store Connect API; the Play Developer API | the same script, with `--upload` |
| Automation | GitHub Actions: prova on every push to main; production on a `v*` tag, after your review | `.github/workflows/member-prova.yml`, `member-release.yml` |
| Build numbers | minutes since 1 Jan 2026 UTC | nothing to keep |
| «Is there a build for this runtime?» | a git tag per build, `native/<channel>/<platform>/<fingerprint>` | origin's tags |
| Updates | signed, with bsdiff patches, from one Worker per environment | `apps/updates`, `node scripts/member/update.ts` |
| Push | the API, from the event room's alarm, straight to APNs and FCM | `apps/api/src/integrations/push/` |
| Signing keys | `.secrets/`, the user's password manager, GitHub environments | [Credentials](#credentials) |

## The variants

Each variant is a file in `apps/member/variants/`, with the switches `app.config.ts` reads: `APP_VARIANT`, `APPLE_ACCOUNT`, `EXPO_PUBLIC_API_ORIGIN`, and the Tap to Pay switches when they're on. They aren't secret. The scripts load the file and drop any such switch from your shell, so a stray `TAP_TO_PAY_IOS=1` can't change a build.

| Variant | On the phone | iOS | Android | API | Updates from (key id) |
|---|---|---|---|---|---|
| `preview` | «Comandes prova», orange | `org.barrakudesbegur.comandes.preview`, TestFlight internal testing | `org.barrakudesbegur.comandes.preview`, Play internal testing | staging | `comandes-updates-staging.barrakudesbegur.org` (`preview-2026`) |
| `production` | «Comandes», grape | (the organization's Apple account doesn't exist yet) | `org.barrakudesbegur.comandes`, Play production | production | `comandes-updates.barrakudesbegur.org` (`production-2026`) |
| `production-personal` | «Comandes», grape | `org.barrakudesbegur.comandes.personal`, TestFlight with the public link | (not used) | production | the same as `production` |

- **Channels:** prova builds are the `preview` channel; `production` and `production-personal` are the `production` channel. The update URL tells the two apart, so phones send no channel.
- **The temporary iOS ids** `….preview` and `….personal` exist because a bundle id registered on the personal Apple account can't move to the organization's later. The real id stays free for the organization. Prova and production are two iPhone apps, as on Android, so a phone never mixes staging and production.
- **Android** has no account problem, so production uses the real package from the start, through Play. Stripe's issue #1124 makes a Play-installed build the one to test Tap to Pay with.
- **The URL scheme** is `comandes` for every variant, because `comandes://auth` is the redirect registered in Access. On Android, with two variants installed, sign-in may ask which app should open the link.
- **Icons and splash** come from `design/app-icon/` (README there). The iOS icon is an Icon Composer file per variant: Xcode makes the iOS 26 Liquid Glass icon and the iOS 18 light, dark and tinted ones from it.
- **Tap to Pay switches** (W6): `TAP_TO_PAY_IOS=1`, `TAP_TO_PAY_ANDROID=1`, or `TAP_TO_PAY=1` for both. They go in the variant file, never in a shell.
- **Development builds** (`APP_VARIANT=development`: «Comandes dev», green, `org.barrakudesbegur.comandes.dev`) load JavaScript from Metro and take no updates. Make one on the Mac with `APP_VARIANT=development npx expo run:ios --device` (or `run:android`) in `apps/member`, then `npm run dev -w @comandes/member`.

## Updates

### The runtime: the fingerprint

- **Runtime version policy `fingerprint`:** an update reaches a build only if both have the same fingerprint, a hash of everything native (dependencies, config plugins, the app config). A change that needs a new build changes it, so an update never reaches a build that can't run it. The cost: any native change needs new builds before updates reach anyone.
- **Prova's and production's runtimes differ:** the update URL and the certificate are part of the config.
- **What it skips** (`apps/member/fingerprint.config.cjs`): the variant's names, ids and icons, so `production-personal` builds take production's updates; `google-services.json`; and `packages/` (`@comandes/theme`'s colours are hashed as part of the config, and a JavaScript-only theme change mustn't stop updates).
- **The rule that keeps a build and its updates equal:** `app.config.ts` reads only the variant file and the scripts' own switches (`BUILD_NUMBER`, `GOOGLE_SERVICES_JSON`, `LEGACY_EAS`). The build script passes its fingerprint to the native build and then checks that the binary embeds it.
- **Check it:**
  ```sh
  node scripts/member/fingerprint.ts --variant <preview|production|production-personal> --platform <ios|android> [--json]
  ```
  With `--json` it also says whether a store build exists for it (`built`): the tag `native/<channel>/<platform>/<fingerprint>` on origin, which `build.ts` pushes after an upload.

### How a phone takes an update

`apps/member/src/platform/updates.ts` and `update-rules.ts`. The user's rule: a hotfix reaches every phone as soon as possible, and nobody has to restart.

- **A cold start** opens what's already on the phone at once, and looks for a newer update in the background. If one finishes downloading in the first 15 s, before anyone touches the app, it applies straight away. So one reopen is always enough.
- **While the app is open** it checks every 60 s, and at once when it comes back to the foreground after a minute or more. A failed check is quiet: offline, or with the server down, the app runs on what it has.
- **It applies a downloaded update at a safe moment:**
  - in the foreground, with nothing unsent;
  - nothing holding it: an open sheet or dialog, the bar view's modal (the name picker, the PIN pad, a counter sale), Tap to Pay's card collection and setup, an unsaved admin form, the map builder's draft, a cash count, sign-in;
  - no field being typed in;
  - 20 s without a touch (8 s on the event picker). Coming back to the foreground counts as a touch, so it never reloads straight after the Stripe app or the sign-in browser;
  - at most once a minute, by a time kept in storage, so a bad update can't loop.
- **Meanwhile a banner says «Hi ha una versió nova»**, with «Actualitza». The button skips the idle time and the minute, but still waits for unsent changes («Encara s'envien canvis. Espera un moment.») and for holds («Acaba el que fas i torna-hi.»).
- **So an open phone runs an update about 1–2 minutes after it's published:** up to 60 s to check, a small download, then 20 s untouched. Nobody restarts. A phone in the background or locked takes it once it's back in the foreground; a closed one right after its next cold start.
- **Signed:** each build carries its environment's certificate (`apps/member/certs/<preview|production>/certificate.pem`, keys `preview-2026` and `production-2026`, `rsa-v1_5-sha256`) and refuses an update that isn't signed with that key. The private keys never go into git ([Credentials](#credentials)).
- **Patches:** each update also ships as a bsdiff patch from what the phone runs: the last five updates of its runtime, and each build's own bundle. That's kilobytes instead of megabytes on the venue's network. A phone that can't use a patch downloads the whole bundle by itself.
- **The update Worker logs each phone's checks** (platform, runtime, the update it runs, recent failures), keyed by a random id per install. That's what `update.ts status` shows.

### Publishing

From the repo root. The scripts read the keys and tokens from `.secrets/` ([Credentials](#credentials)). Patches need Homebrew's `bsdiff` (`brew install bsdiff`); without it, phones download whole bundles.

```sh
npm run update:preview -- --message "<what changed>"       # prova builds; member-prova does this on every push
npm run update:production -- --message "<what changed>"    # refuses while an event is open
```

Both run `node scripts/member/update.ts publish --channel <preview|production> --message "…"`, which also takes `--platform <ios|android|all>`, `--no-legacy`, `--announce-new-build`, `--dry-run` and `--allow-dirty`. For each platform it:
1. production only: refuses uncommitted changes (`--allow-dirty` overrides), then runs the open-event guard ([deploy.md › Phone updates](deploy.md#phone-updates-never-while-an-event-is-open));
2. runs `expo export` with the variant's file, and finds the runtime;
3. writes the manifest, signs it here, and checks the signature against the certificate;
4. uploads the assets the Worker lacks, then the patches (each checked with `bspatch` first), then the update record, and **last the pointer**, so phones never see half an update;
5. asks the Worker the way a phone does, and checks what it serves: the signature, every asset, a patch;
6. until the cut, publishes the same update to EAS for the phones on the old builds ([Transition](#transition-until-28-dec)).

`--dry-run` stops before the first upload and lists what it would send.

**Production updates go out from the laptop only:** the production signing key never leaves it. `member-release.yml` never publishes updates.

### Rolling back

```sh
node scripts/member/update.ts list --channel production --platform <ios|android>       # updates and builds of this runtime, newest first; → marks what phones get
node scripts/member/update.ts rollback --channel production --platform <ios|android>   # republish the update before the current one
node scripts/member/update.ts rollback --channel production --platform <ios|android> --to <update id>
node scripts/member/update.ts rollback-to-embedded --channel production --platform <ios|android>   # back to the build's own bundle
```

- **A rollback republishes** the older update under a new id and time, because phones only load a newer one. It reaches them like any update: about 1–2 minutes while they're open. Rolling back twice goes back two updates.
- **`rollback-to-embedded`** sends a signed directive: phones drop every update and run their build's own bundle.
- **One platform per command.** `--runtime <fingerprint>` picks a runtime other than the one of the code on the laptop.
- **Neither runs the guard:** they're how a bad update is undone, at an event too. Don't use them to get round the rule.
- **They don't touch EAS.** For the old builds, until the cut: `npm run eas -- update:rollback` (it asks which).

### Who runs what

```sh
node scripts/member/update.ts status --channel <preview|production>
```

For each platform and runtime it shows:
- how many phones, and what the Worker serves them;
- how many phones run each update, with its message, and when they were last seen. `embedded` is the build's own bundle;
- `!!!` lines: an update that phones report as failed. expo-updates went back to the previous one after a crash at launch. Roll it back.

A phone reports what it runs at its next check, so the counts lag by up to a minute. Phones on the old builds talk to EAS, so they aren't listed.

## Releases

### Builds

```sh
node scripts/member/build.ts --variant <preview|production|production-personal> --platform <ios|android> [--upload] [--out <dir>] [--allow-dirty]
```

1. Loads the variant's file and sets `BUILD_NUMBER`: the minutes since 1 Jan 2026 UTC, so there's no counter and it rises on any machine. Android also gets Firebase's `google-services.json`.
2. Checks the config: our build number, our update URL, the right certificate and key id.
3. Computes the fingerprint and passes it to the native build.
4. `expo prebuild --clean`, then:
   - iOS: the App Store profile, a temporary keychain with the distribution certificate, manual signing, archive, and an `.ipa`;
   - Android: `gradlew :app:bundleRelease`, signed with the upload key.
5. Checks the binary: ids, build number, the embedded runtime equals the fingerprint, the update URL and key id; on iOS `aps-environment` is production; on Android the upload key's signature and Firebase's config.
6. With `--upload`:
   - iOS: `xcrun altool` to App Store Connect. Once Apple has processed the build, it joins the internal groups, and for `production-personal` the external group «Membres Barrakudes», submitted to Beta App Review when Apple asks for it;
   - Android: a Play edit with the bundle and R8's `mapping.txt`, released to the variant's track (prova: internal testing; production: production, which Google reviews);
   - then it records the build's own bundle on the update Worker, as a base for patches, and pushes the tag `native/<channel>/<platform>/<fingerprint>`.

- Without `--upload` it only builds and checks. Production refuses uncommitted changes (`--allow-dirty` overrides).
- The binary and `build.json` stay in `--out` (default `temp/member-builds/<variant>-<platform>-<build number>`).
- If the store took the build but the Worker step failed: `node scripts/member/build.ts --record-embedded <out dir>`.
- **On the Mac** it needs Xcode 27.2, the JDK 17 (Homebrew's `openjdk@17`, which it finds by itself), the Android SDK (Android Studio's, or `ANDROID_HOME`) and the files in `.secrets/`.
- The root scripts `npm run member:build -- …`, `npm run member:fingerprint -- …` and `npm run member:updates -- …` are the same three scripts.

### GitHub Actions

Both workflows run on GitHub's standard runners, which are free on a public repo: Android on `ubuntu-24.04`, iOS on `xcode-27` with Xcode 27.2. Their secrets live in the GitHub environments `member-prova` and `member-release`, set with `! scripts/github-secrets.sh` ([secrets.md › The phones' release secrets](secrets.md#the-phones-release-secrets-github-environments)).

**`member-prova.yml`: «Comandes prova», on every push to main**
- **When:** a push to `main` that touches `apps/member/**` or `packages/**`, except tests and Markdown. By hand: Actions › Member prova › Run workflow, or `gh workflow run member-prova.yml --ref main`.
- **First** the fingerprint of each platform, and whether it has a build (its tag).
- **A platform with a build** gets a signed update on the prova server, with the commit's subject as the message. Until the cut it goes to EAS too, if `member-prova` holds `EXPO_TOKEN`; otherwise the run skips that with a notice.
- **A platform without one** is built and uploaded: TestFlight internal testing, or Play internal testing.
- **`force_build`** (by hand) builds both platforms even when they have builds. It's for what the fingerprint skips on purpose: the app's name, icons, splash and `google-services.json`.
- One run at a time. A newer push waits, and replaces any run still waiting.

**`member-release.yml`: «Comandes Barrakudes», on a tag or by hand**
- **When:** a pushed tag `v*`, or by hand from main: `gh workflow run member-release.yml --ref main [-f force_build=true]`.
- **The guard first:** the commit must be on main, and no event may be open. It reads `openEvents` from the public `GET https://comandes.barrakudesbegur.org/v1/health`. Above 0, or unreadable, nothing goes out. In an emergency only, after a manager agrees: `-f accept_open_events=<how many are open>`.
- **The fingerprints:** Android's `production`, iOS's `production-personal`.
- **Builds only:** a platform without a build is built and uploaded, Android to Play production and iOS to TestFlight's external group, once **you approve** the `member-release` environment. The job runs the guard again after the approval, since it can come much later.
- **No updates:** JavaScript reaches production phones with `npm run update:production`, from the laptop.

### How to ship

- **A JavaScript fix** (screens, texts, logic, assets):
  1. Merge to `main`. `member-prova` publishes it to the prova apps within minutes, and an open prova phone runs it a minute or two later. Check it there.
  2. With no event open, from a clean tree on the laptop: `npm run update:production -- --message "<what changed>"`.
- **A native change** (a native module or config plugin, an Expo SDK bump, anything the fingerprint sees):
  1. Merge to `main`. `member-prova` builds both platforms and uploads them. Testers install from TestFlight or Play. Until they do, their builds get no more updates, since the fingerprints differ, so a phone never runs JavaScript its native side can't carry.
  2. Production: `git tag v0.1.1 && git push origin v0.1.1`, then approve the run.
  3. A change to the name, icons, splash or `google-services.json` needs `force_build`.
- **A production release** goes in this order: the API, then the web build ([deploy.md](deploy.md)), then the phones.
- **Never while an event is open** ([deploy.md › Phone updates](deploy.md#phone-updates-never-while-an-event-is-open)). Prova has no guard: staging events are tests.
- **No native release in the days before an event** unless it must go. Google's review can take days, Apple warns that 18–25 Dec is slow, and Play's auto-update can swap the app under a member at the event. The native freeze is **Tue 15 Dec**.

## Push

- **Who gets what:** domain.md › Notifications. The planner is `apps/api/src/integrations/push/planner.ts`.
- **Registering:** the app asks for permission, then sends `PUT /v1/me/push-token`. One call carries the phone's own token (APNs or FCM, with the bundle id, and whether an iPhone build is development-signed) and, until the cut, its Expo token. A token Apple or Google rolls while the app runs is sent again.
- **Sending:** the room's alarm sends each push to Apple (`api.push.apple.com`, or the sandbox for development-signed builds) or to Google (FCM v1, project `comandes-play`), at most 6 at a time. Apple, Google and Expo keep trying for 10 minutes. The payload copies Expo's, so the app's tap routing didn't change. Apple and Google answer at once, so a dead token is deleted in the same run.
- **The switch, `PUSH_SENDER`**, a var in `apps/api/wrangler.jsonc`:
  - `direct`: each device with its own token gets Apple or Google straight, and the rest go through Expo;
  - `expo`: everything goes through Expo. It's the kill switch until the cut (runbook.md › Phones).
  - Staging is `direct`. Production stays `expo` until staging's device checklist passes, then `direct`.
  - With `direct` but a key missing (`APNS_PRIVATE_KEY`, `FCM_SERVICE_ACCOUNT`), that platform goes through Expo, with a warning in the logs.
- **A later notice replaces an earlier one** about the same thing: each carries a collapse id, `order:<id>` or `stock:<menu entry id>`. So «Part de la 12 llesta» gives way to «Comanda 12 llesta».
- **No silent pushes.** The app clears a stale «a punt» or new-order notice itself once the order is taken or handed over, while it's open or when it comes back to the foreground. Stock notices stay.
- **Local `wrangler dev` can't reach APNs**: workerd has no HTTP/2 locally. Try iPhone pushes on staging. FCM works locally. Locally `PUSH_SENDER` is `expo`.
- **In the logs** (the API Worker): «APNs refused a push», «APNs unreachable», «FCM refused a push», «FCM unreachable», «Could not sign an APNs provider token», «Could not get an FCM access token».
- **The keys:** Apple's APNs key `VDYG8U4D2F` (team `QWUV9H4A3G`, sandbox and production, every app of the team; step 5) and the FCM service account `expo-fcm@comandes-play.iam.gserviceaccount.com` (step 8). Setting and rotating them: secrets.md.

## Credentials

Nothing here goes into git. Values are never printed, by the scripts or here.

| What | On the laptop | GitHub secret | If it's lost |
|---|---|---|---|
| App Store Connect API key, Team key `3JV8WF5B4S` (Admin) | `~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8`; the issuer id in `.secrets/asc-issuer-id` | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY` | Apple won't download it again: make a new key (step 4) |
| iOS distribution certificate, serial `7FBB50C97F1A0B7AEB203E7EB098363E`, until 30 Nov 2027 | `.secrets/ios/dist-cert-7FBB50C97F1A0B7AEB203E7EB098363E.p12`, and its password in the `.json` beside it | `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD` | the password manager |
| App Store profiles | `.secrets/ios/profiles/<bundle id>.app_store.mobileprovision`, for `….preview` and `….personal` | `IOS_PROFILE_BASE64`, each environment its app's | make it again at Apple, with the same certificate |
| Android upload keystores | `.secrets/android/<package>.jks`, with the passwords and alias in the `.json` beside it, for `….preview` and `org.barrakudesbegur.comandes` | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | the password manager. A reset at Google takes about 48 h |
| Play service account | `.secrets/play-service-account.json` | `PLAY_SERVICE_ACCOUNT` | a new key (step 7) |
| Firebase's config | `.secrets/google-services.json` | `GOOGLE_SERVICES_JSON_BASE64` | download it again (step 8) |
| Update signing keys | `.secrets/updates/<preview\|production>/private-key.pem`; the certificates are `apps/member/certs/` | preview's only: `UPDATES_SIGNING_KEY` in `member-prova` | production's: the password manager. Without it, existing builds take no more updates until new builds |
| Update publish tokens | `.secrets/updates/<preview\|production>/publish-token` | `UPDATES_PUBLISH_TOKEN` | make a new one (secrets.md › `PUBLISH_TOKEN`) |
| APNs key, FCM key | `.secrets/apns-AuthKey_VDYG8U4D2F.p8`, `.secrets/fcm-service-account.json` | none: they're the API's Worker secrets | Apple won't download the `.p8` again: make a new key |

- **Where they came from:** the keystores, the `.p12` and the profiles were downloaded from Expo on 5 Dec through its API (the same data `eas credentials` gives), never printed. Both keystores and the `.p12` open with their passwords. Play proves a keystore: an upload signed with the wrong key is refused.
- **Backups (the user):** the production update signing key, both keystores and the `.p12`, in the password manager.
- **Another Mac:** copy `.secrets/` and `~/.appstoreconnect/private_keys/` (mode 600), then `brew install bsdiff openjdk@17`.
- **A capability change on an App ID** (Tap to Pay, say) invalidates its profiles. Make a new App Store profile (developer.apple.com › Profiles, or the App Store Connect API), put it at the same path, then rerun `! scripts/github-secrets.sh`.
- **Expo still holds copies until the cut:** the keystores, the `.p12`, the profiles, the APNs key, the FCM key, the Play key and the App Store Connect key. The cut deletes them there and replaces the APNs and FCM keys.

## Transition until 28 Dec

The phones members installed before the switch run builds made on EAS: as of 5 Dec, the Android production build 5, the TestFlight build `0.1.0 (5)`, the organizer's ad hoc build, and prova's. They ask Expo's servers for updates, and that URL can't change without a new build. Until the cut:

- **Every `update:*` also publishes to EAS**, from `app.config.ts`'s `LEGACY_EAS=1` branch. It reproduces those builds' config exactly, so `eas update` computes their runtimes.
  - On the laptop it uses your Expo login (`npm run eas -- whoami`). In `member-prova` it needs `EXPO_TOKEN` (from `.secrets/expo-token`, by `scripts/github-secrets.sh`).
  - `--no-legacy` skips it.
  - A failure on our Worker doesn't hold the EAS publish back, but the run still fails.
- **Nothing those builds hash may change before the cut:** dependency versions, `plugins/with-apple-tap-to-pay-assets.ts`, the splash, `.easignore`, `eas.json` (plan.md › Decisions log, 5 Dec). Otherwise their runtimes drift and the EAS updates reach nobody. The script warns when that happens.
- **How fast they take an update:** once they run JavaScript published since 5 Dec, the same rules as the new builds, against EAS: within a minute or two while open. Before that, two cold starts ([deploy.md › Phone updates](deploy.md#phone-updates-never-while-an-event-is-open)).
- **Asking them to install:** once the new builds are in the stores, publish with `--announce-new-build`. Production phones on the old builds then show «Instal·la la versió nova de l'app», with «Obre TestFlight» or «Obre Google Play». Prova's testers install by hand, with no banner.
- **Push:** the app registers both tokens, so `PUSH_SENDER=expo` sends everything through Expo again.
- **Who has moved:** `update.ts status` lists the phones on the new builds. The rest are still on old ones.
- **Builds on EAS's cloud** stay a fallback ([below](#fallback-eas-cloud-build)).

**The cut, Mon 28 Dec**, the day after the Quina:
1. Delete the `LEGACY_EAS` branch (`app.config.ts`, `fingerprint.config.cjs`) and the EAS publish step (`update.ts`, `member-prova.yml`, `EXPO_TOKEN`).
2. A JavaScript update: the app stops asking Expo for push tokens and turns off its automatic registration with Expo.
3. The API: remove the Expo sender, `expo_push_tokens` (a migration), `PushTokenInput.token`, `PUSH_SENDER` and `EXPO_ACCESS_TOKEN`.
4. Delete `apps/member/eas.json` and the `npm run eas` script.
5. On Expo: delete the credentials, the environment variables and the robot tokens, and unlink GitHub. The account stays, dormant; deleting it is the user's choice.
6. Rotate the FCM key Expo holds (step 8). The user replaces the APNs key, about 2 minutes in Apple's portal (secrets.md › `APNS_PRIVATE_KEY`).

After the cut, the old builds get no updates until they install the new one, and no Expo service is left.

## Fallback: EAS cloud build

Until the cut, if our pipeline can't make a store build that must go out. Expo still holds the signing credentials, and the free plan's build quota is separate from its spent CI minutes: 10 iOS and 12 Android builds left for December on 5 Dec (`npx eas-cli account:usage`). It hasn't been tried since the switch. Know first:
- **`eas build` needs the Expo project id in the config**, and `app.config.ts` now writes it only with `LEGACY_EAS=1`. EAS's builders read the config with `eas.json`'s `env` and the EAS environments' variables, never your shell. A `LEGACY_EAS=1` build is a build like the old ones: it takes updates from EAS, and none after the cut. A build on our update server needs a change to `app.config.ts` first, and that may move the fingerprint.
- **Build numbers:** EAS's counter is far below ours, and the stores refuse a lower number. Set it first: `npm run eas -- build:version:set --platform <ios|android> --profile <profile>`.
- **Upload:** `npm run eas -- submit --profile <profile> --platform <ios|android> --latest`, or the `.ipa` with `xcrun altool` (step 5b).
- **Then push its tag** (`git tag native/<channel>/<platform>/<fingerprint> && git push origin native/<channel>/<platform>/<fingerprint>`), or the workflows build it again. Our Worker doesn't know its bundle, so phones on it download whole updates, without patches.

## One-time setup (the record)

### 1–3. Expo, the EAS project and its environments (until the cut)

The Expo organization `barrakudesbegur` owns the project `comandes` (its id is in `apps/member/src/platform/expo-project.ts`). Its EAS environments `preview` and `production` hold `EXPO_PUBLIC_API_ORIGIN` and the file variable `GOOGLE_SERVICES_JSON`, and `apps/member/eas.json` has the old build and submit profiles. Only the legacy EAS publish and the [fallback build](#fallback-eas-cloud-build) use them; they go at the cut. Run eas-cli through the root script, which pins it: `npm run eas -- <command>`.

### 4. The App Store Connect API key (the personal Apple account)

**Done 30 Nov:** a Team key, Key ID `3JV8WF5B4S`, role Admin. The `.p8` is `~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8` (600), and the issuer id is in the gitignored `.secrets/asc-issuer-id`. Our scripts upload builds and manage TestFlight with it, without an Apple ID password or two-factor prompts. `~/.config/comandes/eas.env` holds the same for eas-cli, until the cut. Another Mac: copy both files.

For the organization's Apple account later:
1. App Store Connect › Users and Access › Integrations › App Store Connect API › **Team Keys**. If it asks, press **Request Access** first (the Account Holder can).
2. **Generate API Key**: name `comandes release`, access **App Manager**. Generate.
3. Note the **Issuer ID** (above the table) and the key's **Key ID**. **Download** the `.p8`: Apple lets you do it only once.
4. Move it to `~/.appstoreconnect/private_keys/AuthKey_<KEY ID>.p8` (`chmod 600`), and put the issuer id in `.secrets/asc-issuer-id`. The key id `3JV8WF5B4S` is the default in `scripts/member/lib/secrets.ts` and `scripts/github-secrets.sh`: change both, then rerun `! scripts/github-secrets.sh`.

### 5. The first iPhone build and the TestFlight app (done 30 Nov)

Everything on the personal Apple team `QWUV9H4A3G` (individual):

| What | Id |
|---|---|
| Bundle id `org.barrakudesbegur.comandes.preview` («Comandes prova», Push Notifications on) | `NVJ36VFZ4Z` |
| App Store Connect app «Comandes prova», Catalan, SKU `comandes-preview`, full access | Apple ID `6841015174` |
| Distribution certificate, made by EAS through the API key | serial `7FBB50C97F1A0B7AEB203E7EB098363E`, expires 30 Nov 2027 |
| App Store provisioning profile, made by EAS | `5942LR6RUV`, expires 30 Nov 2027 |
| APNs key «comandes APNs», Sandbox & Production, team scoped: the API's `APNS_PRIVATE_KEY`, and on EAS until the cut | Key ID `VDYG8U4D2F` |
| TestFlight internal group «Membres Barrakudes», every build | `6989b9e6-9a28-4498-baaf-7e7eecc4683c` |
| First build `0.1.0 (1)`: in TestFlight, ready for internal testing, in the group | EAS build `70b94353-dcf8-47f1-b093-770a7a89bfb3` |

- **The bundle id** was made through the App Store Connect API, and the app record in the App Store Connect website (Apple's API can't create apps).
- **The APNs key** was made in the developer website (Certificates, Identifiers & Profiles › Keys): Apple's API doesn't create keys. Its `.p8` is the gitignored `.secrets/apns-AuthKey_VDYG8U4D2F.p8` (600). Apple won't download it again, so keep a copy where the other secrets live. One key serves every app of the team, sandbox and production. The organization's account will need its own.
- **New builds:** `member-prova`, or `node scripts/member/build.ts --variant preview --platform ios --upload` ([Builds](#builds)).
- **«What to Test»:** the script doesn't write it. Write it in App Store Connect › TestFlight, if it matters.

**Testers** (internal testing, no review, up to 100): each member becomes a user of the personal team, then joins «Membres Barrakudes».
1. App Store Connect › Users and Access › **+**: their email, role **Marketing** (the least role Apple lets be an internal tester: Account Holder, Admin, App Manager, Developer or Marketing), **only** the app «Comandes prova» (not all apps), no access to certificates. Apple emails them; they accept with their Apple Account. An individual team holds up to 50 users.
2. Once they've accepted: TestFlight › Internal Testing › «Membres Barrakudes» › Testers › **+**. TestFlight emails them; they install TestFlight on the iPhone, then the app.

Both steps also work through the App Store Connect API with the same key (`POST /v1/userInvitations` with `roles: ["MARKETING"]`, `allAppsVisible: false`, `provisioningAllowed: false` and the app in `visibleApps`; then `POST /v1/betaTesters` with the group), from the gitignored `.secrets/testers.txt`.

### 5b. Production on iPhones: «Comandes Barrakudes» and its public link (30 Nov, second session)

Members install the production app from **one TestFlight public link**, shared in the group chat: https://testflight.apple.com/join/3SDTK6Nu. No Apple team invitation, no role: anyone with the link installs TestFlight, then the app, and signs in with their Barrakudes account like on Android. **Build `0.1.0 (5)` passed Beta App Review** (`BETA_APPROVED`, checked 5 Dec), so the link works.

| What | Id |
|---|---|
| Bundle id `org.barrakudesbegur.comandes.personal` («Comandes Barrakudes», Push Notifications on), made through the App Store Connect API | `2QVY6PF2M5` |
| App Store Connect app «Comandes Barrakudes», Catalan, SKU `comandes-personal`, full access (made in the website) | Apple ID `6841124800` |
| App Store provisioning profile, with the same distribution certificate as prova | in `.secrets/ios/profiles/`, expires 30 Nov 2027 |
| TestFlight internal group «Equip» (made by EAS as «Team (Expo)»): the account holder, every build | `ba9675e5-33e7-4cfa-a47b-1d94935cb2de` |
| TestFlight **external** group «Membres Barrakudes», public link on, no tester limit | `dedd0612-60a6-40ed-b53f-6af13786ae11` |

- **Test information** (TestFlight › Test Information, or `betaAppLocalizations`): a description in Catalan, Spanish and English («Només per a membres de l'associació…»), the association's public email for feedback (from `GET /v1/organization`), and the privacy policy `https://comandes.barrakudesbegur.org/privadesa`.
- **Beta App Review details:** sign-in required, with the review account (app-review.md, ADR 0009): User Name `revisio@comandes.invalid`, the password from `.secrets/review-sign-in-production` (typed by the user), and notes in English on how to sign in through «Accés de revisió» and try the demo event «Demostració», paying in cash. Tap to Pay isn't in this build. The contact is the account holder (name, email and phone: the user's, never in git). Apple rejected `0.1.0 (2)` for the lack of a demo account (2.1(a), 1 Dec).
- **Later builds** of the same version usually pass without a new review, but each one must still join the external group and be submitted. `build.ts --upload` does both (`POST /v1/betaGroups/{id}/relationships/builds`, then `POST /v1/betaAppReviewSubmissions` when the build's state asks for it).
- **New builds:** `member-release` on a `v*` tag, or `node scripts/member/build.ts --variant production-personal --platform ios --upload`. JavaScript changes reach these phones as updates, never while an event is open.
- **Upload by hand**, if a script step fails after the build: `xcrun altool --upload-app -f <the .ipa> -t ios --apiKey 3JV8WF5B4S --apiIssuer "$(cat .secrets/asc-issuer-id)"` (the key is found in `~/.appstoreconnect/private_keys/`). It takes seconds, and Apple processes the build in about 10 minutes.
- **The 18 team invitations** to prova (internal testing) are withdrawn once the link works, so members aren't users of the personal Apple team. Prova on iPhones stays for the account holder.

### 5c. The ad hoc build: retired (5 Dec)

TestFlight's public link works (5b), so the ad hoc build from Expo retires. The organizer installs «Comandes Barrakudes» from the link, over the ad hoc app: it's the same bundle id. Until then, the ad hoc app gets the production updates through EAS; after the cut, none. At the cut these go too: the device registration link on Expo, `~/.config/comandes/tools/adhoc.mjs`, `eas.json`'s `production-personal-adhoc` profile and `.secrets/ios/profiles/org.barrakudesbegur.comandes.personal.ad_hoc.mobileprovision`.

### 5d. Tap to Pay on iPhone: the entitlement (requested 1 Dec, personal team)

Two separate approvals, and Comandes needs both:
- **The merchant's:** Apple's Tap to Pay terms, once per Stripe account. **Accepted 1 Dec** by the user in Apple Business with the association's own Apple Account (from a Stripe onboarding link, runbook.md › Stripe Terminal app on iPhones). It already lets Stripe's Terminal app charge for the association, and it stays when the app moves to the organization account.
- **The app's:** the entitlement `com.apple.developer.proximity-reader.payment.acceptance`, granted to the developer team. **Requested 1 Dec from the personal team `QWUV9H4A3G`**, without waiting for the organization account (plan.md › 2026-12-01 · iPhone Tap to Pay), with Apple's form (developer.apple.com/tap-to-pay › Entitlement Request Form). Answers: PSP Stripe; no app on the App Store yet, 1 new app; 0–99 iPhones; specific third parties (unlisted); bundle ids `org.barrakudesbegur.comandes.personal` and `….preview`; one merchant, the association; Spain from Dec 2026.

What follows:
1. **Development entitlement: granted 1 Dec** (Case-ID 23842431; quote it in every reply). It works only in development-signed builds on iPhones registered to the team: TestFlight, ad hoc and App Store builds fail to sign with it. Our build script signs for the App Store only, so the test build is made by hand on the Mac: `expo prebuild` with `APP_VARIANT=production APPLE_ACCOUNT=personal TAP_TO_PAY_IOS=1`, then `xcodebuild` with automatic signing for team `QWUV9H4A3G` (`-allowProvisioningUpdates` with the App Store Connect key: `-authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8 -authenticationKeyID 3JV8WF5B4S -authenticationKeyIssuerID <.secrets/asc-issuer-id>`), then installed on a cabled iPhone with `xcrun devicectl device install app`.
   - **Done 1 Dec:** the «Tap to Pay on iPhone» capability ticked on the App ID `org.barrakudesbegur.comandes.personal` (developer.apple.com › Identifiers; the App Store Connect API can't, its `capabilityType` has no such value). Without it, signing fails with «Entitlement com.apple.developer.proximity-reader.payment.acceptance not found». Ticking it invalidated that App ID's profiles ([Credentials](#credentials)). `….preview` isn't ticked yet.
   - **The build, from the repo root:** `cd apps/member && APP_VARIANT=production APPLE_ACCOUNT=personal TAP_TO_PAY_IOS=1 npx expo prebuild -p ios --clean`, then in `ios/`: `xcodebuild -workspace Comandes.xcworkspace -scheme Comandes -configuration Release -destination 'generic/platform=iOS' -derivedDataPath build/dd -allowProvisioningUpdates -authenticationKeyPath … -authenticationKeyID 3JV8WF5B4S -authenticationKeyIssuerID … DEVELOPMENT_TEAM=QWUV9H4A3G CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" build` (about 4 minutes after the first).
     - **Export `EXPO_PUBLIC_API_ORIGIN=https://comandes.barrakudesbegur.org` for both commands**, as `variants/production-personal.env` has it. Metro writes it into the bundle during `xcodebuild`; without it the app looks for `wrangler dev` on port 8787 and says «No s'ha pogut connectar» at sign-in (it happened on 1 Dec).
     - For a new iPhone, plug it in, then the same with `-destination id=<its UDID>` (from `xcrun devicectl list devices`): it registers the phone and re-signs.
     - Install with `xcrun devicectl device install app --device <UDID> ios/build/dd/Build/Products/Release-iphoneos/Comandes.app`. iOS then asks for Developer Mode (Settings › Privacy & Security).
     - The app has a development `aps-environment` and registers its token as such, so with `PUSH_SENDER=direct` the API pushes to it through Apple's sandbox. Through Expo it may get none; local notifications work either way.
   - Apple's guide and checklist: https://apple.box.com/v/ttpoirequirements (v1.8, Oct 2026). docs/ops/tap-to-pay-iphone-review.md maps every checklist item to the app and has the video scripts.
   - The review materials go to Apple's uploader for **Continental Europe** (its link is in Apple's email and in the general uploader page; kept out of git): email, Team ID, first country, the three videos (New User, Existing User, Checkout) and the filled checklist (`.numbers`). Then **reopen the case** by email to ttpoientitlements@apple.com, with the Case-ID, asking for the publishing entitlement.
   - The checkout video is filmed with a second phone (Tap to Pay screens can't be screen-recorded) and must show a PIN entry, which Spain requires: in live mode, a real card above the contactless limit (refunded after), or Stripe's physical test cards in test mode (amounts ending in .03).
   - The Marketing Toolkit (Apple's in-app banner and push copy, which the app must use instead of its own artwork) is behind a form linked from Apple's email (Apple asks not to share it publicly). **Requested 1 Dec** for Team ID `QWUV9H4A3G`, regions «Spain» and «Spain Catalan», agreeing to Apple's marketing guidelines. Apple's toolkit link arrived the same day (kept out of git). What the app uses from it: the Catalan «Hero» in-app tile (`In_App_Tiles` › `…_Hero.zip`, its two JPGs) as the announcement, in the gitignored `apps/member/assets/apple-tap-to-pay/` (`hero-9x16.jpg`, `hero-1x1.jpg`), and Apple's Catalan copy («Tap to Pay a l’iPhone», the push «Proposta de valor»). On a new Mac, copy the two JPGs there again before an iPhone build, or the announcement falls back to text. GitHub Actions never has them, so an iPhone Tap to Pay build is made on the Mac.
2. **Reply to that email asking for distribution** (TestFlight and App Store). Apple reviews the app: expect videos of the new-user, existing-user and checkout flows and their checklist (Stripe's Tap to Pay guide has the requirements). The «How to Tap» screen is already in the app (plan.md › W6).
3. **Then:** add the capability to both App IDs (developer.apple.com › Identifiers), make new App Store profiles, set `TAP_TO_PAY_IOS=1` in `apps/member/variants/production-personal.env` (and `preview.env`), and make new iPhone builds: the fingerprint changes. The API's `TAP_TO_PAY_PLATFORMS` already has `ios`.
- If Apple asks for the request to come from the merchant's own developer account, it waits for the organization account, and Stripe's Terminal app stays the way to charge on iPhones.

### 6. Google Play (done 30 Nov, except the last steps)

Both apps live on the user's **personal** Play Console developer account. Each is a free app (not a game), default language Catalan, with Play App Signing on: Google holds the app signing key, and the upload keystore is in `.secrets/android/` ([Credentials](#credentials); Expo's copy goes at the cut).

| App | Package | Variant | Internal testing opt-in link |
|---|---|---|---|
| «Comandes» | `org.barrakudesbegur.comandes` | `production` | https://play.google.com/apps/internaltest/4701476619526064117 |
| «Comandes prova» | `org.barrakudesbegur.comandes.preview` | `preview` (staging, Stripe test mode) | https://play.google.com/apps/internaltest/4700908618543574756 |

- **Releases:** our builds go to internal testing (prova) or production («Comandes Barrakudes»), released to everyone at once (`completed`). Closed testing: see **Closed testing and the first review** below. Nothing is on open testing.
- **The first upload** went through `eas submit` (the service account, step 7) as a *draft* release, then «Save and publish» in the Console. Play binds the package name when the app is created, so the API accepts the first bundle; it only refuses non-draft releases on an app that has never been rolled out. Since that rollout, `completed` passes Play's validation.
- **Testers:** the email list «Membres Barrakudes» (it belongs to the developer account, so both apps share it; 19 accounts on 30 Nov). Testers see a temporary name («org.barrakudesbegur.comandes (unreviewed)») until the app's first review passes. Internal testing releases are never reviewed, so that first review only happens through a closed (or wider) release (below).
- **Store listing, done on both apps (30 Nov):**
  - Main store listing in Catalan (`ca`, the default), Spanish (`es-ES`) and English (`en-US`): the name («Comandes» or «Comandes prova»), a short and a full description for members only (prova's says it's the test version, on the test server with test payments). They went in through the Android Publisher API (`edits.listings`, `edits.details`, `edits.images`) with the service account (step 7), committed as edits. To change a text, edit it in Play Console › Grow users › Store presence › Store listings › Default store listing (Edit; «Next language» walks ca → en-US → es-ES; Next › Review › Save), or commit another API edit.
  - **Rename and members-only wording (the user's call, 30 Nov evening):** the name becomes «Comandes Barrakudes» («Comandes Barrakudes (prova)» for prova). The short description becomes «Només per a membres de Barrakudes» / «Solo para miembros de Barrakudes» / «For Barrakudes members only», and prova's keeps the test note: «Versió de prova. Només per a membres de Barrakudes», «Versión de prueba. Solo para miembros de Barrakudes», «Test version. For Barrakudes members only». Each full description gains a first line: «Només per a membres de Barrakudes: cal un compte de Barrakudes per entrar.» / «Solo para miembros de Barrakudes: necesitas una cuenta de Barrakudes para entrar.» / «For Barrakudes members only: you need a Barrakudes account to sign in.» The rest is unchanged. The Review step asks for an **AI asset declaration**, and the user chose «Don't label assets».
    - «Comandes prova»: **saved** on 30 Nov. It waits in Publishing overview as a change not yet sent (prova has no reviewed track, so it can't be sent on its own).
    - «Comandes»: **not saved yet**. On its Review step the AI declaration shows «Label assets as created or edited using AI», greyed out, and the «Label AI-generated assets» dialog has most graphics ticked. This most likely came from a misclick while the listing was going into review. Saving now would label the graphics as AI, against the user's choice. To fix: in the Asset library (Grow users › Store presence), or in that dialog, untick every graphic without pressing «Label assets and submit», so «Don't label assets» can be picked; then redo the edits above and Save. They then wait in Publishing overview as a new batch, behind the changes already in review.
  - Graphics, on the Catalan listing (the translations fall back to them): the 512 px icon, the 1024 × 500 feature graphic, five phone screenshots (Nova, the charge sheet, Comandes, Per portar, and the bar view), and two tablet screenshots (the bar and its «Venda» panel) as both 7- and 10-inch sets. All are made from `design/app-icon/` (`store.py` and `store-screenshots.mjs`, see its README) and sit in `design/app-icon/store/`.
  - **Replaced on 4 Dec** («Comandes Barrakudes» only; prova keeps the old ones): seven phone screenshots, and five tablet screenshots as both the 7- and 10-inch sets, each with a Catalan caption, plus a new feature graphic. They're made by `npm run screenshots` (`scripts/screenshots/`, an invented night on a local stack; captions in `store-captions.ts`) into `apps/member/store/`, which also holds the App Store sets (iPhone 6.9" and 6.3", iPad 13") for when there's an App Store listing. Uploaded through the Android Publisher API (`edits.images`: deleteall, then upload, on `ca`; validate, commit). With managed publishing off, the commit went straight to review. `design/app-icon/store/` is the older set.
  - Store settings: category **Business**; contact email the association's public one from `GET /v1/organization` (no phone, no website).
- **App content, done on both apps:**
  - Privacy policy: `https://comandes.barrakudesbegur.org/privadesa`, set on both apps on 30 Nov. It's the app-wide page of the customer app (no event in the URL), and it covers members and customers: what each app keeps, the legal bases, Stripe, Cloudflare, Google and Expo, transfers, retention and rights. Who's responsible and the contact email come from `GET /v1/organization`, never from git; `/avis-legal` and `/galetes` sit beside it. It goes to review with the other app-content items (sent on «Comandes» on 30 Nov, below); internal testing doesn't wait for it.
  - Ads: none. Advertising ID: not used (the bundle doesn't ask for `AD_ID`). Government app: no. Financial features: none (the app takes payments for the bar through Stripe; it offers no financial service). Health: none.
  - Content rating (IARC, «All other app types»): no violence, sex, language or drugs; online content (the menu) yes; **promotes or sells alcohol: yes** (it's a bar), so it's rated 18 / PEGI 18. No user-to-user sharing, no location shared with other users, no digital purchases.
  - Data safety, **submitted** (30 Nov): encrypted in transit; no account creation in the app, sign-in with accounts created outside it (through the organization); deletion on request, with `https://comandes.barrakudesbegur.org/privadesa` as the link (its «Els teus drets» says how, what's kept by law, and for how long); nothing shared with third parties. Collected, not optional unless noted:
    - name, email address, user ids: app functionality and account management (user ids also security);
    - other info (the link to the Google profile photo, from Google sign-in), stored: app functionality and account management;
    - user payment info (card reads through Stripe Terminal / Tap to Pay), processed ephemerally: app functionality and security;
    - precise location (Stripe Terminal asks for it), optional: app functionality and security;
    - other actions (the audit log): app functionality and security;
    - diagnostics (Stripe Terminal): analytics;
    - device or other ids (device registration, push token): app functionality, account management and security.

    **Submitted on 30 Nov** on both apps, after checking every answer against the list above (nothing changed); its store preview leaves out the payment info, since it's processed ephemerally.
  - Sign in details (30 Nov, both apps), the user's call: «Yes, restricted», with «Sign in details in this declaration provide full access…» ticked and **no username or password**. Play refuses an entry without a name and at least one instruction, so it holds the name «Members» and the note «Internal app for association members.» and nothing else. «Allow Google to use these sign-in details for testing» stayed on (Play's default; there's nothing to use). Review may reject it for lack of an account.
  - Target audience (30 Nov, both apps): **18 and over** only. «Restrict users that Google has determined to be minors» (optional) left off.
  - App content shows «You're all caught up» on both apps.
- **Closed testing and the first review (30 Nov):** «Send app for review» in Publishing overview stays locked until a closed, open or production release exists, because internal testing is never reviewed. So, on the lead's call, each app gets the track «Closed testing - Alpha», with countries **Spain only** (unsynced from production) and testers the list «Membres Barrakudes» (no feedback URL). The internal testing tracks and their opt-in links stay as they were.
  - «Comandes»: the internal `0.1.0 (3)` promoted to closed testing, release notes `<ca>` only, «Primera versió per a l'equip.», and **Publishing overview › Submit 15 changes for review** sent on 30 Nov (closed release, Spain, testers, store listings, all App content, store settings). Play runs quick checks for up to 14 minutes first, and says a review usually takes up to 7 days. To withdraw: Publishing overview › «Remove changes». Opt-in links, live once the review passes: web `https://play.google.com/apps/testing/org.barrakudesbegur.comandes`, Android `https://play.google.com/store/apps/details?id=org.barrakudesbegur.comandes`.
    The plan then changed (30 Nov evening, the user's call): «Comandes» goes to **production** instead, so its closed track stays unused. The submission above was left in review: «Remove changes» would withdraw all 15 changes, App content included.
  - «Comandes prova»: **stays internal only.** Its closed track keeps Spain and the testers as pending, unsent settings. The draft closed release (`0.1.0 (6)`, promoted from internal) was discarded on 30 Nov, so the track has no release.

**Still for the user (Play Console › each app):**
1. **Testers:** Test and release › Testing › Internal testing › Testers › «Membres Barrakudes» › add the members' Google account emails (up to 100) › Save. Send them the opt-in links above: each opens the link on their phone signed in with that account, accepts, then installs from Play. For Tap to Pay on Android against Stripe test mode, install «Comandes prova».
2. **Privacy policy:** done (above). If the policy's text ever changes, it's in `apps/customer/src/components/legal/`; the URL stays.
3. **Sign in details, Target audience, Data safety:** done on both apps (30 Nov, above). If review rejects «Comandes» for lack of access, the fix is a reviewer account: a dedicated Google account invited as a member, its password typed by you into Sign in details (never committed).
4. **«Comandes» listing rename:** clear the AI labels, then save the new name and descriptions (Store listing, above).

### 7. The Play service account (done 30 Nov)

- **Google Cloud project** `comandes-play` (new), with the **Google Play Android Developer API** enabled.
- **Service account** `comandes-play@comandes-play.iam.gserviceaccount.com`. Its JSON key is `.secrets/play-service-account.json` at the repo root (gitignored, `chmod 600`), and `PLAY_SERVICE_ACCOUNT` in both GitHub environments. It's also on EAS for `eas submit`, until the cut.
- **Play Console › Users and permissions:** the service account, on «Comandes» and «Comandes prova» only, with View app information, Edit and delete draft apps, Release apps to testing tracks, and Manage testing tracks and edit tester lists. No admin, no financial data. While the apps were drafts, that was enough to commit store listing edits (done 30 Nov); once they're published, listing edits through the API also need «Manage store presence», granted on «Comandes Barrakudes» on 4 Dec (without it, `edits:validate` answers 403).
- **Production releases (30 Nov):** on «Comandes Barrakudes» only, it also has **Release to production, exclude devices, and use Play App Signing** (Play Console › Users and permissions › the service account › App permissions › «Comandes Barrakudes» › Manage permissions; Play added the permissions that one depends on, 8 in all). `member-release` and `build.ts --variant production --upload` need it.
- **Another laptop:** copy the key file to the same path. **Rotate it**, then rerun `! scripts/github-secrets.sh`:
  ```sh
  gcloud iam service-accounts keys list --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  gcloud iam service-accounts keys create .secrets/play-service-account.json --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  chmod 600 .secrets/play-service-account.json
  gcloud iam service-accounts keys delete <OLD KEY ID> --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  ```

### 8. Android push (FCM) (done 30 Nov)

Android pushes go through Firebase Cloud Messaging (FCM v1): from the API itself with `PUSH_SENDER=direct`, through Expo otherwise (until the cut). Everything lives in the Google Cloud project `comandes-play` (step 7), with Firebase added to it:

| What | Id |
|---|---|
| Firebase project | `comandes-play` (number `125571099672`) |
| Android app «Comandes», `org.barrakudesbegur.comandes` | `1:125571099672:android:ee59b38c1912fbd589e76d` |
| Android app «Comandes prova», `org.barrakudesbegur.comandes.preview` | `1:125571099672:android:e9285db6551ee80f89e76d` |
| Service account for FCM v1, role Firebase Cloud Messaging API Admin only | `expo-fcm@comandes-play.iam.gserviceaccount.com` |

- **`google-services.json`** (one file for both packages) is the gitignored `.secrets/google-services.json`. The build hands its path to `app.config.ts` as `GOOGLE_SERVICES_JSON` (in CI, decoded from `GOOGLE_SERVICES_JSON_BASE64`), which sets `android.googleServicesFile`, and checks the result. Not for development builds: the `….dev` package isn't a Firebase app, and the Google services plugin fails a build whose package isn't in the file. For dev pushes, add `org.barrakudesbegur.comandes.dev` to Firebase first, then download the file again. EAS's file variable `GOOGLE_SERVICES_JSON` stays for the fallback build until the cut.
- **The fingerprint leaves the file out** (`fingerprint.config.cjs`), so an update never carries it: a change needs new builds (`force_build`). Checked on 30 Nov: the Android fingerprint is the same with and without the file.
- **The FCM v1 key** is the gitignored `.secrets/fcm-service-account.json` (600). The API sends with it as `FCM_SERVICE_ACCOUNT` (staging and production, set 5 Dec). Expo holds a copy until the cut.
- **Change the file:** download it again (`gcloud`, or Firebase console › Project settings › Your apps) to `.secrets/google-services.json`, rerun `! scripts/github-secrets.sh`, then build again with `force_build`.
- **Rotate the FCM key** (at the cut, so Expo's copy dies; never while an event is open, since each `secret put` is a new API version):
  ```sh
  gcloud iam service-accounts keys create .secrets/fcm-service-account.json --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  chmod 600 .secrets/fcm-service-account.json
  npx wrangler secret put FCM_SERVICE_ACCOUNT --env staging --cwd apps/api < .secrets/fcm-service-account.json
  npx wrangler secret put FCM_SERVICE_ACCOUNT --env production --cwd apps/api < .secrets/fcm-service-account.json
  gcloud iam service-accounts keys list --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  gcloud iam service-accounts keys delete <OLD KEY ID> --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  ```

### 9. Expo push security (until the cut)

Expo's «Enhanced security for push notifications» (expo.dev › barrakudesbegur › Settings › Access tokens) is **off** (30 Nov), so Expo accepts pushes for our tokens without an access token, and the API's Expo sender runs without `EXPO_ACCESS_TOKEN` (it's optional in `apps/api/src/env.ts`). To turn it on: add a robot user with an access token there, set it on both Workers ([secrets.md](secrets.md#expo_access_token)), deploy, and only then flip the switch: in the other order, every push through Expo fails. Expo Push goes at the cut, so it's not worth doing now.

## The commands

```sh
# Builds: GitHub Actions makes them; by hand on the Mac
node scripts/member/build.ts --variant preview --platform ios --upload               # → TestFlight, «Comandes prova»
node scripts/member/build.ts --variant preview --platform android --upload           # → Play internal testing, «Comandes prova»
node scripts/member/build.ts --variant production-personal --platform ios --upload   # → TestFlight, «Comandes Barrakudes» (prefer member-release: guard and review)
node scripts/member/build.ts --variant production --platform android --upload        # → Play production (prefer member-release)

# Fingerprints
node scripts/member/fingerprint.ts --variant production --platform android --json

# Updates
npm run update:preview -- --message "<what changed>"
npm run update:production -- --message "<what changed>"       # the guard; a clean tree
node scripts/member/update.ts status --channel production
node scripts/member/update.ts list --channel production --platform ios
node scripts/member/update.ts rollback --channel production --platform ios
node scripts/member/update.ts rollback-to-embedded --channel production --platform ios

# The update Workers (deploy.md)
npm run deploy:staging -w @comandes/updates
npm run deploy:production -w @comandes/updates
```
