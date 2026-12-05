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
| `preview-play` | staging from Play, for Tap to Pay on Android against Stripe test mode | staging | (not used) | AAB, `….preview`, the «Comandes prova» app, **Play internal testing** | `preview` |
| `production` | the night, and the 22 Dec rehearsal | production | `org.barrakudesbegur.comandes`, the **organization** Apple account (once it exists), TestFlight | AAB, `org.barrakudesbegur.comandes`, **Play production** | `production` |
| `production-personal` | iPhones for the rehearsal and the night while the organization account doesn't exist: production's API, name and icon, in its own TestFlight app «Comandes Barrakudes» on the personal account (`APPLE_ACCOUNT=personal`), Tap to Pay off | production | `org.barrakudesbegur.comandes.personal`, the personal Apple account, TestFlight with the public link | (not used) | `production` |

- **The temporary iOS ids** `….preview` and `….personal` exist because a bundle id registered on the personal account can't move to the organization account later. The real id stays free for the organization. Prova and production are two iPhone apps, as on Android, so a phone never mixes staging and production builds.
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
  | `development` | Comandes dev | `org.barrakudesbegur.comandes.dev` | green |
  | `preview` | Comandes prova | `org.barrakudesbegur.comandes.preview` | orange |
  | `production` | Comandes | `org.barrakudesbegur.comandes` | grape |

  `APPLE_ACCOUNT=personal` (the `production-personal` profile) keeps production's name and icon, but uses `….personal` on iOS. The URL scheme is `comandes` for all of them, because `comandes://auth` is the redirect registered in Access. On Android, with two variants installed, sign-in may ask which app should open the link.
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

Both `EXPO_PUBLIC_API_ORIGIN` are set (30 Nov, plaintext), next to `GOOGLE_SERVICES_JSON` (step 8).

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
| Bundle id `org.barrakudesbegur.comandes.preview` («Comandes prova», Push Notifications on) | `NVJ36VFZ4Z` |
| App Store Connect app «Comandes prova», Catalan, SKU `comandes-preview`, full access | Apple ID `6841015174` (`ascAppId` in `eas.json`) |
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
1. App Store Connect › Users and Access › **+**: their email, role **Marketing** (the least role Apple lets be an internal tester: Account Holder, Admin, App Manager, Developer or Marketing), **only** the app «Comandes prova» (not all apps), no access to certificates. Apple emails them; they accept with their Apple Account. An individual team holds up to 50 users.
2. Once they've accepted: TestFlight › Internal Testing › «Membres Barrakudes» › Testers › **+**. TestFlight emails them; they install TestFlight on the iPhone, then the app.

Both steps also work through the App Store Connect API with the same key (`POST /v1/userInvitations` with `roles: ["MARKETING"]`, `allAppsVisible: false`, `provisioningAllowed: false` and the app in `visibleApps`; then `POST /v1/betaTesters` with the group), from the gitignored `.secrets/testers.txt`.

### 5b. Production on iPhones: «Comandes Barrakudes» and its public link (30 Nov, second session)
Members install the production app from **one TestFlight public link**, shared in the group chat: https://testflight.apple.com/join/3SDTK6Nu. No Apple team invitation, no role: anyone with the link installs TestFlight, then the app, and signs in with their Barrakudes account like on Android.

| What | Id |
|---|---|
| Bundle id `org.barrakudesbegur.comandes.personal` («Comandes Barrakudes», Push Notifications on), made through the App Store Connect API | `2QVY6PF2M5` |
| App Store Connect app «Comandes Barrakudes», Catalan, SKU `comandes-personal`, full access (made in the website) | Apple ID `6841124800` (`ascAppId` in `eas.json` › `submit.production-personal`) |
| App Store provisioning profile, with the same distribution certificate as prova | `S3P739FCNW`, expires 30 Nov 2027 |
| EAS credentials: the app identifier, the push key `VDYG8U4D2F` and the API key for submissions `3JV8WF5B4S`, set through EAS's GraphQL API (the CLI asks interactively for a new bundle id) | iOS app credentials `9314f9ec-…` |
| TestFlight internal group «Equip» (made by EAS as «Team (Expo)»): the account holder, every build | `ba9675e5-33e7-4cfa-a47b-1d94935cb2de` |
| TestFlight **external** group «Membres Barrakudes», public link on, no tester limit | `dedd0612-60a6-40ed-b53f-6af13786ae11` |

- **Test information** (TestFlight › Test Information, or `betaAppLocalizations`): a description in Catalan, Spanish and English («Només per a membres de l'associació…»), the association's public email for feedback (from `GET /v1/organization`), and the privacy policy `https://comandes.barrakudesbegur.org/privadesa`.
- **Beta App Review details:** sign-in required, with the review account (app-review.md, ADR 0009): User Name `revisio@comandes.invalid`, the password from `.secrets/review-sign-in-production` (typed by the user), and notes in English on how to sign in through «Accés de revisió» and try the demo event «Demostració», paying in cash; Tap to Pay isn't in this build. The contact is the account holder (name, email and phone: the user's, never in git). The first version (30 Nov) had no demo account, and Apple rejected `0.1.0 (2)` for it (2.1(a), 1 Dec).
- **The first build** for the link must pass **Beta App Review** (usually within a day; Apple warns that 18–25 Dec is slower). Later builds of the same version usually go through without a new review, but each one must still be **added to the external group** (TestFlight › the build › Groups, or `POST /v1/betaGroups/{id}/relationships/builds`) and submitted (`POST /v1/betaAppReviewSubmissions`).
- **New builds:** `set -a; source ~/.config/comandes/eas.env; set +a; npm run eas -- build --profile production-personal --platform ios --auto-submit --non-interactive`. The production workflow still sends only updates to these builds: phones get JavaScript changes at their next cold start, never while an event is open.
  - **When Expo's free tier keeps the submission queued** (2 Dec: still queued after 40 minutes, though the build itself took 5), upload the finished build from a Mac instead: download its `.ipa` (the build's page on expo.dev, or `artifacts.buildUrl` from `node ~/.config/comandes/tools/eas-gql.mjs`), then `xcrun altool --upload-app -f Comandes.ipa -t ios --apiKey 3JV8WF5B4S --apiIssuer "$(cat .secrets/asc-issuer-id)"` (the key is in `~/.appstoreconnect/private_keys/`). It takes seconds, and Apple processes it in about 10 minutes. Expo's queued submission later fails as a duplicate, harmlessly.
- **The 18 team invitations** to prova (internal testing) are withdrawn once the link works, so members aren't users of the personal Apple team. Prova on iPhones stays for the account holder (internal testing).

### 5c. Before the review passes: ad hoc from a link (30 Nov, second session)
While Beta App Review is pending (or if it's late), members install the same production app as an **ad hoc** build, with no review, from links shared in WhatsApp:
1. **Register the iPhone:** each member opens https://expo.dev/register-device/cebff649-cbf1-4153-af3a-b4763f9bf371 on the iPhone in Safari, installs the profile it offers (Settings › Profile Downloaded › Install), and the phone is registered on EAS. The link serves every phone. The personal account holds up to 100 iPhones a membership year.
2. **Build for the registered phones:**
   1. `cd ~/.config/comandes/tools && node adhoc.mjs`: registers every iPhone on EAS with Apple, makes an ad hoc profile with all of them through the App Store Connect API, and sets it as the app's `AD_HOC` credentials on EAS. It never prints a phone's UDID. (eas-cli 27.11's `--refresh-ad-hoc-provisioning-profile` stops at «couldn't find any credentials suitable for internal distribution» while no ad hoc credentials exist, and without a terminal it can't make them.)
   2. `set -a; source ~/.config/comandes/eas.env; set +a; npm run eas -- build --profile production-personal-adhoc --platform ios --non-interactive`.
   - Who's registered: `node eas-gql.mjs 'query { account { byName(accountName: "barrakudesbegur") { appleDevicesPaginated(first: 100) { edges { node { createdAt deviceClass } } } } } }'` from the same directory.
3. **Install:** the build's page on expo.dev (`npm run eas -- build:list`) has the install link and QR code; members open it on the iPhone. If iOS asks, Developer Mode is at Settings › Privacy & Security.
- A phone registered after a build needs another build (step 2) before it can install.
- It's the same bundle id and channel as the TestFlight app, so production updates reach it, and TestFlight installs over it later.

For `development` builds on an iPhone (ad hoc), register the phone first: `npm run eas -- device:create`, open the link on the phone, then build.

### 5d. Tap to Pay on iPhone: the entitlement (requested 1 Dec, personal team)
Two separate approvals, and Comandes needs both:
- **The merchant's:** Apple's Tap to Pay terms, once per Stripe account. **Accepted 1 Dec** by the user in Apple Business with the association's own Apple Account (from a Stripe onboarding link, runbook.md › Stripe Terminal app on iPhones). It already lets Stripe's Terminal app charge for the association, and it stays when the app moves to the organization account.
- **The app's:** the entitlement `com.apple.developer.proximity-reader.payment.acceptance`, granted to the developer team. **Requested 1 Dec from the personal team `QWUV9H4A3G`**, without waiting for the organization account (plan.md › 2026-12-01 · iPhone Tap to Pay), with Apple's form (developer.apple.com/tap-to-pay › Entitlement Request Form). Answers: PSP Stripe; no app on the App Store yet, 1 new app; 0–99 iPhones; specific third parties (unlisted); bundle ids `org.barrakudesbegur.comandes.personal` and `….preview`; one merchant, the association; Spain from Dec 2026.

What follows:
1. **Development entitlement: granted 1 Dec** (Case-ID 23842431; quote it in every reply). It works only in development-signed builds on iPhones registered to the team: TestFlight, ad hoc and App Store builds fail to sign with it. **EAS can't make such a build** (internal distribution is always ad hoc; eas-cli has no development-profile signing), so the test build is made on the Mac: `expo prebuild` with `APP_VARIANT=production APPLE_ACCOUNT=personal TAP_TO_PAY_IOS=1`, then `xcodebuild archive` with automatic signing for team `QWUV9H4A3G` (`-allowProvisioningUpdates` with the App Store Connect key: `-authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8 -authenticationKeyID 3JV8WF5B4S -authenticationKeyIssuerID <.secrets/asc-issuer-id>`), exported for development, then installed on a cabled iPhone with `xcrun devicectl device install app`.
   - **Done 1 Dec:** the «Tap to Pay on iPhone» capability ticked on the App ID `org.barrakudesbegur.comandes.personal` (developer.apple.com › Identifiers; the App Store Connect API can't, its `capabilityType` has no such value). Without it, signing fails with «Entitlement com.apple.developer.proximity-reader.payment.acceptance not found». Ticking it invalidated that App ID's existing profiles: EAS remakes the App Store one on its next build, `adhoc.mjs` the ad hoc one. `….preview` isn't ticked yet.
   - **The build, from the repo root:** `cd apps/member && APP_VARIANT=production APPLE_ACCOUNT=personal TAP_TO_PAY_IOS=1 npx expo prebuild -p ios --clean`, then in `ios/`: `xcodebuild -workspace Comandes.xcworkspace -scheme Comandes -configuration Release -destination 'generic/platform=iOS' -derivedDataPath build/dd -allowProvisioningUpdates -authenticationKeyPath … -authenticationKeyID 3JV8WF5B4S -authenticationKeyIssuerID … DEVELOPMENT_TEAM=QWUV9H4A3G CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" build` (about 4 minutes after the first). **Export `EXPO_PUBLIC_API_ORIGIN=https://comandes.barrakudesbegur.org` for both commands**, as eas.json's `production` profile does: Metro writes it into the bundle during `xcodebuild`, and without it the app looks for `wrangler dev` on port 8787 and says «No s'ha pogut connectar» at sign-in (it happened on 1 Dec). For a new iPhone, plug it in, then the same with `-destination id=<its UDID>` (from `xcrun devicectl list devices`): it registers the phone and re-signs. Install with `xcrun devicectl device install app --device <UDID> ios/build/dd/Build/Products/Release-iphoneos/Comandes.app`; iOS then asks for Developer Mode (Settings › Privacy & Security). The app has a development `aps-environment`, so Expo's remote pushes don't reach it (local notifications do).
   - Apple's guide and checklist: https://apple.box.com/v/ttpoirequirements (v1.8, Oct 2026). docs/ops/tap-to-pay-iphone-review.md maps every checklist item to the app and has the video scripts.
   - The review materials go to Apple's uploader for **Continental Europe** (its link is in Apple's email and in the general uploader page; kept out of git): email, Team ID, first country, the three videos (New User, Existing User, Checkout) and the filled checklist (`.numbers`). Then **reopen the case** by email to ttpoientitlements@apple.com, with the Case-ID, asking for the publishing entitlement.
   - The checkout video is filmed with a second phone (Tap to Pay screens can't be screen-recorded) and must show a PIN entry, which Spain requires: in live mode, a real card above the contactless limit (refunded after), or Stripe's physical test cards in test mode (amounts ending in .03).
   - The Marketing Toolkit (Apple's in-app banner and push copy, which the app must use instead of its own artwork) is behind a form linked from Apple's email (Apple asks not to share it publicly). **Requested 1 Dec** for Team ID `QWUV9H4A3G`, regions «Spain» and «Spain Catalan», agreeing to Apple's marketing guidelines. Apple's toolkit link arrived the same day (kept out of git). What the app uses from it: the Catalan «Hero» in-app tile (`In_App_Tiles` › `…_Hero.zip`, its two JPGs) as the announcement, in the gitignored `apps/member/assets/apple-tap-to-pay/` (`hero-9x16.jpg`, `hero-1x1.jpg`), and Apple's Catalan copy («Tap to Pay a l’iPhone», the push «Proposta de valor»). On a new Mac, copy the two JPGs there again before an iPhone build, or the announcement falls back to text.
2. **Reply to that email asking for distribution** (TestFlight and App Store). Apple reviews the app: expect videos of the new-user, existing-user and checkout flows and their checklist (Stripe's Tap to Pay guide has the requirements). The «How to Tap» screen is already in the app (plan.md › W6).
3. **Then:** add the capability to both App IDs (developer.apple.com › Identifiers, or let EAS sync it), `eas env:create … --name TAP_TO_PAY_IOS --value 1` in the build's environment, a new iPhone build (the fingerprint changes), and `ios` added to `TAP_TO_PAY_PLATFORMS` in `apps/api/wrangler.jsonc` (staging first), then deploy.
- If Apple asks for the request to come from the merchant's own developer account, it waits for the organization account, and Stripe's Terminal app stays the way to charge on iPhones.

### 6. Google Play (done 30 Nov, except the last steps)
Both apps live on the user's **personal** Play Console developer account. Each is a free app (not a game), default language Catalan, with Play App Signing on: Google holds the app signing key, EAS holds the upload keystore.

| App | Package | Build profile | Internal testing opt-in link |
|---|---|---|---|
| «Comandes» | `org.barrakudesbegur.comandes` | `production` | https://play.google.com/apps/internaltest/4701476619526064117 |
| «Comandes prova» | `org.barrakudesbegur.comandes.preview` | `preview-play` (staging, Stripe test mode) | https://play.google.com/apps/internaltest/4700908618543574756 |

- **Releases:** internal testing now carries `0.1.0 (3)` on «Comandes» and `0.1.0 (6)` on «Comandes prova» (they replaced the first `(2)` and `(3)` at 17:16 on 30 Nov), note «Primera versió per a l'equip.» Closed testing: see **Closed testing and the first review** below. Nothing is on open testing; production is planned for «Comandes» only (below).
- **The first upload** went through `eas submit` (the service account, step 7) as a *draft* release, then «Save and publish» in the Console. Play now binds the package name when the app is created, so the API accepts the first bundle; it only refuses non-draft releases on an app that has never been rolled out. Since that rollout, `releaseStatus: completed` passes Play's validation, so `eas.json` uses it again.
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
    The plan then changed (30 Nov evening, the user's call): «Comandes» goes to **production** instead, so its closed track stays unused. The submission above was left in review: «Remove changes» would withdraw all 15 changes, App content included. The production release (the internal build, all countries and regions, Catalan notes) is made and sent from the lead's session, which holds the user's approval.
  - «Comandes prova»: **stays internal only.** Its closed track keeps Spain and the testers as pending, unsent settings. The draft closed release (`0.1.0 (6)`, promoted from internal) was discarded on 30 Nov, so the track has no release.

**Still for the user (Play Console › each app):**
1. **Testers:** Test and release › Testing › Internal testing › Testers › «Membres Barrakudes» › add the members' Google account emails (up to 100) › Save. Send them the opt-in links above: each opens the link on their phone signed in with that account, accepts, then installs from Play. For Tap to Pay on Android against Stripe test mode, install «Comandes prova».
2. **Privacy policy:** done (above). If the policy's text ever changes, it's in `apps/customer/src/components/legal/`; the URL stays.
3. **Sign in details, Target audience, Data safety:** done on both apps (30 Nov, above). If review rejects «Comandes» for lack of access, the fix is a reviewer account: a dedicated Google account invited as a member, its password typed by you into Sign in details (never committed).
4. **«Comandes» listing rename:** clear the AI labels, then save the new name and descriptions (Store listing, above).
5. **Production («Comandes»):** Test and release › Production showed «Create new release» on 30 Nov, not gated behind the closed-test rule (12 testers for 14 days) that newer personal accounts get. The release is being prepared from the lead's session (above).

### 7. The Play service account (done 30 Nov)
- **Google Cloud project** `comandes-play` (new), with the **Google Play Android Developer API** enabled.
- **Service account** `comandes-play@comandes-play.iam.gserviceaccount.com`. Its JSON key is `.secrets/play-service-account.json` at the repo root (gitignored, `chmod 600`).
- **On EAS (30 Nov):** the same key is uploaded to EAS and assigned for Play Store submissions to both packages (`eas credentials -p android` › a profile › Google Service Account › Manage your Google Service Account Key for Play Store Submissions › Set up; for the second package, «Choose an existing key»). `eas.json` names no key file, so `eas submit` uses the one on EAS, on a laptop and in the workflows. `submit.preview-play.android` sends to `track: internal`, `submit.production.android` to `track: production`, both `releaseStatus: completed`. Check: expo.dev › Credentials › Android › each package › Service credentials.
- **Play Console › Users and permissions:** the service account, on «Comandes» and «Comandes prova» only, with View app information, Edit and delete draft apps, Release apps to testing tracks, and Manage testing tracks and edit tester lists. No admin, no financial data. While the apps are drafts, that's enough to commit store listing edits (done 30 Nov); once they're published, listing edits through the API also need «Manage store presence», granted on «Comandes Barrakudes» on 4 Dec (without it, `edits:validate` answers 403).
- **Production releases (30 Nov):** on «Comandes Barrakudes» only, it also has **Release to production, exclude devices, and use Play App Signing** (Play Console › Users and permissions › the service account › App permissions › «Comandes Barrakudes» › Manage permissions; Play added the permissions that one depends on, 8 in all). The production workflow and `eas submit --profile production` need it.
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
| Android app «Comandes», `org.barrakudesbegur.comandes` | `1:125571099672:android:ee59b38c1912fbd589e76d` |
| Android app «Comandes prova», `org.barrakudesbegur.comandes.preview` | `1:125571099672:android:e9285db6551ee80f89e76d` |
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
- **Build:** Android `preview-play`, submitted to Play **internal testing** of «Comandes Barrakudes (prova)»; iOS `preview`, submitted to **TestFlight** («Comandes prova», the internal group gets every build).
- One run at a time: a newer push waits, and replaces any run already waiting.
- By hand: `npm run eas -- workflow:run .eas/workflows/prova.yml --ref main`. Add `-F force_build=true` to build even when the fingerprint matches (below).

### `production.yml`: «Comandes Barrakudes», on a tag or by hand
- **When:** a pushed tag `v*`, or by hand, never on a plain push. By hand, always with `--ref` so it runs a commit on GitHub, not your working tree:
  ```sh
  npm run eas -- workflow:run .eas/workflows/production.yml --ref main
  ```
- **First, the guard:** it reads `openEvents` from the public `GET https://comandes.barrakudesbegur.org/v1/health` (how many events are open, from D1). Above 0, or when it can't read it, the run stops there: no update, no build, no submission. It needs no credentials. In an emergency, a manager agrees first, then run it by hand with `-F accept_open_events=<how many are open>` (deploy.md › Emergencies).
- **Android:** an update to channel `production`, or a `production` build submitted to Play's **production** track (Google reviews each one; it reaches phones when the review passes).
- **iOS:** an update for the builds on channel `production` (today the `production-personal` ones, built by hand). No iOS build or submission yet: that waits for the organization Apple account (the TODO in `production.yml`).
- **`force_build`** (both workflows, by hand: `-F force_build=true`): build and submit even when a build with this fingerprint exists. The fingerprint skips the app's name, icons, splash and `google-services.json` on purpose (`fingerprint.config.cjs`), so a change to those reaches phones only through a new build, and this is how to ask for one.

**One-time setup** (all on EAS, nothing in the repo):
- **Done 30 Nov:** the GitHub repo linked, base directory `apps/member`; the Play key on EAS for both packages, and production rights for it on «Comandes Barrakudes» (step 7); `EXPO_PUBLIC_API_ORIGIN` in the `preview` and `production` environments (step 3).
- **Done 30 Nov (second session):** the App Store Connect API key is on EAS for submissions to both `….preview` and `….personal`.

**Until 1 Jan 2027 the workflows can't run** (found 5 Dec): the Expo account's free plan used its 60 CI/CD minutes for December, so every `prova.yml` run since at least 4 Dec 17:12 failed at once, and so did `production.yml`. Publish JavaScript updates from a laptop instead: they use no CI/CD minutes. Check first that the latest builds' fingerprints match (`npm run eas -- build:list --json`, `runtime.version`). Then run `npm run update:preview -- --message "…"` and `npm run update:production -- --message "…"`; the second runs the open-event guard. A change to the native side still builds on Expo's cloud from the laptop: the free plan's build quota is separate from the CI/CD minutes, with 10 iOS and 12 Android builds left for December (`npx eas-cli account:usage`, 5 Dec). Run `npm run eas -- build --profile <profile> --platform <ios|android>`, then submit as in [Releases](#releases). The plan to move builds off Expo after the event: `docs/research/2026-12-05-leaving-expo-services.md`.

### How to ship
- **A JavaScript fix** (screens, texts, logic, assets): merge to `main`. `prova.yml` sends it to the prova apps as an update within minutes. Check it on a prova phone (close the app fully and reopen it), then cut production, below. Nothing to build.
- **A native change** (a new native module or config plugin, an Expo SDK bump, anything in `app.config.ts` that the fingerprint sees): merge to `main`. A name, icon, splash or `google-services.json` change also needs builds, but the fingerprint doesn't see it: run the workflow by hand with `-F force_build=true`. `prova.yml` sees the new fingerprint, builds both platforms and submits them; testers install the new version from Play or TestFlight. Until they do, their old builds get no more updates (the fingerprints differ), so phones never run JavaScript their native side can't carry.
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

npm run eas -- build --profile preview --platform ios --auto-submit --non-interactive   # → TestFlight («Comandes prova»)
npm run eas -- build --profile preview --platform android            # APK: install from the link or QR eas prints
npm run eas -- build --profile preview-play --platform android --auto-submit       # → «Comandes prova», Play internal testing (staging)

npm run eas -- build --profile production --platform android --auto-submit        # → «Comandes», Play production (prefer production.yml: it runs the guard)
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
