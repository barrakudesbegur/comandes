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
| `production` | the night, and the 22 Dec rehearsal | production | `org.barrakudesbegur.comandes`, the **organization** Apple account (once it exists), TestFlight | AAB, `org.barrakudesbegur.comandes`, **Play production** | `production` |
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
- **Android push:** `GOOGLE_SERVICES_JSON` sets `android.googleServicesFile` (step 8). The fingerprint leaves the file out (`fingerprint.config.cjs`): only builds on EAS see it, at a path EAS picks, so hashing it would split a build's fingerprint from its updates' and fail the build at «Configure expo-updates». Checked on 30 Nov: the Android fingerprint is the same with and without the file.
- **The project:** `EAS_PROJECT` at the top of `app.config.ts` holds the project id and the owner `barrakudesbegur` (done).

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

Both `EXPO_PUBLIC_API_ORIGIN` are set (30 Nov, plaintext), next to `GOOGLE_SERVICES_JSON` (step 8). The production workflow also reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from `production` (Releases, below).

### 4. The App Store Connect API key (the personal Apple account)
**Done 30 Nov:** a Team key, Key ID `3JV8WF5B4S`, role Admin. The `.p8` is `~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8` (600), the issuer id is in the repo's gitignored `.secrets/asc-issuer-id`, and `~/.config/comandes/eas.env` (600) holds both sets of names below: `ASC_PERSONAL_*` for `eas.json`'s submit profile, and `EXPO_ASC_API_KEY_PATH`, `EXPO_ASC_KEY_ID`, `EXPO_ASC_ISSUER_ID`, `EXPO_APPLE_TEAM_ID=QWUV9H4A3G` and `EXPO_APPLE_TEAM_TYPE=INDIVIDUAL`, which let eas-cli itself talk to Apple (bundle ids, certificates, profiles, TestFlight groups) without an Apple ID login. Another laptop: copy the `.p8`, `.secrets/asc-issuer-id` and `eas.env`. The steps, for the organization account later:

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
   Load it with `set -a; source ~/.config/comandes/eas.env; set +a`. eas-cli reads the `EXPO_ASC_*` names to talk to Apple for builds. Submissions no longer read the `ASC_PERSONAL_*` names: `eas.json` names no key, so `eas submit` (on a laptop and in the workflows) uses the key stored on EAS, next step.
6. **Put the key on EAS for EAS Submit** (once per bundle id). The workflows submit from Expo's servers, which never see your laptop's files:
   ```sh
   npm run eas -- credentials -p ios
   ```
   Pick `preview` › «Do you want to log in to your Apple account?» **n** › App Store Connect: Manage your API Key › Set up your project to use an API Key for EAS Submit › «Generate a new…?» **n** › Team key › the path `~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8`, Key ID `3JV8WF5B4S`, and the issuer id from `.secrets/asc-issuer-id`. Or the same in expo.dev › the project › Credentials › iOS › `org.barrakudesbegur.comandes.preview` › App Store Connect API Key for Expo Submit › Add. Check: that page shows the key. **Still to do on 30 Nov**: under the agent's terminal the CLI's path prompt hung, so this is yours.
7. When the organization account exists, repeat 1–4 there, then 6 for `org.barrakudesbegur.comandes` (profile `production`).

### 5. The first iPhone build and the TestFlight app (done 30 Nov, except the testers)
Everything on the personal Apple team `QWUV9H4A3G` (individual):

| What | Id |
|---|---|
| Bundle id `org.barrakudesbegur.comandes.preview` («comandes prova», Push Notifications on) | `NVJ36VFZ4Z` |
| App Store Connect app «comandes prova», Catalan, SKU `comandes-preview`, full access | Apple ID `6841015174` (`ascAppId` in `eas.json`) |
| Distribution certificate, made by EAS through the API key | serial `7FBB50C97F1A0B7AEB203E7EB098363E`, expires 30 Nov 2027 |
| App Store provisioning profile, made by EAS | `5942LR6RUV`, expires 30 Nov 2027 |
| APNs key «comandes APNs», Sandbox & Production, team scoped, on EAS for the app | Key ID `VDYG8U4D2F` |
| TestFlight internal group «Membres Barrakudes», every build | `6989b9e6-9a28-4498-baaf-7e7eecc4683c` |
| First build `0.1.0 (1)`: in TestFlight, ready for internal testing, in the group | EAS build `70b94353-dcf8-47f1-b093-770a7a89bfb3` |

- **How it went:** the bundle id through the App Store Connect API; the app record in the App Store Connect website (Apple's API can't create apps, and eas-cli only can with an Apple ID login); the certificate and profile by `eas build` itself, with the `EXPO_ASC_*` variables; the internal group by `eas build --auto-submit` (it named it «Team (Expo)», renamed through the API).
- **The APNs key** can't come from eas-cli without an Apple ID login (Apple's API doesn't create keys), so it was made in the developer website (Certificates, Identifiers & Profiles › Keys) and uploaded with `eas credentials` › preview › Push Notifications › Set up, answering *no* to logging in to Apple. Its `.p8` is the gitignored `.secrets/apns-AuthKey_VDYG8U4D2F.p8` (600): Apple won't download it again, so keep a copy where the other secrets live. One key serves every app of the team, sandbox and production. The organization account will need its own.
- **Next builds** need no prompts any more: `set -a; source ~/.config/comandes/eas.env; set +a; npm run eas -- build --profile preview --platform ios --auto-submit --non-interactive`.
- **No `--what-to-test`:** on our Expo plan EAS refuses the changelog («available for Enterprise plan only») and the submission isn't scheduled. Write «What to Test» in App Store Connect › TestFlight instead, if it matters.

**Still for the user, testers** (internal testing, no review, up to 100): each member becomes a user of the personal team, then joins «Membres Barrakudes».
1. App Store Connect › Users and Access › **+**: their email, role **Marketing** (the least role Apple lets be an internal tester: Account Holder, Admin, App Manager, Developer or Marketing), **only** the app «comandes prova» (not all apps), no access to certificates. Apple emails them; they accept with their Apple Account. An individual team holds up to 50 users.
2. Once they've accepted: TestFlight › Internal Testing › «Membres Barrakudes» › Testers › **+**. TestFlight emails them; they install TestFlight on the iPhone, then the app.

Both steps also work through the App Store Connect API with the same key (`POST /v1/userInvitations` with `roles: ["MARKETING"]`, `allAppsVisible: false`, `provisioningAllowed: false` and the app in `visibleApps`; then `POST /v1/betaTesters` with the group), from the gitignored `.secrets/testers.txt`.

For `development` builds on an iPhone (ad hoc), register the phone first: `npm run eas -- device:create`, open the link on the phone, then build.

### 6. Google Play (done 30 Nov, except the last steps)
Both apps live on the user's **personal** Play Console developer account. Each is a free app (not a game), default language Catalan, with Play App Signing on: Google holds the app signing key, EAS holds the upload keystore.

| App | Package | Build profile | Internal testing opt-in link |
|---|---|---|---|
| «comandes» | `org.barrakudesbegur.comandes` | `production` | https://play.google.com/apps/internaltest/4701476619526064117 |
| «comandes prova» | `org.barrakudesbegur.comandes.preview` | `preview-play` (staging, Stripe test mode) | https://play.google.com/apps/internaltest/4700908618543574756 |

- **Releases:** `0.1.0 (2)` on «comandes» and `0.1.0 (3)` on «comandes prova», both rolled out to **internal testing** on 30 Nov with the note «Primera versió per a l'equip.» Nothing is on production, closed or open testing.
- **The first upload** went through `eas submit` (the service account, step 7) as a *draft* release, then «Save and publish» in the Console. Play now binds the package name when the app is created, so the API accepts the first bundle; it only refuses non-draft releases on an app that has never been rolled out. Since that rollout, `releaseStatus: completed` passes Play's validation, so `eas.json` uses it again.
- **Testers:** the email list «Membres Barrakudes» (it belongs to the developer account, so both apps share it). For now it holds only the account owner. Testers see a temporary name («org.barrakudesbegur.comandes (unreviewed)») until the app's first review passes. That review needs the store listing (done, below) and every App content item, and the last three wait on **Sign in details** (step 3 below).
- **Store listing, done on both apps (30 Nov), waiting in Publishing overview:**
  - Main store listing in Catalan (`ca`, the default), Spanish (`es-ES`) and English (`en-US`): the name («comandes» or «comandes prova»), a short and a full description for members only (prova's says it's the test version, on the test server with test payments). They went in through the Android Publisher API (`edits.listings`, `edits.details`, `edits.images`) with the service account (step 7), committed as edits. To change a text, edit it in Play Console › Grow users › Store presence › Store listings, or commit another API edit.
  - Graphics, on the Catalan listing (the translations fall back to them): the 512 px icon, the 1024 × 500 feature graphic, five phone screenshots (Nova, the charge sheet, Comandes, Per portar, and the bar view), and two tablet screenshots (the bar and its «Venda» panel) as both 7- and 10-inch sets. All are made from `design/app-icon/` (`store.py` and `store-screenshots.mjs`, see its README) and sit in `design/app-icon/store/`.
  - Store settings: category **Business**; contact email the association's public one from `GET /v1/organization` (no phone, no website).
- **App content, done on both apps:**
  - Privacy policy: `https://comandes.barrakudesbegur.org/privadesa`, set on both apps on 30 Nov. It's the app-wide page of the customer app (no event in the URL), and it covers members and customers: what each app keeps, the legal bases, Stripe, Cloudflare, Google and Expo, transfers, retention and rights. Who's responsible and the contact email come from `GET /v1/organization`, never from git; `/avis-legal` and `/galetes` sit beside it. Play saved it as a pending change in Publishing overview, which sends together with the other app-content items once «Send app for review» unlocks (step 3 below); internal testing doesn't wait for it.
  - Ads: none. Advertising ID: not used (the bundle doesn't ask for `AD_ID`). Government app: no. Financial features: none (the app takes payments for the bar through Stripe; it offers no financial service). Health: none.
  - Content rating (IARC, «All other app types»): no violence, sex, language or drugs; online content (the menu) yes; **promotes or sells alcohol: yes** (it's a bar), so it's rated 18 / PEGI 18. No user-to-user sharing, no location shared with other users, no digital purchases.
  - Data safety, **saved as a draft** (Play won't take it before the target audience): encrypted in transit; no account creation in the app, sign-in with accounts created outside it (through the organization); deletion on request, with `https://comandes.barrakudesbegur.org/privadesa` as the link (its «Els teus drets» says how, what's kept by law, and for how long); nothing shared with third parties. Collected, not optional unless noted:
    - name, email address, user ids: app functionality and account management (user ids also security);
    - other info (the link to the Google profile photo, from Google sign-in), stored: app functionality and account management;
    - user payment info (card reads through Stripe Terminal / Tap to Pay), processed ephemerally: app functionality and security;
    - precise location (Stripe Terminal asks for it), optional: app functionality and security;
    - other actions (the audit log): app functionality and security;
    - diagnostics (Stripe Terminal): analytics;
    - device or other ids (device registration, push token): app functionality, account management and security.

**Still for the user (Play Console › each app):**
1. **Testers:** Test and release › Testing › Internal testing › Testers › «Membres Barrakudes» › add the members' Google account emails (up to 100) › Save. Send them the opt-in links above: each opens the link on their phone signed in with that account, accepts, then installs from Play. For Tap to Pay on Android against Stripe test mode, install «comandes prova».
2. **Privacy policy:** done (above). If the policy's text ever changes, it's in `apps/customer/src/components/legal/`; the URL stays.
3. **Sign in details** (App content), the one blocker left, on both apps. It unlocks **Target audience** (pick 18 and over), which unlocks **Submit** on the drafted Data safety, which unlocks **Send app for review** in Publishing overview (internal testing only; nothing else is set up). That first review is what replaces the «(unreviewed)» name with the real one. Tried again on 30 Nov: answering «Yes, restricted» with a name and the note below but no username or password, Play refuses to save until you tick «Sign in details in this declaration provide full access to all the features and content within this app». That isn't true without a reviewer account, so it was left for you. Either:
   - give Play a member account that can sign in (a dedicated Google account invited as a member, its password typed by you into the form; never commit it), then tick the box; or
   - tick it knowingly with only this note in «Any other information required to access your app» (500 characters at most), accepting that review may reject it:
   > comandes is the internal staff tool of a non-profit youth association (Associació Juvenil Barrakudes), used by its members to take and charge orders at the association's own events. Only members invited by an admin can sign in, with their association Google account or a one-time email code (Cloudflare Access). It is distributed only to members through Play internal testing, never publicly, so there is no demo or reviewer account. Customers never use this app: they order on the web.

   Then Target audience › 18 and over, Data safety › Submit (the draft is complete), and Publishing overview › **Send app for review**, on each app.
4. **Before closed or open testing:** a personal developer account also needs a closed test with 12 testers for 14 days before production can be requested; internal testing has no such rule.

### 7. The Play service account (done 30 Nov)
- **Google Cloud project** `comandes-play` (new), with the **Google Play Android Developer API** enabled.
- **Service account** `comandes-play@comandes-play.iam.gserviceaccount.com`. Its JSON key is `.secrets/play-service-account.json` at the repo root (gitignored, `chmod 600`).
- **On EAS (30 Nov):** the same key is uploaded to EAS and assigned for Play Store submissions to both packages (`eas credentials -p android` › a profile › Google Service Account › Manage your Google Service Account Key for Play Store Submissions › Set up; for the second package, «Choose an existing key»). `eas.json` names no key file, so `eas submit` uses the one on EAS, on a laptop and in the workflows. `submit.preview-play.android` sends to `track: internal`, `submit.production.android` to `track: production`, both `releaseStatus: completed`. Check: expo.dev › Credentials › Android › each package › Service credentials.
- **Play Console › Users and permissions:** the service account, on «comandes» and «comandes prova» only, with View app information, Edit and delete draft apps, Release apps to testing tracks, and Manage testing tracks and edit tester lists. No admin, no financial data. While the apps are drafts, that's enough to commit store listing edits (done 30 Nov); once they're published, listing edits through the API may also need «Manage store presence».
- **For the production workflow** (Releases, below) it also needs **Release to production, exclude devices, and use Play App Signing** on «comandes» only: Play Console › Users and permissions › the service account › App permissions › «Comandes Barrakudes» › tick it › Apply › Save. Without it, `submit_android` fails with a permissions error and nothing reaches production.
- **Checked:** both first uploads went through `eas submit` with it, and an API edit opened and deleted on both apps.
- **Another laptop:** copy the key file to the same path. **Rotate it:**
  ```sh
  gcloud iam service-accounts keys list --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  gcloud iam service-accounts keys create .secrets/play-service-account.json --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  chmod 600 .secrets/play-service-account.json
  gcloud iam service-accounts keys delete <OLD KEY ID> --iam-account=comandes-play@comandes-play.iam.gserviceaccount.com --project=comandes-play
  ```

### 8. Android push (FCM) (done 30 Nov)
Expo Push reaches Android through Firebase Cloud Messaging (FCM v1). Everything lives in the Google Cloud project `comandes-play` (step 7), with Firebase added to it:

| What | Id |
|---|---|
| Firebase project | `comandes-play` (number `125571099672`) |
| Android app «comandes», `org.barrakudesbegur.comandes` | `1:125571099672:android:ee59b38c1912fbd589e76d` |
| Android app «comandes prova», `org.barrakudesbegur.comandes.preview` | `1:125571099672:android:e9285db6551ee80f89e76d` |
| Service account for FCM v1, role Firebase Cloud Messaging API Admin only | `expo-fcm@comandes-play.iam.gserviceaccount.com` |

- **`google-services.json`** (one file for both packages) is the gitignored `.secrets/google-services.json`, and the EAS file variable `GOOGLE_SERVICES_JSON` (visibility secret) in the `preview` and `production` environments. `app.config.ts` passes it on as `android.googleServicesFile`. Not in `development`: the `….dev` package isn't a Firebase app, and the Google services plugin fails a build whose package isn't in the file. For dev pushes, add `org.barrakudesbegur.comandes.dev` to Firebase first, then download the file again and set it in all three environments.
- **The FCM v1 key** is the gitignored `.secrets/fcm-service-account.json` (600), uploaded to EAS with `eas credentials` › Android › Google Service Account › Push Notifications (FCM V1), and set for both packages (it's one key on the account). Expo sends Android pushes with it; nothing in our API needs it.
- **Checked 30 Nov:** the `preview` APK build `89fbb89d` ran `processReleaseGoogleServices` with the file from EAS, and its runtime version equals the local fingerprint (`c10c04e8…`).
- **Change the file:** download it again (`gcloud` or Firebase console › Project settings › Your apps), then `npm run eas -- env:set <preview|production> --name GOOGLE_SERVICES_JSON --type file --value <file> --visibility secret --non-interactive`, and build again (the fingerprint ignores it, so an update never carries it).
- **Rotate the FCM key:**
  ```sh
  gcloud iam service-accounts keys create .secrets/fcm-service-account.json --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  chmod 600 .secrets/fcm-service-account.json
  npm run eas -- credentials --platform android   # each of production and preview: Google Service Account › FCM V1 › set up › upload the new file
  gcloud iam service-accounts keys list --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  gcloud iam service-accounts keys delete <OLD KEY ID> --iam-account=expo-fcm@comandes-play.iam.gserviceaccount.com --project=comandes-play
  ```

### 9. Expo push security
Expo's «Enhanced security for push notifications» (expo.dev › barrakudesbegur › Settings › Access tokens) is **off** (30 Nov), so Expo accepts pushes for our tokens without an access token, and the API's push sender runs without `EXPO_ACCESS_TOKEN` (it's optional in `apps/api/src/env.ts`). To turn it on: add a robot user with an access token there, set it on both Workers ([secrets.md](secrets.md#expo_access_token)), deploy, and only then flip the switch: in the other order, every push fails.

## Releases

The stores get new versions on their own, through **EAS Workflows** on Expo's servers: `apps/member/.eas/workflows/` (next to `eas.json`, as Expo requires). They run from the GitHub repo, which is linked to the EAS project (expo.dev › the project › GitHub: `barrakudesbegur/comandes`, base directory `apps/member`). GitHub Actions (`ci.yml`, `deploy.yml`) are unchanged and know nothing of them. Runs: expo.dev › the project › Workflows, or `npm run eas -- workflow:runs`.

Both workflows decide the same way. The **fingerprint** of each platform ([Updates, channels and the fingerprint](#updates-channels-and-the-fingerprint)) is looked up among the finished builds of the profile:
- a build matches: the change is JavaScript only, so an **EAS Update** goes to the channel, and phones take it at the next cold start or when idle on the event picker, never mid-sale;
- no build matches: the native side changed, so a **new build** goes to the store. Its build number goes up on its own (`autoIncrement`).

### `prova.yml`: «Comandes prova», on every push to main
- **When:** every push to `main` that touches `apps/member/**` or `packages/**`, except tests, Markdown and the workflows themselves.
- **Update:** channel `preview`, environment `preview`, one update per platform, with the commit message.
- **Build:** Android `preview-play`, submitted to Play **internal testing** of «Comandes Barrakudes (prova)»; iOS `preview`, submitted to **TestFlight** («comandes prova», the internal group gets every build).
- One run at a time: a newer push waits, and replaces any run already waiting.
- By hand: `npm run eas -- workflow:run .eas/workflows/prova.yml --ref main`.

### `production.yml`: «Comandes Barrakudes», on a tag or by hand
- **When:** a pushed tag `v*`, or by hand, never on a plain push. By hand, always with `--ref` so it runs a commit on GitHub, not your working tree:
  ```sh
  npm run eas -- workflow:run .eas/workflows/production.yml --ref main
  ```
- **First, the guard:** `node scripts/deploy.ts guard production`, the deploys' own check ([deploy.md](deploy.md#the-guard-no-deploys-while-an-event-is-open)). While an event is open in production, or when it can't tell, the run stops there: no update, no build, no submission. In an emergency, a manager agrees first, then run it by hand with `-F deploy_during_event=<slugs>` (deploy.md › Emergencies).
- **Android:** an update to channel `production`, or a `production` build submitted to Play's **production** track (Google reviews each one; it reaches phones when the review passes).
- **iOS:** an update for the builds on channel `production` (today the `production-personal` ones, built by hand). No iOS build or submission yet: that waits for the organization Apple account (the TODO in `production.yml`).

**One-time setup** (all on EAS, nothing in the repo):
- **Done 30 Nov:** the GitHub repo linked, base directory `apps/member`; the Play key on EAS for both packages (step 7); `EXPO_PUBLIC_API_ORIGIN` in the `preview` and `production` environments (step 3).
- **The user, still:**
  1. The App Store Connect API key on EAS for `….preview` (step 4 › 6). Until then the iOS submission fails; builds and updates don't need it.
  2. The guard's Cloudflare token, read-only. Cloudflare dashboard › Manage Account › Account API Tokens › Create Token › Custom token: name `comandes EAS guard`, permission **Account › D1 › Read** only, Account resources › Include › Barrakudes, no IP filter, TTL until 31 Mar 2027. Then (copy each value, run the line; it clears the clipboard):
     ```sh
     ! pbpaste | npm run eas -- env:set production --name CLOUDFLARE_API_TOKEN --value "$(cat)" --visibility secret --non-interactive && pbcopy < /dev/null
     ! npx wrangler whoami   # copy the account id
     ! pbpaste | npm run eas -- env:set production --name CLOUDFLARE_ACCOUNT_ID --value "$(cat)" --visibility sensitive --non-interactive && pbcopy < /dev/null
     ```
     Without them the guard refuses, so `production.yml` releases nothing.
  3. Play's production permission for the service account (step 7).

### How to ship
- **A JavaScript fix** (screens, texts, logic, assets): merge to `main`. `prova.yml` sends it to the prova apps as an update within minutes. Check it on a prova phone (close the app fully and reopen it), then cut production, below. Nothing to build.
- **A native change** (a new native module or config plugin, an Expo SDK bump, anything in `app.config.ts` that the fingerprint sees): merge to `main`. `prova.yml` sees the new fingerprint, builds both platforms and submits them; testers install the new version from Play or TestFlight. Until they do, their old builds get no more updates (the fingerprints differ), so phones never run JavaScript their native side can't carry.
- **A production release:** first deploy the API if it changed ([deploy.md](deploy.md): the API, then the web build, then the phones). Then, with no event open:
  ```sh
  git tag v0.1.1 && git push origin v0.1.1   # or by hand, as above
  ```
  An update reaches the production phones at their next cold start; a native change becomes a Play production release and waits for Google's review.
- **Never while an event is open** ([deploy.md › Phone updates](deploy.md#phone-updates-never-while-an-event-is-open)). The guard enforces it for production. Prova has no guard: staging events are tests. A Play production release can also update the app under a member at an event (Play's auto-update), so don't tag one in the days before an event unless it must go.

## The commands

Load the Apple keys first for any iPhone build: `set -a; source ~/.config/comandes/eas.env; set +a` (step 4). Submissions, iOS and Play, use the keys on EAS (steps 4 › 6 and 7).

**Builds**
```sh
npm run eas -- build --profile development --platform ios            # dev client, ad hoc (register devices first)
npm run eas -- build --profile development --platform android        # dev client APK
npm run eas -- build --profile development-simulator --platform ios

npm run eas -- build --profile preview --platform ios --auto-submit --non-interactive   # → TestFlight («comandes prova»)
npm run eas -- build --profile preview --platform android            # APK: install from the link or QR eas prints
npm run eas -- build --profile preview-play --platform android --auto-submit       # → «comandes prova», Play internal testing (staging)

npm run eas -- build --profile production --platform android --auto-submit        # → «comandes», Play production (prefer production.yml: it runs the guard)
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
