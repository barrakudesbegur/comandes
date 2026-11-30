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
| `preview-play` | staging from Play, for Tap to Pay on Android against Stripe test mode | staging | (not used) | AAB, `….preview`, the «comandes prova» app, **Play internal testing** | `preview` |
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
   ```
   Load it with `set -a; source ~/.config/comandes/eas.env; set +a`. `eas.json` reads these names (`$ASC_PERSONAL_API_KEY_PATH` and so on). Play needs nothing here: its key is a file in the repo's gitignored `.secrets/` (step 7).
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

### 6. Google Play (done 30 Nov, except the last steps)
Both apps live on the user's **personal** Play Console developer account. Each is a free app (not a game), default language Catalan, with Play App Signing on: Google holds the app signing key, EAS holds the upload keystore.

| App | Package | Build profile | Internal testing opt-in link |
|---|---|---|---|
| «comandes» | `org.barrakudesbegur.comandes` | `production` | https://play.google.com/apps/internaltest/4701476619526064117 |
| «comandes prova» | `org.barrakudesbegur.comandes.preview` | `preview-play` (staging, Stripe test mode) | https://play.google.com/apps/internaltest/4700908618543574756 |

- **Releases:** `0.1.0 (2)` on «comandes» and `0.1.0 (3)` on «comandes prova», both rolled out to **internal testing** on 30 Nov with the note «Primera versió per a l'equip.» Nothing is on production, closed or open testing.
- **The first upload** went through `eas submit` (the service account, step 7) as a *draft* release, then «Save and publish» in the Console. Play now binds the package name when the app is created, so the API accepts the first bundle; it only refuses non-draft releases on an app that has never been rolled out. Since that rollout, `releaseStatus: completed` passes Play's validation, so `eas.json` uses it again.
- **Testers:** the email list «Membres Barrakudes» (it belongs to the developer account, so both apps share it). For now it holds only the account owner. Testers see a temporary name («org.barrakudesbegur.comandes (unreviewed)») until the store listing is filled in and reviewed; internal testing doesn't need either.
- **App content, done on both apps:**
  - Privacy policy: `https://comandes.barrakudesbegur.org/privadesa`, set on both apps on 30 Nov. It's the app-wide page of the customer app (no event in the URL), and it covers members and customers: what each app keeps, the legal bases, Stripe, Cloudflare, Google and Expo, transfers, retention and rights. Who's responsible and the contact email come from `GET /v1/organization`, never from git; `/avis-legal` and `/galetes` sit beside it. Play saved it as a pending change in Publishing overview, which sends together with the other app-content items once «Send app for review» unlocks (step 3 below); internal testing doesn't wait for it.
  - Ads: none. Advertising ID: not used (the bundle doesn't ask for `AD_ID`). Government app: no. Financial features: none (the app takes payments for the bar through Stripe; it offers no financial service). Health: none.
  - Content rating (IARC, «All other app types»): no violence, sex, language or drugs; online content (the menu) yes; **promotes or sells alcohol: yes** (it's a bar), so it's rated 18 / PEGI 18. No user-to-user sharing, no location shared with other users, no digital purchases.
  - Data safety, **saved as a draft** (Play won't take it before the target audience): encrypted in transit; no account creation in the app, sign-in with accounts created outside it (through the organization); nothing shared with third parties. Collected, not optional unless noted:
    - name, email address, user ids: app functionality and account management (user ids also security);
    - user payment info (card reads through Stripe Terminal / Tap to Pay), processed ephemerally: app functionality and security;
    - precise location (Stripe Terminal asks for it), optional: app functionality and security;
    - other actions (the audit log): app functionality and security;
    - diagnostics (Stripe Terminal): analytics;
    - device or other ids (device registration, push token): app functionality, account management and security.

**Still for the user (Play Console › each app):**
1. **Testers:** Test and release › Testing › Internal testing › Testers › «Membres Barrakudes» › add the members' Google account emails (up to 100) › Save. Send them the opt-in links above: each opens the link on their phone signed in with that account, accepts, then installs from Play. For Tap to Pay on Android against Stripe test mode, install «comandes prova».
2. **Privacy policy:** done (above). If the policy's text ever changes, it's in `apps/customer/src/components/legal/`; the URL stays.
3. **Sign in details** (App content), which unlocks **Target audience** (pick 18 and over) and then **Submit** on the drafted Data safety. Play requires all three before closed testing or production, not for internal testing. They were left open because the form makes you tick «Sign in details in this declaration provide full access to all the features», which isn't true without a reviewer account. Either give Play a member account that can sign in (a dedicated Google account invited as a member; never commit it), or tick it knowingly with this note in «Any other information»:
   > comandes is the internal staff tool of a non-profit association, used by its members to take and serve orders at the association's own events. Only members invited by an admin can sign in (Google account or a one-time email code, through Cloudflare Access). It is distributed only to members through Play testing tracks, never publicly, so there is no demo account. Customers never use this app: they order on the web.
4. **Later, only if the app ever needs closed or open testing:** the store listing (short and full description, icon, feature graphic, screenshots). A personal developer account also needs a closed test with 12 testers for 14 days before production can be requested; internal testing has no such rule.

### 7. The Play service account (done 30 Nov)
- **Google Cloud project** `comandes-play` (new), with the **Google Play Android Developer API** enabled.
- **Service account** `comandes-play@comandes-play.iam.gserviceaccount.com`. Its JSON key is `.secrets/play-service-account.json` at the repo root (gitignored, `chmod 600`). `eas.json` › `submit.production.android` and `submit.preview-play.android` point at it as `../../.secrets/play-service-account.json` (eas runs in `apps/member`), with `track: internal` and `releaseStatus: completed`.
- **Play Console › Users and permissions:** the service account, on «comandes» and «comandes prova» only, with View app information, Edit and delete draft apps, Release apps to testing tracks, and Manage testing tracks and edit tester lists. No admin, no financial data, no production releases.
- **Checked:** both first uploads went through `eas submit` with it, and an API edit opened and deleted on both apps.
- **Another laptop:** copy the key file to the same path. **Rotate it:**
  ```sh
  gcloud iam service-accounts keys list --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  gcloud iam service-accounts keys create .secrets/play-service-account.json --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  chmod 600 .secrets/play-service-account.json
  gcloud iam service-accounts keys delete <OLD KEY ID> --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  ```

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

Load the Apple submit keys first when submitting to TestFlight: `set -a; source ~/.config/comandes/eas.env; set +a`. Play submissions only need `.secrets/play-service-account.json`.

**Builds**
```sh
npm run eas -- build --profile development --platform ios            # dev client, ad hoc (register devices first)
npm run eas -- build --profile development --platform android        # dev client APK
npm run eas -- build --profile development-simulator --platform ios

npm run eas -- build --profile preview --platform ios --auto-submit --what-to-test "<what changed>"   # → TestFlight
npm run eas -- build --profile preview --platform android            # APK: install from the link or QR eas prints
npm run eas -- build --profile preview-play --platform android --auto-submit       # → «comandes prova», Play internal testing (staging)

npm run eas -- build --profile production --platform android --auto-submit        # → «comandes», Play internal testing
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
