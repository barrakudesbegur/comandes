# Phone and tablet builds (EAS)

How the member app gets onto iPhones, Android phones and the bar tablets: EAS Build, EAS Submit (TestFlight and Play internal testing) and EAS Update (over-the-air JavaScript updates). Written by W11 on 30 Nov 2026, for Expo SDK 58 and eas-cli 27.11. The web build is in [deploy.md](deploy.md).

Run every `eas` command through the root script, which pins eas-cli and runs it in `apps/member`: `npm run eas -- <command>`. For example `npm run eas -- whoami`.

## The profiles

`apps/member/eas.json`:

| Profile | For | API | iOS | Android | Update channel |
|---|---|---|---|---|---|
| `development` | developers: a dev client that loads JavaScript from Metro | `wrangler dev` on the laptop | `org.barrakudesbegur.comandes.dev`, ad hoc on the personal Apple account | APK, `….dev` | `development` |
| `development-simulator` | the same, for the iOS Simulator | the same | Simulator build | – | `development` |
| `preview` | staging tests, 4–17 Dec | staging | `org.barrakudesbegur.comandes.preview`, the personal Apple account, **TestFlight** | APK from the EAS link, `….preview` | `preview` |
| `production` | the night, and the 22 Dec rehearsal | production | `org.barrakudesbegur.comandes`, the **organization** Apple account (once it exists), TestFlight | AAB, `org.barrakudesbegur.comandes`, **Play internal testing** | `production` |
| `production-personal` | iPhones on the night if the organization account isn't ready: production's API, name and icon in the personal account's TestFlight app (`APPLE_ACCOUNT=personal`), Tap to Pay off | production | `org.barrakudesbegur.comandes.preview`, the personal Apple account, TestFlight | (not used) | `production` |

- **The temporary iOS id** `….preview` exists because a bundle id registered on the personal account can't move to the organization account later. The real id stays free for the organization.
- **Android** has no account problem, so production uses the real package from the start, through Play: Stripe's issue #1124 makes a Play-installed build the one to test Tap to Pay with.
- **Versions:** `appVersionSource: remote`, so EAS keeps the build numbers and `autoIncrement` bumps them. The app's `version` stays in `app.config.ts`.
- **Node:** every profile builds with Node 26.13.0 (the repo's `engines` refuses older ones).
- **EAS environments:** each profile names one (`development`, `preview`, `production`). Builds and updates both read its variables, which is what keeps their fingerprints equal (below).

## Updates, channels and the fingerprint

- Each build belongs to its profile's channel. `eas update --channel <name>` sends new JavaScript to the builds on that channel.
- **Runtime version policy `fingerprint`:** an update reaches a build only if both have the same fingerprint, a hash of everything native (dependencies, config plugins, the app config). A change that needs a new build changes the fingerprint, so an incompatible update can't reach an old build. The cost: any native change needs new builds before updates reach anyone.
- **The rule that keeps fingerprints equal:** `app.config.ts` may only read variables that the build and the update both see.
  - `eas update` never reads `eas.json`'s `env`, and with SDK 55 and later it ignores local `.env` files. It reads only the EAS environment named by `--environment`.
  - So anything that changes the native config (`TAP_TO_PAY`, the project id) must be an **EAS environment variable**, set the same in the environment the build used.
  - `eas.json`'s `env` holds only what the fingerprint ignores: `APP_VARIANT` and `APPLE_ACCOUNT` (names, ids and icons, skipped by `apps/member/fingerprint.config.cjs`) and `EXPO_PUBLIC_API_ORIGIN` (JavaScript only, not in the native config).
  - `EXPO_PUBLIC_API_ORIGIN` is inlined into the JavaScript, so updates need it too: it's also set in the `preview` and `production` EAS environments (setup step 3). Keep the two copies equal.
- `production-personal` builds share production's fingerprint (the variant's ids are skipped), so production updates reach them as well.
- The fingerprint also ignores `packages/` (`@comandes/theme` is imported by `app.config.ts` for the splash colours): the colours themselves are hashed as part of the config, and a JavaScript-only theme change mustn't stop updates.
- **How a phone takes an update** (`apps/member/src/platform/updates.ts`): each cold start opens what's already installed and downloads a newer update in the background, which applies at the next cold start. Coming back to the foreground looks again (at most every 15 min). A downloaded update applies at once only on the event picker, after 8 s without a touch and with nothing left to send. It never applies mid-sale.
- **No production update while an event is open:** deploy.md › [Phone updates](deploy.md#phone-updates-never-while-an-event-is-open). `npm run update:production` enforces it.

## What `apps/member` has (30 Nov)

- **Variants** (`app.config.ts`): `APP_VARIANT` is `development`, `preview` or `production` (the default):

  | Variant | Name | iOS and Android id | Icon ground |
  |---|---|---|---|
  | `development` | comandes dev | `org.barrakudesbegur.comandes.dev` | green |
  | `preview` | comandes prova | `org.barrakudesbegur.comandes.preview` | orange |
  | `production` | comandes | `org.barrakudesbegur.comandes` | grape |

  `APPLE_ACCOUNT=personal` (the `production-personal` profile) keeps production's name and icon, but uses `….preview` on iOS. The URL scheme is `comandes` for all of them, because `comandes://auth` is the redirect registered in Access. On Android, with two variants installed, sign-in may ask which app should open the link.
- **Runtime version policy `fingerprint`**, `expo-updates` installed, and `apps/member/fingerprint.config.cjs`.
- **Icons and splash** from `design/app-icon/` (README there). The iOS icon is an Icon Composer file per variant: Xcode makes the iOS 26 Liquid Glass icon and the iOS 18 light, dark and tinted ones from it.
- **Tap to Pay switches** (W6): `TAP_TO_PAY_IOS=1`, `TAP_TO_PAY_ANDROID=1`, or `TAP_TO_PAY=1` for both. Set them in the EAS environments, never in `eas.json`.
- **Android push:** `GOOGLE_SERVICES_JSON` sets `android.googleServicesFile` (step 8).

Still open:
- **The project id and owner,** after step 2: fill in `EAS_PROJECT` at the top of `apps/member/app.config.ts` (`id` and `owner`) and commit it. Builds on EAS's servers don't see your shell, so an exported `EAS_PROJECT_ID` isn't enough for a build. Without the id, builds have no updates URL and no push.

## One-time setup (the user)

Do these in order. Nothing here goes into git: keys live in `~/.config/comandes/` (outside the repo), with `chmod 600`.

### 1. Expo
1. Create an Expo account, and an organization for Barrakudes (expo.dev › Create organization, e.g. `barrakudes`), so the project doesn't belong to one person.
2. `npm run eas -- login`, then `npm run eas -- whoami`.

### 2. The EAS project
```sh
npm run eas -- init
```
Pick the organization as the owner. Because the config is dynamic, eas prints the project id instead of writing it: put the id and the organization's slug in `EAS_PROJECT` at the top of `apps/member/app.config.ts` (or give them to the lead). `export EAS_PROJECT_ID=<id>` works for local commands meanwhile, but not for the builds themselves.

### 3. EAS environment variables
The API origin for updates (builds get it from `eas.json` as well):
```sh
npm run eas -- env:set preview --name EXPO_PUBLIC_API_ORIGIN --value https://comandes-staging.barrakudesbegur.org --visibility plaintext --non-interactive
npm run eas -- env:set production --name EXPO_PUBLIC_API_ORIGIN --value https://comandes.barrakudesbegur.org --visibility plaintext --non-interactive
npm run eas -- env:list --environment preview
npm run eas -- env:list --environment production
```
When W6 turns Tap to Pay on, its switches go here too (`env:set production --name TAP_TO_PAY_ANDROID --value 1 …`), never in `eas.json`.

### 4. The App Store Connect API key (the personal Apple account)
EAS Submit uploads to TestFlight with it, without an Apple ID password or two-factor prompts.
1. App Store Connect › Users and Access › Integrations › App Store Connect API › **Team Keys**. If it asks, press **Request Access** first (the Account Holder can).
2. **Generate API Key**: name `comandes EAS`, access **App Manager**. Generate.
3. Note the **Issuer ID** (above the table) and the key's **Key ID**. **Download** the `.p8` file: Apple lets you do it only once.
4. Move it out of Downloads:
   ```sh
   mkdir -p ~/.config/comandes && mv ~/Downloads/AuthKey_<KEY ID>.p8 ~/.config/comandes/ && chmod 600 ~/.config/comandes/AuthKey_<KEY ID>.p8
   ```
5. Put the three values in `~/.config/comandes/eas.env` (`chmod 600`), which you load before submitting:
   ```sh
   ASC_PERSONAL_API_KEY_PATH=$HOME/.config/comandes/AuthKey_<KEY ID>.p8
   ASC_PERSONAL_API_KEY_ID=<KEY ID>
   ASC_PERSONAL_API_KEY_ISSUER_ID=<ISSUER ID>
   PLAY_SERVICE_ACCOUNT_KEY_PATH=$HOME/.config/comandes/play-service-account.json
   ```
   Load it with `set -a; source ~/.config/comandes/eas.env; set +a`. `eas.json` reads these names (`$ASC_PERSONAL_API_KEY_PATH` and so on).
6. When the organization account exists, repeat 1–4 there, and add `ASC_ORG_API_KEY_PATH`, `ASC_ORG_API_KEY_ID` and `ASC_ORG_API_KEY_ISSUER_ID` (the `production` submit profile reads those).

### 5. The first iPhone build and the TestFlight app
1. `npm run eas -- build --profile preview --platform ios`. The first time, sign in with the personal Apple ID when asked. Let EAS register `org.barrakudesbegur.comandes.preview`, create the distribution certificate and the provisioning profile, and set up the push key (answer yes to push notifications).
2. App Store Connect › Apps › **+** › New App: iOS; name `comandes prova Barrakudes` (App Store names are unique, so plain "comandes" may be taken); primary language Catalan; bundle id `org.barrakudesbegur.comandes.preview`; SKU `comandes-preview`; full access.
3. `set -a; source ~/.config/comandes/eas.env; set +a; npm run eas -- submit --profile preview --platform ios --latest`. If eas asks for the app's Apple ID, it's the number on the app's App Information page; it may go into `eas.json` as `ascAppId`.
4. Testers. Either:
   - **internal testing** (no review): add each member as a user in Users and Access, then to an internal group in TestFlight. Up to 100; or
   - **an external group with a public link**: the first build of each version waits for Beta App Review, usually about a day.

   Each member installs TestFlight, then the app.
5. For `development` builds on an iPhone (ad hoc), register the phone first: `npm run eas -- device:create`, open the link on the phone, then build.

### 6. Google Play
1. The association's Play Console developer account. **Create app**: name `comandes`, default language Catalan, App, Free, accept the declarations.
2. Build the first AAB: `npm run eas -- build --profile production --platform android`. EAS creates the upload keystore (keep it in EAS; Play App Signing holds the app signing key).
3. **Upload it by hand once.** Google's API needs the app's first release made in the Console:
   1. Download the `.aab` from the build's page (the link eas prints, or expo.dev › the project › Builds).
   2. Play Console › the app › Test and release › Testing › **Internal testing** › Create new release. Accept Play App Signing if asked.
   3. Upload the `.aab`, name the release, Save, then Review release › **Start rollout to Internal testing**.
   4. If the Console blocks the rollout, finish the setup tasks it lists first (app access, ads, content rating, target audience, data safety).
4. Testers: Internal testing › Testers › create an email list with the members' Google accounts › Save. Copy the **opt-in link** and send it to them. Each opens it, accepts, then installs from Play.

### 7. The Play service account (for `eas submit`)
In the existing Google Cloud project (gcloud is logged in with its owner):
```sh
gcloud services enable androidpublisher.googleapis.com --project=comandes-reports
gcloud iam service-accounts create comandes-play --project=comandes-reports \
  --display-name="comandes Play submissions" --description="Uploads comandes builds to Play internal testing (EAS Submit)"
gcloud iam service-accounts keys create ~/.config/comandes/play-service-account.json \
  --iam-account=comandes-play@comandes-reports.iam.gserviceaccount.com --project=comandes-reports
chmod 600 ~/.config/comandes/play-service-account.json
```
Then Play Console › **Users and permissions** › Invite new users › `comandes-play@comandes-reports.iam.gserviceaccount.com` › App permissions › add `comandes` with:
- App access: View app information (read-only);
- Draft apps: Edit and delete draft apps (an app that has never been published counts as a draft);
- Releases: Release apps to testing tracks; Manage testing tracks and edit tester lists;
- nothing else (no admin, no financial data, no production releases).

Invite. A new service account can take up to a day before Play accepts it.

If `eas submit` then fails with "Only releases with status draft may be created on draft app", set `"releaseStatus": "draft"` in `eas.json` › `submit.production.android` for now, and press Start rollout in the Console after each upload.

### 8. Android push (FCM)
Expo Push reaches Android through Firebase Cloud Messaging:
1. Firebase console › Add project › use `comandes-reports` › Add app › Android, package `org.barrakudesbegur.comandes` (and again for `….preview` and `….dev` if those builds should get pushes). Download `google-services.json`. It's gitignored, so give it to EAS as a file variable, in each environment that builds Android:
   ```sh
   npm run eas -- env:set production --name GOOGLE_SERVICES_JSON --type file --value ~/Downloads/google-services.json --visibility secret --non-interactive
   ```
   `app.config.ts` passes it on as `android.googleServicesFile` when it's set.
2. The FCM V1 key: Firebase › Project settings › Service accounts › Generate new private key. Then `npm run eas -- credentials --platform android` › production › Google Service Account › **Push Notifications (FCM V1)** › upload it. Delete the downloaded file.
3. After the first build and update, check the fingerprints match (below): a file variable's path must not change it.

## The commands

Load the submit keys first when submitting: `set -a; source ~/.config/comandes/eas.env; set +a`.

**Builds**
```sh
npm run eas -- build --profile development --platform ios            # dev client, ad hoc (register devices first)
npm run eas -- build --profile development --platform android        # dev client APK
npm run eas -- build --profile development-simulator --platform ios

npm run eas -- build --profile preview --platform ios --auto-submit --what-to-test "<what changed>"   # → TestFlight
npm run eas -- build --profile preview --platform android            # APK: install from the link or QR eas prints

npm run eas -- build --profile production --platform android --auto-submit        # → Play internal testing
npm run eas -- build --profile production --platform ios --auto-submit            # once the organization account exists
npm run eas -- build --profile production-personal --platform ios --auto-submit   # the night, without it
```
Then `npm run dev -w @comandes/member` for a dev client.

**Submit a build that's already done:** `npm run eas -- submit --profile <profile> --platform <ios|android> --latest`.

**Updates** (JavaScript and assets only; anything native needs builds):
```sh
npm run update:preview -- --message "<what changed>"               # staging builds
npm run update:production -- --message "<what changed>"            # refuses while an event is open (deploy.md)
npm run eas -- update:rollback                                       # republishes the previous update group: not during an event either
npm run eas -- fingerprint:compare --build-id <build id>             # does the local project still match that build?
```
- An update whose fingerprint matches no build reaches nobody. Compare first if in doubt.
- Phones get an update the next time the app starts cold, or when idle on the event picker. Send the API first, then the web build, then updates.
- **Never while an event is open** (deploy.md › [Phone updates](deploy.md#phone-updates-never-while-an-event-is-open)): members would run two versions side by side until each restarts.

**Look around:** `npm run eas -- build:list`, `npm run eas -- update:list`, `npm run eas -- channel:list`.
