# Builds, submissions and the rest of EAS: keep, hybrid or leave

Research for comandes' member app (Expo SDK 58, RN 0.88.1, `apps/member`), 5 Dec 2026. Research only: nothing in the repo was changed. The lead's correction applies throughout: this is an exploration, not a decision to leave. Each area weighs keeping EAS, a hybrid and leaving, with cost, effort, the risk before 22 Dec (rehearsal) and 27 Dec (Quina), and lock-in.

## 0. Facts checked today, first hand

These decide the approach, so they were checked on the machine or in primary code, not taken from blogs.

| Fact | How it was checked |
|---|---|
| **The Free plan still has EAS cloud builds this month:** 8 of 30 used (iOS 5/15, Android 3/15), billing period 1 Dec to 1 Jan, iOS concurrency 1. Update MAUs 3 of 1,000. Only the **CI/CD minutes** (EAS Workflows) are spent. So `eas build` from the laptop still works in December; only `.eas/workflows` don't. mobile.md's line «a change to the native side needs a build, which means the minutes reset or a paid plan» is wrong on this point. | `npx eas-cli@27.11.0 account:usage barrakudesbegur --json` (read-only) |
| **The fingerprint computes locally with no Expo login or EAS involved, and matches the live builds.** `APP_VARIANT=production node node_modules/expo-updates/bin/cli.js fingerprint:generate --platform <p>` gave Android `73f0a584…` and iOS `6db7a362…`, the runtimes status.md lists for Play build 5 and the TestFlight iPhones. | Ran it in `apps/member` |
| The native build computes the same hash by itself: expo-updates' Xcode phase (`create-updates-resources-ios.sh`) and Gradle task (`CreateUpdatesResourcesTask`) run `createFingerprintForBuildAsync`, which reads the app config **with the build's process env**, ignores `ios/**` and `android/**` when they're gitignored (CNG), and honours `EXPO_UPDATES_FINGERPRINT_OVERRIDE`. | `node_modules/expo-updates/utils/build/*.js`, `@expo/fingerprint` 0.22.0 source |
| The fingerprint drops `version`, `ios.buildNumber`, `android.versionCode` (`ExpoConfigVersions`, already in `fingerprint.config.cjs`) and always drops `googleServicesFile`. It **does hash `updates.requestHeaders`**. | `@expo/fingerprint/build/sourcer/Expo.js` |
| **How EAS Build sets the update channel:** after prebuild it writes `EXUpdatesRequestHeaders = {expo-channel-name: <channel>}` into `Expo.plist` and the meta-data `expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY` into `AndroidManifest.xml`. Native files, so the fingerprint doesn't see it. A local build must do the same or it asks EAS Update for no channel. | `expo/eas-cli` › `packages/build-tools/src/ios/expoUpdates.ts`, `…/android/expoUpdates.ts` (expo/eas-build is archived; build-tools moved there) |
| **`eas update` passes the shell's env through:** it bundles and resolves the runtime with `{...process.env, ...serverEnv, EXPO_NO_DOTENV: '1'}`. The EAS environment wins on a conflict. `--environment` is required from SDK 55. | eas-cli 27.11.0 `build/commands/update/index.js`, `build/utils/expoCli.js`, `build/utils/expoUpdatesCli.js`; Expo SDK 55 changelog |
| `expo prebuild` uses the template inside the `expo` package (`expo/template.tgz`), so it needs no network. SDK 58's Android template is **Groovy** `app/build.gradle` with Kotlin `MainActivity.kt`/`MainApplication.kt`; release signs with the debug keystore until something injects a real one. | `@expo/cli/build/src/prebuild/resolveLocalTemplate.js`; `tar -tzf node_modules/expo/template.tgz` |
| **AGP still reads `android.injected.signing.store.file/.store.password/.key.alias/.key.password`** (the properties Android Studio uses), so Gradle can sign a release with no Gradle code. RN 0.88's template uses AGP 9.2.1 and Gradle 9.4.1. | Strings in `StringOption.class` of the AGP 9.5.1 jar in `~/.gradle/caches`; `@react-native/gradle-plugin/gradle/libs.versions.toml` |
| `@expo/config-plugins` has `IOSConfig.ProvisioningProfile.setProvisioningProfileForPbxproj(projectRoot, { targetName, profileName, appleTeamId, buildConfiguration, codeSignIdentity })`. It sets manual signing on **one target only**, which is how EAS signs. | `node_modules/@expo/config-plugins/build/ios/ProvisioningProfile.d.ts` |
| **Xcode 27.2's `altool`:** `--upload-package <ipa> --api-key <id> --api-issuer <id> [--p8-file-path <p8>] [--wait] [--output-format json]`, plus `--build-status --delivery-id`. `--upload-app` is still listed. | `xcrun altool --help` on the Mac (Xcode 27.2, 27B52) |
| **Xcode 27.2's `xcodebuild -exportArchive`** takes `destination = upload` (uploads to App Store Connect itself), `manageAppVersionAndBuildNumber` (default YES), `method = app-store-connect`, `signingStyle`, `teamID`, `testFlightInternalTestingOnly`. | `xcodebuild -help` on the Mac |
| The SDK 58 Podfile honours `USE_CCACHE=1` and uses the prebuilt React Native core and Expo's precompiled modules by default (`EXPO_USE_PRECOMPILED_MODULES: true`). That makes iOS builds much shorter than older Expo numbers suggest. | `apps/member/ios/Podfile`, `Podfile.properties.json` |
| `ios/` and `android/` are **not committed** (CNG). The root `.gitignore` has `/apps/member/ios/` and `/apps/member/android/`, and `git ls-files apps/member/ios` is empty. `modules/tap-to-pay-education/ios` is committed, as it must be. | `git ls-files`, `.gitignore` |
| Generated `Info.plist` hard-codes `CFBundleVersion` `1` (not `$(CURRENT_PROJECT_VERSION)`), so an iOS build number comes from `ios.buildNumber` in the app config at prebuild time, or a plist edit afterwards. An `xcodebuild CURRENT_PROJECT_VERSION=` override does nothing. | `plutil -p apps/member/ios/Comandes/Info.plist` |

## What EAS holds today

| Item | Copy outside EAS? | Needed by |
|---|---|---|
| Android **upload keystores**, one per package (`org.barrakudesbegur.comandes`, `.preview`, `.dev`), generated by EAS | **No.** The private key exists only on EAS | Every Play upload. Losing one means Play's upload-key reset (about 48 h, community reports) |
| iOS **Apple Distribution certificate** (serial `7FBB50C9…`, expires 30 Nov 2027), generated by EAS | **No** (private key on EAS only) | Signing App Store/TestFlight and ad hoc builds |
| App Store profiles `5942LR6RUV` (preview), `S3P739FCNW` (personal); ad hoc profile (adhoc.mjs) | Re-downloadable from Apple any time | Signing |
| APNs key `VDYG8U4D2F` | Yes, `.secrets/apns-AuthKey_VDYG8U4D2F.p8` | **Expo Push** (stays on EAS while Expo Push is used) |
| FCM v1 key | Yes, `.secrets/fcm-service-account.json` | **Expo Push** (same) |
| App Store Connect API key `3JV8WF5B4S` (Admin) | Yes, `~/.appstoreconnect/private_keys/` | EAS Submit only |
| Play service account key | Yes, `.secrets/play-service-account.json` | EAS Submit only |
| Env: `EXPO_PUBLIC_API_ORIGIN` (preview, production), `GOOGLE_SERVICES_JSON` file, **secret** visibility (preview, production) | Yes (`.secrets/google-services.json`) | Builds; updates |
| Remote build numbers per bundle id/package | No (read them with `eas build:version:get`) | `autoIncrement` |
| Registered iPhones (ad hoc), build history and artifacts, update branches and channels | — | Ad hoc installs, `get-build`, updates |

---

## Q1. Building without EAS Build

### Options

1. **Keep EAS cloud builds.** Free plan: 10 iOS and 12 Android builds left in December, low priority, 1 iOS build at a time, 45-minute timeout. Starter is $19/month plus usage, with $45 of build credit (an iOS medium build is $2, Android $1), high priority and a 2 h timeout (expo.dev/pricing).
2. **`eas build --local`** (hybrid). It runs Expo's own build-tools on our Mac or a GitHub runner, with the same steps as the cloud: prebuild, channel, fingerprint, signing through fastlane.
   - It still needs `eas login` or `EXPO_TOKEN`. It talks to Expo only to check the project exists and to fetch remote credentials (Expo docs). With `appVersionSource: remote` it also bumps the build number on EAS.
   - Expo's billing FAQ suggests «build locally» once the quota is used up, which implies it doesn't count, but no Expo page says so outright. Community actions say it doesn't count.
   - Limitations (docs, updated 2 Nov 2026): one platform per command; eas.json's `node`, `yarn`, `fastlane`, `cocoapods`, `ndk` and `image` are ignored; no caching; macOS or Linux only.
   - **No «secret» EAS variables.** Our `GOOGLE_SERVICES_JSON` is secret, so a local build has no FCM unless we set `GOOGLE_SERVICES_JSON=…/.secrets/google-services.json` ourselves.
   - Needs fastlane and CocoaPods installed. The GitHub images have fastlane 2.242.0 and CocoaPods 1.17.0; the Mac has CocoaPods but no fastlane.
3. **Plain `expo prebuild` plus Apple's and Google's tools** (leave). This is Expo's own documented path (docs.expo.dev/guides/local-app-production, 2 Nov 2026), done the way EAS does it:
   - `npx expo prebuild -p <ios|android> --clean`, with the variant's env;
   - write the channel into `Expo.plist` and `AndroidManifest.xml`, as EAS does;
   - optionally `EXPO_UPDATES_FINGERPRINT_OVERRIDE` set to the precomputed hash, as EAS does;
   - iOS: `xcodebuild archive`, then `xcodebuild -exportArchive`;
   - Android: `./gradlew :app:bundleRelease` with `-Pandroid.injected.signing.*`.
   - The iOS half has already been done on this Mac: the 1 Dec Tap to Pay dev build used `prebuild`, then `xcodebuild` with automatic signing through the API key, in about 4 minutes after the first build (mobile.md › 5d).
4. **fastlane** (gym, match, pilot, supply). Mature and active (2.242.0, 16 Nov 2026), and preinstalled on the runners. It adds Ruby and a Gemfile, and pilot rides on altool, which has had Xcode 26 problems (Q3). For a TypeScript repo that wants Apple's and Google's own tools, it's an extra layer rather than a need.
5. **Community tools** (checked, not recommended here): `launch-store`, `leas`, `ym-actions/expo-local-build` (eas build --local in Actions), and the projectops issue #1240 template (prebuild, Gradle, supply). All are young. The recipe in option 3 is short enough to own.

### CNG: commit `ios/` and `android/`, or regenerate?

**Keep CNG and regenerate on each build** (`prebuild --clean`). Three reasons:
- The variant system (bundle id, name, icon, Tap to Pay entitlements per `APP_VARIANT` and `APPLE_ACCOUNT`) is applied by prebuild. A committed native project would need one project per variant, or schemes.
- Committing them flips expo-updates to the «generic» workflow: it starts hashing the native dirs, and today's fingerprints change.
- Expo's CNG guide (2 Nov 2026) recommends gitignoring them and using `--clean`.

### Recommendation

- **December:** if a native build is needed, use EAS cloud builds from the CLI (quota is left, and it's the same pipeline that made the live builds). Upload with altool or the Play API if `eas submit` queues.
- **Meanwhile:** rehearse option 3 on **prova** from the laptop, so a tested non-EAS path exists before 22 Dec.
- **January:** make option 3 the default, on the laptop and in GitHub Actions. Keep `eas build --local` in mind as the low-effort middle ground if option 3 hits a snag. It's the same build as the cloud's.

### Laptop recipe (option 3)

```sh
# apps/member. Variant env from a committed file (Q7); secrets from .secrets/.
set -a; . ./variants/production-personal.env; set +a        # APP_VARIANT, APPLE_ACCOUNT, EXPO_PUBLIC_API_ORIGIN, TAP_TO_PAY_*
export GOOGLE_SERVICES_JSON="$PWD/../../.secrets/google-services.json"
export BUILD_NUMBER=$(( ($(date -u +%s) - 1767225600) / 60 ))   # Q5; app.config.ts sets ios.buildNumber/android.versionCode from it
export EXPO_UPDATES_FINGERPRINT_OVERRIDE=$(npx expo-updates fingerprint:generate --platform ios | jq -r .hash)
EXPO_NO_TELEMETRY=1 npx expo prebuild -p ios --clean
plutil -replace EXUpdatesRequestHeaders -json '{"expo-channel-name":"production"}' ios/Comandes/Supporting/Expo.plist

cd ios
xcodebuild -workspace Comandes.xcworkspace -scheme Comandes -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Comandes.xcarchive \
  -allowProvisioningUpdates -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8 \
  -authenticationKeyID 3JV8WF5B4S -authenticationKeyIssuerID "$(cat ../../../.secrets/asc-issuer-id)" \
  DEVELOPMENT_TEAM=QWUV9H4A3G CODE_SIGN_STYLE=Automatic archive
# ExportOptions.plist: method=app-store-connect, teamID=QWUV9H4A3G, signingStyle=automatic,
#   destination=upload (or export, then altool), manageAppVersionAndBuildNumber=false
xcodebuild -exportArchive -archivePath build/Comandes.xcarchive -exportOptionsPlist ../ExportOptions.plist \
  -exportPath build/export -allowProvisioningUpdates -authenticationKeyPath … -authenticationKeyID … -authenticationKeyIssuerID …
```

- Export with automatic signing uses a local Apple Distribution identity when one is in the keychain (import EAS's `.p12` once). Otherwise it uses a **cloud-managed** distribution certificate, which needs an **Admin** API key, and ours is Admin (Apple's cloud-managed certificates help; WWDC21 10204).
- Android:

  ```sh
  npx expo prebuild -p android --clean
  # write the channel meta-data (small TS helper using @expo/config-plugins' AndroidConfig.Manifest)
  JAVA_HOME=/opt/homebrew/opt/openjdk@17 ./android/gradlew -p android :app:bundleRelease \
    -Pandroid.injected.signing.store.file="$PWD/../../.secrets/upload-production.jks" \
    -Pandroid.injected.signing.store.password=… -Pandroid.injected.signing.key.alias=… -Pandroid.injected.signing.key.password=…
  ```

  - `java` isn't on PATH on the Mac (the Homebrew openjdk@17 is keg-only), so set `JAVA_HOME`.
  - Use absolute keystore paths: relative ones resolve against the module.
  - No Kotlin or Java code is needed. If a Gradle snippet is ever needed, it goes in through a TypeScript config plugin into SDK 58's Groovy `build.gradle`.
- **Check every first build:**
  - the embedded runtime (`EXUpdates.bundle/fingerprint` in the `.app`; `assets/app.manifest` or `fingerprint` in the AAB) equals `fingerprint:generate`;
  - `codesign -d --entitlements :- Comandes.app` shows `aps-environment = production`;
  - `processReleaseGoogleServices` ran.

## Q2. GitHub Actions for this public repo

- **Free:** «Use of the standard GitHub-hosted runners is free and unlimited on public repositories» (GitHub docs). The standard macOS labels are `macos-latest`, `macos-15`, `macos-26` and **`xcode-27`**: arm64 M1, 3 cores, 7 GB RAM, 14 GB SSD. The `-xlarge` labels are paid larger runners.
- **Xcode 27:** `xcode-27` has been GA since 15 Oct 2026 (GitHub changelog). Labels now follow the Xcode major version. It runs macOS 27.0.1 and holds Xcode **27.2 (27B52, the same build as the Mac)**, 27.1 (default) and 27.0; image 20261123. It also has CocoaPods 1.17.0, fastlane 2.242.0, JDK 11/17/21/25 (`JAVA_HOME_17_arm64`), the Android SDK and NDK, and Node 24 (use `setup-node` with `.nvmrc` for 26). `macos-latest` is macOS 26 with Xcode 26.x, so use `xcode-27`.
- **Limits** (Free plan): 6 h per job, 20 concurrent jobs of which 5 macOS, 10 GB cache per repo. Artifact storage on public repos wasn't confirmed; keep `retention-days` short.
- **Android** builds fine on `ubuntu-24.04` (4 vCPU, 16 GB, also free), which is roomier than the 3-core macOS runner.

### Signing iOS in CI

- **Don't use automatic signing with the API key on a throwaway runner.** `xcodebuild archive -allowProvisioningUpdates` makes a **new Apple Development certificate on every run** (the runner's keychain is new each time), until the team hits its limit after about 10–12 runs. This is reported across many 2026 repos (willchan/tools#88, deechauhan/artifacts#325, spencerc99/playhtml#635, DEV «Cloud iOS signing: a new certificate on every build»). It's fine on the laptop, whose keychain keeps one.
- **Recommended for CI:** manual signing with EAS's distribution `.p12` and the App Store profile as secrets.
  - Install them as in GitHub's guide, but put the profile in **`~/Library/Developer/Xcode/UserData/Provisioning Profiles`** (Xcode 16+'s folder, confirmed by Apple DTS on the forums; GitHub's page still shows the old path).
  - After prebuild, set manual signing on the app target only with `IOSConfig.ProvisioningProfile.setProvisioningProfileForPbxproj` (`targetName: 'Comandes'`, `profileName`, `appleTeamId: 'QWUV9H4A3G'`, `codeSignIdentity: 'Apple Distribution'`), as EAS does.
  - Global `PROVISIONING_PROFILE_SPECIFIER=` on the command line would also hit the Pods targets.
  - Export with `signingStyle=manual` and `provisioningProfiles = { bundleId: profileName }`.
  - The upload then needs only an **App Manager** API key, not the Admin one.
- **fastlane match:** works, with a private git repo, GCS or S3, but is more than three secrets need.
- **Public repo hygiene:**
  - secrets go in GitHub **Environments** (`release-ios`, `release-android`) with a required reviewer and deployment branches `main` plus tags `v*`;
  - fork pull requests get no secrets, and there's never a `pull_request_target` checkout of pull-request code.

### Other secrets

- **Android keystore:** base64 of the `.jks` as a secret, decoded to `$RUNNER_TEMP/upload.jks`, passed with the four `-Pandroid.injected.signing.*` flags. Or append them to the runner's `~/.gradle/gradle.properties` to keep them out of argv. `ORG_GRADLE_PROJECT_android.injected…` env vars don't work, because the dotted names get dropped by `/bin/sh`.
- **Play:**
  - Upload with the service account JSON as a secret;
  - or keyless: **Workload Identity Federation** (`google-github-actions/auth` with `id-token: write`, impersonating `comandes-play@…`, scope `androidpublisher`). fastlane's docs and several 2026 repos do this.

### Caching

- **Gradle:** `gradle/actions/setup-gradle@v6` (v6.4.1). Its default «enhanced» provider is proprietary but free for public repos; `cache-provider: basic` is MIT. It writes only from the default branch.
- **CocoaPods:** cache `~/Library/Caches/CocoaPods`, keyed on `Podfile.lock`. It saves about 1–1.5 min. Caching `ios/Pods` is useless with `--clean`.
- **ccache:** `USE_CCACHE=1` plus `hendrikmuhs/ccache-action` (v1.2.27). Give iOS and Android separate keys: Expo's own CI went from 36–48 min to about 20 min when keys stopped colliding (expo/expo#50347).
- **npm:** `setup-node` with `cache: npm`, as CI does today.

### Build times (estimates, not measured here)

- iOS on `xcode-27`, cold: about 15–25 min. SDK 58's prebuilt RN core and precompiled Expo modules cut native compile a lot. A 2026 Expo app without them took about 39 min cold on macos-26.
- Android on `ubuntu-24.04`, cold: about 10–20 min; with the Gradle cache, about 6–10.
- On the laptop, iOS took about 4 min warm (mobile.md).

### Recommendation

Use GitHub Actions for both stores in January. The skeleton is in § Workflow sketch.

## Q3. Submitting without EAS Submit

### iOS

- **`xcrun altool --upload-package`** with the API key is still supported: Apple's «Upload builds» page lists altool, Transporter, Xcode, Xcode Cloud and the API. Only notarization moved to `notarytool`.
  - **Caveat:** since Xcode 26, altool can **exit 0 on a failed upload** (fastlane #29739 and #29743, Bitrise's step v2.0.0). Parse `--output-format json` for errors, use `--wait`, or check `--build-status --delivery-id …`.
  - The team already used it on 2 Dec (mobile.md › 5b).
  - Command: `xcrun altool --upload-package Comandes.ipa --api-key 3JV8WF5B4S --api-issuer "$ISSUER" --p8-file-path "$P8" --wait --output-format json`.
- **`xcodebuild -exportArchive` with `destination=upload`:** Apple's own tool uploads during export with the same API-key flags. One command less.
- **The App Store Connect API Build Uploads resource** (`POST /v1/buildUploads`, `POST /v1/buildUploadFiles`, PUT the parts, `PATCH …{uploaded:true}`): documented by Apple, no Mac needed. `Apple-Actions/upload-testflight-build` v5.9.0 uses it by default. Only an Apple ID with an app-specific password broke in late Oct 2026 (error -22938, one DEV post); API keys are unaffected.
- **fastlane pilot:** fine, but it sits on the same altool.
- **After the upload, for the external TestFlight link:** add the build to «Membres Barrakudes» (`POST /v1/betaGroups/{id}/relationships/builds`) and submit it for beta review if Apple asks. EAS Submit never did this either.
- **Recommendation:** altool (`--upload-package`, JSON output checked), or `destination=upload`.

### Android

- **The Play Developer API, directly:** `edits.insert`, then `edits.bundles.upload` (`POST https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/{pkg}/edits/{editId}/bundles`, 2 min timeout), then `edits.tracks.update` (`internal` or `production`, `status: completed`), then `edits.commit`. We already do edits through this API for the listings.
- **`r0adkll/upload-google-play`** v1.1.5 (21 Apr 2026): `serviceAccountJsonPlainText`, `packageName`, `releaseFiles`, `tracks`, `status`, `mappingFile`. Its `track` input is deprecated.
- **fastlane supply** 2.242.0 (adds forced track promotion); **Gradle Play Publisher** 4.1.2, a Kotlin Gradle plugin, but it needs Gradle wiring through a config plugin.
- **Recommendation:** a small TypeScript script in the repo (`googleapis` or plain fetch with the service account or WIF token), so the laptop and CI share it. `r0adkll` is fine in CI if we'd rather not own the script. Keep the R8 `mapping.txt` upload.

## Q4. Credentials out of EAS

- **Download now, whatever is decided.** It's a backup; nothing changes on EAS. `npm run eas -- credentials` is interactive and needs a real terminal (it hung under the agent on 30 Nov), so this is for the user.
  - **Android, per profile** (`production`, `preview-play`, `development`): Keystore › **Download existing keystore**. It prints the alias and passwords. Or «credentials.json › Download credentials from EAS to credentials.json», which writes `credentials/android/keystore.jks` plus `credentials.json`.
  - **iOS, per profile** (`preview`, `production-personal`): «credentials.json › Download…» writes `credentials/ios/<target>-dist-cert.p12` and `…-profile.mobileprovision`, plus `credentials.json` with the p12 password.
  - Move the files into `.secrets/` (`*.jks`, `*.p12` and `*.mobileprovision` are already gitignored) and into the password manager.
  - Check each keystore against Play: `keytool -list -v -keystore x.jks`, and compare the SHA-1 with Play Console › App integrity › Upload key certificate.
- **Not downloadable from EAS:** push keys and the App Store Connect key, but we hold every one (table above).
- **Play App Signing:** Google holds the **app signing key**; we hold the **upload key**. Google can reset a lost or compromised upload key (Play help 9842756; community reports about 48 h before the new key is valid). Keep using EAS's upload keys: no reset, no gap.
- **Apple:**
  - The distribution certificate's private key is only on EAS, so download the `.p12`. Creating a second Apple Distribution certificate is also allowed.
  - **Don't revoke EAS's certificate before the event.** Revoking leaves App Store and TestFlight builds alone (Apple re-signs them), but it kills **ad hoc** installs. The ad hoc `0.1.0 (4)` on the organizer's iPhone is one (Apple's deployment guide; forum answers by Apple engineers).
- **What stays on EAS while we keep Expo Push:** the APNs key and the FCM v1 key (Expo's servers send with them). The ASC key and Play key on EAS can be removed once EAS Submit is unused.

## Q5. Build numbers without `appVersionSource: remote`

Before leaving, record EAS's counters: `npm run eas -- build:version:get --platform all --profile <production|preview|preview-play|production-personal>`. `build:version:sync` writes them into a native project; for CNG we set them in the app config instead.

### Options

1. **Committed numbers bumped by hand.** Collides as soon as both the laptop and CI build.
2. **`github.run_number`.** Laptop builds break it.
3. **The latest from the stores plus 1.**
   - iOS: ASC `GET /v1/apps/{id}/buildUploads`, which sees a just-uploaded build before processing; `/v1/builds` doesn't, so it races. fastlane has `latest_testflight_build_number`.
   - Android: `edits.bundles.list` (fastlane `google_play_track_version_codes`).
   - It's correct across machines, but each build needs an API call and a lock.
4. **A timestamp: minutes since 2026-01-01 UTC**, `BUILD_NUMBER=$(( ($(date -u +%s) - 1767225600) / 60 ))`, about 486,700 today. It's stateless, rises on every machine, and stays far under Play's maximum `versionCode` of 2,100,000,000 (Android docs). It's above every EAS number (≤ 6). Two builds of one app in the same minute: the store rejects the second, harmlessly. It's ugly («0.1.0 (486720)») and one-way: a later EAS fallback build needs `eas build:version:set`.
5. **iOS only:** `manageAppVersionAndBuildNumber=YES` (Xcode's default) lets App Store Connect bump a used number at upload. The binary's number then differs from the config, so turn it off if we choose 4.

### Recommendation

Option 4 for both stores:
- `app.config.ts` reads `BUILD_NUMBER` (zod: positive int) into `ios.buildNumber` and `android.versionCode`. The fingerprint ignores both (verified).
- Set `cli.appVersionSource: "local"` and drop `autoIncrement` in `eas.json` if EAS builds stay as a fallback.
- Expo's app-versions page has no migration guide beyond `build:version:sync`, `get` and `set`.

## Q6. The fingerprint without EAS

- **It's fully local.** `@expo/fingerprint` hashes files, the evaluated app config and the autolinking config, using git only to see what's ignored. Today's run matched the live builds with no Expo involved.
- **The one rule stays:** every variable `app.config.ts` reads must be equal for the build and the update. EAS environments were just the place that kept them equal.

### What replaces them

- **Committed variant env files** read by both the build scripts and the update command: `apps/member/variants/<preview|production|production-personal>.env`. Avoid `.env.*` names: the root `.gitignore` ignores them, and Expo CLI auto-loads them.
- `eas update` gets them from the shell. Verified: `{...process.env, ...serverEnv}`. It still needs `--environment`, so either empty the native-affecting variables out of the EAS environments or keep them identical: **the server wins a conflict**.
- In CI, the fingerprint job sources the same file.
- **Make builds carry exactly the hash we check against.** Compute it once (`npx expo-updates fingerprint:generate --platform <p>`), pass it as `EXPO_UPDATES_FINGERPRINT_OVERRIDE` to the native build (EAS does the same), and assert the built app's `fingerprint` file equals it.
- Build with `prebuild --clean` and a fresh `android/app/build`, so a Gradle up-to-date check can't reuse another variant's resources. Use `--no-daemon` in CI.
- **Replacing `get-build`** («is there a build with this fingerprint?»): after a successful store upload, push a tag `native/<channel>/<platform>/<hash>`. The workflow checks `git ls-remote --tags origin "refs/tags/native/…"`. It's durable and free, and it shows what's out.
  - Actions cache isn't durable (eviction).
  - `expo/expo-github-action/fingerprint` only diffs a pull request against its base.
  - `eas upload --fingerprint` exists in eas-cli 27.11 if we wanted EAS's dashboard to list local builds; not needed.
- **The channel:** set it natively after prebuild, as EAS does (`plutil -replace EXUpdatesRequestHeaders …`, plus the Android meta-data). That keeps today's fingerprints, so locally built and EAS-built phones on the same channel share updates.
  - The documented alternative, `updates.requestHeaders` in the app config (Expo's «EAS Update without EAS Build» page, 4 Dec 2026), **changes the fingerprint**. Every phone would need a new build, and the update command would have to set `APP_VARIANT` too.
  - Do it that way, if at all, only after 27 Dec.

## Q7. Environment variables, file variables and `EXPO_PUBLIC_*`

- **Non-secret, per variant** (`APP_VARIANT`, `APPLE_ACCOUNT`, `EXPO_PUBLIC_API_ORIGIN`, `TAP_TO_PAY_*`): the committed env files above. Load them with `set -a; . file; set +a` or `node --env-file`.
- **`EXPO_PUBLIC_*` is inlined by Metro when the native build bundles.** That's Xcode's «Bundle React Native code» phase and Gradle's `createBundleReleaseJsAndAssets`. So the variables must be in the env of `xcodebuild` and `gradlew`, not only of prebuild (the 1 Dec lesson in mobile.md). For updates, the same file feeds `eas update`.
- **Secrets as files** (`GOOGLE_SERVICES_JSON`):
  - laptop: `export GOOGLE_SERVICES_JSON=$REPO/.secrets/google-services.json`;
  - CI: a base64 secret decoded to `$RUNNER_TEMP/google-services.json`, its path exported.
  - The fingerprint already ignores the file and the config key.
  - It's needed for `preview` and `production` Android builds. Without it there's no FCM, and nothing fails visibly.
- **Signing secrets:** `.secrets/` on the laptop, GitHub Environment secrets in CI.
- **Remove** `EXPO_PUBLIC_API_ORIGIN` and `GOOGLE_SERVICES_JSON` from the EAS environments once nothing reads them there. Leave the environments empty but present while `eas update` needs `--environment`.

## Q8. What else ties us to Expo's servers once builds and submissions are ours

| Tie | Where | Notes |
|---|---|---|
| **EAS Update** (`updates.url = https://u.expo.dev/<projectId>`) | Phones check it at launch; we publish with `eas update` (Expo login or `EXPO_TOKEN`) | Free: 1,000 MAU, 3 used. Leaving means a self-hosted server and a new build for every phone: a separate decision |
| **Expo Push** (`getExpoPushTokenAsync({ projectId })` in `src/platform/push.ts`; `exp.host/--/api/v2/push/send` in `apps/api/src/integrations/push/expo.ts`) | App and API | Needs `extra.eas.projectId`, and the APNs and FCM keys on EAS. Leaving means `getDevicePushTokenAsync` plus FCM v1 and APNs from the Worker, plus new builds |
| `owner`, `extra.eas.projectId` in `app.config.ts` | Config | Harmless; needed while either of the above stays |
| `expo-dev-client` | Dev builds | Build with `npx expo run:ios --device` or `run:android`. The launcher's EAS Update list needs a login (optional). EAS's ad hoc device-registration page goes; `xcodebuild -allowProvisioningUpdates` registers a cabled iPhone (done 1 Dec) |
| Expo Go | — | Not usable for this app anyway (custom native code); not a tie |
| Insights | — | `expo-insights` isn't installed; EAS Update's own charts only |
| EAS internal distribution (APK link, ad hoc iPhone links) | `preview` APK profile, `production-personal-adhoc` | Play internal testing and the TestFlight public link replace them (both work) |
| `npx expo install --check`, expo-doctor | Dev tooling | Call Expo's API; not part of a build. `EXPO_OFFLINE=1` and `EXPO_NO_TELEMETRY=1` for prebuild and CI |
| EAS project ↔ GitHub link | expo.dev | Unlink once `.eas/workflows` is gone |

---

## Keep, hybrid or leave: per area

| Area | Keep EAS | Hybrid | Leave | Effort to leave | Lock-in if we stay | Before 22/27 Dec | Recommendation |
|---|---|---|---|---|---|---|---|
| **Builds** | Free: 10 iOS and 12 Android left in Dec, low priority, 1 iOS at a time. Starter $19/mo with $45 credit | `eas build --local` on the Mac or GHA (EXPO_TOKEN, EAS creds and numbers; set `GOOGLE_SERVICES_JSON` locally) | prebuild + xcodebuild/Gradle, ours | About 1 day for laptop scripts tested on prova | Low: standard CNG project, nothing proprietary in the output | Keep. Cloud builds from the CLI if a native change is needed; the laptop path as a rehearsed fallback | **Leave in Jan; hybrid as fallback** |
| **Submissions** | `eas submit` (queued 40 min on Free, 2 Dec) | — | altool or `destination=upload`; Play API script or r0adkll | Hours | None | Leave now: altool already proven, and the Play script is small | **Leave now** |
| **Workflows** | Blocked until 1 Jan; 60 min/month won't last with prova on every push. Starter makes them usage-billed (Linux $0.018/min, so cents a run) | GHA orchestrates and calls `eas update` with a robot token | GHA end to end | 1–2 days | Medium (EAS YAML, `get-build`), but two small files | Not before the event; publish updates from the laptop as now | **Leave in Jan (GHA)** |
| **Env vars** | EAS environments | Committed variant files; EAS envs emptied | Same plus GH secrets | Half a day | Low | Not before the event | **Leave in Jan** |
| **Credentials** | On EAS only | Backed up by us, still used by EAS | Ours only | 30 min (user, interactive) | **High until downloaded** (keystores, dist cert private key) | **Back up now** (no risk) | **Back up now** |
| **Build numbers** | Remote, `autoIncrement` | — | Timestamp | 1 h | Low (`build:version:get`) | Switch with the first non-EAS build | With the first own build |
| **Updates** | EAS Update, free (1,000 MAU) | — | Self-host (separate research) | Days, plus every phone reinstalls | Medium: the protocol is open, but the URL is baked into builds | Keep | **Keep for now** |
| **Push** | Expo Push, free | — | FCM v1 and APNs from the Worker | Days, plus new builds | Medium | Keep | **Keep for now** |

**Overall:**
- Keep EAS Update and Expo Push (free, working, and leaving needs new native builds on every phone).
- Leave EAS Submit now.
- Leave EAS Build, Workflows, environments and remote numbers in January, with `eas build --local` or cloud builds as the fallback.
- Paying Starter ($19) is not needed for December: builds are left on Free, and updates use no CI minutes. It's still the cheapest insurance if the iOS queue (1 at a time, low priority) becomes the bottleneck the week of the event.

## Workflow sketch (January)

```yaml
# .github/workflows/member-release.yml (sketch)
on:
  push: { branches: [main], paths: ['apps/member/**', 'packages/**'] }   # prova
  workflow_dispatch: { inputs: { force_build: { type: boolean, default: false } } }
permissions: { contents: write }   # to push native/* tags
concurrency: { group: member-prova, cancel-in-progress: false }
jobs:
  fingerprint:
    runs-on: ubuntu-24.04
    outputs: { android: ${{ steps.fp.outputs.android }}, ios: ${{ steps.fp.outputs.ios }}, android_built: …, ios_built: … }
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7 { with: { node-version-file: .nvmrc, cache: npm } }
      - run: npm ci --no-audit --no-fund
      - id: fp
        working-directory: apps/member
        run: |
          set -a; . ./variants/preview.env; set +a
          for p in android ios; do
            h=$(npx expo-updates fingerprint:generate --platform $p | jq -r .hash); echo "$p=$h" >> "$GITHUB_OUTPUT"
            git ls-remote --exit-code --tags origin "refs/tags/native/preview/$p/$h" >/dev/null && echo "${p}_built=1" >> "$GITHUB_OUTPUT" || true
          done
  update:            # JS only: one eas update per platform whose build exists
    needs: fingerprint
    environment: expo-update          # holds EXPO_TOKEN (robot)
    runs-on: ubuntu-24.04
    steps: [ …checkout, node, npm ci…, 'set -a; . apps/member/variants/preview.env; set +a; npx --yes eas-cli@<pin> update --channel preview --environment preview --platform android --non-interactive --message "$MSG"' ]
  android:           # native change
    needs: fingerprint
    if: ${{ inputs.force_build || !needs.fingerprint.outputs.android_built }}
    environment: release-android
    runs-on: ubuntu-24.04
    steps:
      - checkout, setup-node, actions/setup-java@v5 (temurin 17), gradle/actions/setup-gradle@v6, npm ci
      - name: Build and upload
        working-directory: apps/member
        env: { KEYSTORE_B64: ${{ secrets.PREVIEW_UPLOAD_KEYSTORE_B64 }}, … }
        run: |
          set -a; . ./variants/preview.env; set +a
          echo "$KEYSTORE_B64" | base64 -d > "$RUNNER_TEMP/upload.jks"; echo "$GSJ_B64" | base64 -d > "$RUNNER_TEMP/gs.json"
          export GOOGLE_SERVICES_JSON="$RUNNER_TEMP/gs.json" BUILD_NUMBER=$(( ($(date -u +%s) - 1767225600) / 60 ))
          export EXPO_UPDATES_FINGERPRINT_OVERRIDE='${{ needs.fingerprint.outputs.android }}'
          npx expo prebuild -p android --clean --no-install && node scripts/set-channel.ts android preview
          ./android/gradlew -p android --no-daemon :app:bundleRelease -Pandroid.injected.signing.store.file="$RUNNER_TEMP/upload.jks" …
          node scripts/play-upload.ts --package org.barrakudesbegur.comandes.preview --track internal --aab android/app/build/outputs/bundle/release/app-release.aab --mapping …
          git tag "native/preview/android/$EXPO_UPDATES_FINGERPRINT_OVERRIDE" && git push origin --tags
  ios:
    needs: fingerprint
    if: ${{ inputs.force_build || !needs.fingerprint.outputs.ios_built }}
    environment: release-ios
    runs-on: xcode-27
    steps:
      - run: sudo xcode-select -s /Applications/Xcode_27.2.app
      - checkout, setup-node, npm ci, cache ~/Library/Caches/CocoaPods, hendrikmuhs/ccache-action (key ios-…)
      - install dist .p12 into a temp keychain; profile into "~/Library/Developer/Xcode/UserData/Provisioning Profiles"
      - prebuild -p ios --clean; plutil channel; node scripts/ios-manual-signing.ts (setProvisioningProfileForPbxproj)
      - xcodebuild archive (USE_CCACHE=1) ; xcodebuild -exportArchive (manual, provisioningProfiles map)
      - xcrun altool --upload-package … --api-key … --api-issuer … --p8-file-path "$RUNNER_TEMP/AuthKey.p8" --wait --output-format json  (fail on any error in the JSON)
      - add the build to the TestFlight group via the ASC API; push the native/* tag
```

Production gets the same file shape on a `v*` tag, with the existing guard step (`GET /v1/health › openEvents`) first and `concurrency: production-release`.

## Migration order (releasable at every step)

1. **Now, no app change, zero risk:**
   - The user downloads every credential from EAS (Q4) into `.secrets/` and the password manager.
   - Record the remote build numbers (`build:version:get`).
   - Correct mobile.md's «needs a paid plan» line: December builds are left. That's the lead's call.
2. **This week, prova only, from the laptop:**
   - Scripts for iOS and Android: prebuild, native channel, fingerprint override, build, upload (altool / Play script), timestamp build number.
   - Ship one prova build per platform.
   - Check: runtime equals `fingerprint:generate`; an `update:preview` reaches it; push arrives (aps-environment production, FCM); the TestFlight and Play internal installs work.
   - Nothing about production changes.
3. **To 22 Dec: freeze.**
   - JavaScript fixes go out as updates from the laptop, as now.
   - A native production change, if one is unavoidable, is built the proven way: EAS cloud from the CLI. Or the laptop path, if step 2 went cleanly.
   - Either way it's uploaded with altool / the Play script, and keeps today's fingerprint inputs.
   - No Play production release in the days before an event (Play auto-updates phones; Google reviews and is slower over the holidays; Apple warned 18–25 Dec is slow for TestFlight review).
4. **After 27 Dec (January):**
   - Committed variant env files.
   - GitHub Actions `member-release.yml` replaces `prova.yml` and `production.yml`. Delete `.eas/workflows/` before 1 Jan resets the minutes, or prova eats them again.
   - Signing secrets into GitHub Environments.
   - `appVersionSource: local`.
   - Empty the EAS environments; unlink GitHub from the EAS project; remove the ASC and Play keys from EAS.
5. **Later, separately:** whether to self-host updates and send push without Expo. Each needs a new build on every phone, so do it well before the next event.

## What needs the user

- **Expo:**
  - run the interactive `npm run eas -- credentials` downloads (Q4), in their own terminal;
  - create a robot access token for GitHub Actions' `eas update` (expo.dev › barrakudesbegur › Settings › Access tokens / robot users);
  - optional: the Starter plan (billing).
- **GitHub:**
  - create Environments `release-ios`, `release-android` and `expo-update`, with a required reviewer and branch/tag rules;
  - add the secrets: dist `.p12` (base64) and password, App Store profile(s) (base64), ASC key `.p8`, key id and issuer id, the keystore per package (base64), its alias and passwords, `google-services.json` (base64), the Play SA JSON (or WIF variables), `EXPO_TOKEN`.
- **Apple (App Store Connect):**
  - optional: a separate CI key with role **App Manager** (Users and Access › Integrations), so the Admin key never sits in GitHub;
  - nothing else: same team, same certificate and profiles; no new capability.
- **Google:**
  - nothing in Play Console (the service account's rights are already set);
  - for keyless CI, a Workload Identity pool and provider in `comandes-play`, bound to `barrakudesbegur/comandes` (gcloud with the user's login).
- **Decisions:** the build-number scheme (timestamp recommended), and whether to keep `eas build --local` as the fallback (needs `EXPO_TOKEN`).

## Not verified, or only from secondary sources

- That `eas build --local` doesn't count against the build quota. Expo's FAQ implies it; community actions say so; no Expo page states it.
- Xcode **27**'s altool exit codes. The reports are for Xcode 26; assume the same and check the output.
- `xcodebuild -exportArchive` with `destination=upload`: its exit status on a rejected upload.
- That cloud-managed distribution signing works with our **individual** team's Admin key. Likely (development signing through the same key worked on 1 Dec), but untested for distribution.
- Play's upload-key reset taking about 48 h (community, no Google figure).
- CI build times (community numbers and estimates).
- Gradle passing the client's env to a reused daemon: use `--no-daemon` in CI and a clean build.
- Artifact storage limits for public repos.
- Whether EAS Submit on Free is limited by the spent CI/CD minutes (unknown; avoided by uploading ourselves).

## Sources

- Expo:
  - Local builds: https://docs.expo.dev/build-reference/local-builds/ (2 Nov 2026)
  - Local production build: https://docs.expo.dev/guides/local-app-production/ (2 Nov 2026)
  - App versions: https://docs.expo.dev/build-reference/app-versions/
  - EAS Update without EAS Build: https://docs.expo.dev/eas-update/standalone-service/ (4 Dec 2026)
  - Environment variables: https://docs.expo.dev/eas/environment-variables/ ; SDK 55 changelog («eas update now requires the --environment flag»): https://expo.dev/changelog/sdk-55
  - CNG: https://docs.expo.dev/workflow/continuous-native-generation/ (2 Nov 2026)
  - Credentials: https://docs.expo.dev/app-signing/syncing-credentials/ , https://docs.expo.dev/app-signing/local-credentials/
  - Fingerprint: https://docs.expo.dev/versions/latest/sdk/fingerprint/
  - Pricing: https://expo.dev/pricing ; plans: https://docs.expo.dev/billing/plans/ ; FAQ: https://docs.expo.dev/billing/faq/
- Expo code:
  - build-tools channel injection: https://github.com/expo/eas-cli/blob/main/packages/build-tools/src/ios/expoUpdates.ts and `…/android/expoUpdates.ts`; signing injection: `…/steps/utils/android/gradleConfig.ts`
  - GitHub fingerprint action: https://github.com/expo/expo-github-action (fingerprint/action.yml)
  - Local, read on this Mac: `node_modules/@expo/fingerprint` 0.22.0, `node_modules/expo-updates` 58.0.23, eas-cli 27.11.0 (npx cache), `expo/template.tgz`
- GitHub:
  - Billing: https://docs.github.com/en/billing/concepts/product-billing/github-actions
  - Hosted runners: https://docs.github.com/en/actions/reference/runners/github-hosted-runners
  - Limits: https://docs.github.com/en/actions/reference/limits
  - Images: https://github.com/actions/runner-images ; Xcode 27 readme: https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md ; GA (15 Oct 2026): https://github.blog/changelog/2026-10-15-xcode-27-runner-image-generally-available/ ; https://github.com/actions/runner-images/issues/15397
  - Signing Xcode apps: https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications
- Apple:
  - Upload builds: https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds
  - altool: https://help.apple.com/asc/appsaltool/en.lproj/static.html (and `xcrun altool --help`, Xcode 27.2)
  - Build Uploads API: https://developer.apple.com/documentation/appstoreconnectapi/build-uploads
  - Cloud-managed certificates: https://developer.apple.com/help/account/certificates/cloud-managed-certificates ; WWDC21 10204: https://developer.apple.com/videos/play/wwdc2021/10204/
  - Forums 698117 (Admin key for cloud signing): https://developer.apple.com/forums/thread/698117 ; 800474 (Xcode 16 profile path in CI): https://developer.apple.com/forums/thread/800474
  - In-house revocation: https://support.apple.com/guide/deployment/distribute-proprietary-in-house-apps-depce7cefc4d/web
- Google:
  - Play App Signing: https://support.google.com/googleplay/android-developer/answer/9842756
  - `edits.bundles.upload`: https://developers.google.com/android-publisher/api-ref/rest/v3/edits.bundles/upload
  - Versioning (max `versionCode`): https://developer.android.com/studio/publish/versioning
- Tools:
  - fastlane releases: https://github.com/fastlane/fastlane/releases ; altool issues #29739, #29743, #29698, #29820
  - Bitrise altool v2.0.0: https://discuss.bitrise.io/t/deploy-to-app-store-connect-application-loader-formerly-itunes-connect-v2-0-0/25564
  - `r0adkll/upload-google-play`: https://github.com/r0adkll/upload-google-play ; `Apple-Actions/upload-testflight-build`: https://github.com/Apple-Actions/upload-testflight-build
  - `gradle/actions`: https://github.com/gradle/actions/blob/main/docs/setup-gradle.md
  - fastlane `upload_to_play_store` (WIF): https://docs.fastlane.tools/actions/upload_to_play_store/
- Community, secondary:
  - Development certificate per CI run: https://github.com/willchan/tools/pull/88 , https://github.com/deechauhan/artifacts/issues/325 , https://dev.to/nesimrazon/cloud-ios-signing-a-new-certificate-on-every-build-and-the-fix
  - ccache in Expo CI: https://github.com/expo/expo/pull/50347 ; FFD-Connect #512
  - -22938: https://dev.to/xxhshenqi/apple-blocked-app-specific-password-uploads-error-22938-heres-how-to-upload-ipas-with-the-5fej
  - `eas build --local` in CI: https://mifi.no/docs/javascript/react-native/local-expo-build/ , https://github.com/ym-actions/expo-local-build
  - Templates: https://github.com/Cassiiopeia/projectops/issues/1240 , https://github.com/YosefHayim/launch-store
  - Xcode 16 profile path: https://github.com/dotnet/macios/issues/20771
