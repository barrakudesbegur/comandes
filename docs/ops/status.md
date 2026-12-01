# Where comandes stands

Written on 30 Nov 2026, at the end of the second session (the first one built everything), as the handover to the next one. `docs/plan.md` holds the decisions, and `docs/ops/` the infrastructure, the secrets, the runbook and the rehearsal script.

## Live

| What | Where | State |
|---|---|---|
| API and customer app | comandes.barrakudesbegur.org | Deployed at df6cb65. **«Assaig» was open on production** (30 Nov evening), so this deploy used the guard's override, with the user's approval |
| Member app, web | equip-comandes.barrakudesbegur.org | Deployed at df6cb65, the same way |
| Staging, both | comandes-staging… and equip-comandes-staging… | Deployed at df6cb65, with Stripe in test mode |
| Phones, updates | EAS Update | `production` channel: df6cb65 for Android (runtime `c10c04e8…`) and iOS (`99f275c9…`, the new TestFlight build), published with the override. `preview`: prova.yml's run for df6cb65 was queued on Expo's free tier |
| Android | Play, «Comandes Barrakudes» | Published. «Comandes Barrakudes (prova)» is on internal testing, pointing at staging |
| iPhone, production | TestFlight app «Comandes Barrakudes» (`org.barrakudesbegur.comandes.personal`, personal Apple team), public link https://testflight.apple.com/join/3SDTK6Nu | Build `0.1.0 (2)` (build id `1b787646-4391-4bc1-8d57-b97b9ae42ebe`) is processed, has its «What to Test» in ca, es and en, and is in the external group. **Submitted to Beta App Review on 30 Nov** (`WAITING_FOR_BETA_REVIEW`): the link works once it passes |
| iPhone, production, ad hoc | The same app from Expo, for registered iPhones only (runbook.md › Installing on iPhones from Expo) | Registration link https://expo.dev/register-device/cebff649-cbf1-4153-af3a-b4763f9bf371. Build `0.1.0 (4)` (EAS `34057ead-248c-4d85-86ea-57fda335cbf0`) installs on the **1** iPhone registered so far (an organizer's): https://expo.dev/accounts/barrakudesbegur/projects/comandes/builds/34057ead-248c-4d85-86ea-57fda335cbf0 |
| iPhone, prova | TestFlight app «Comandes Barrakudes (prova)», internal testing only | `0.1.0 (1)`. 18 team invitations still pending (none accepted), to withdraw once the link works |
| CI | EAS Workflows, `apps/member/.eas/workflows/` | Running. Prova's first run sent updates to both platforms; the App Store Connect key is on EAS for both iPhone apps |

- **Secrets set:** both peppers, VAPID, Access, Google Sheets, the Zero Trust token, and Stripe in test mode on staging.
- **Not set:** the Stripe live keys. Card payments in production stay off until the user adds them (`docs/ops/secrets.md`).

## Done on 1 Dec

- **Stripe's Terminal app for an iPhone member:** one member invited to Stripe as Terminal Operator (pending until they accept); both production events have their live Terminal Location (plan.md › 2026-12-01 · Terminal). Apple's Tap to Pay terms accepted by the user with the association's Apple Account. Still to do: the Stripe live keys and webhook, without which those payments never reach their orders.
- **The Tap to Pay on iPhone entitlement, requested from the personal team** for `org.barrakudesbegur.comandes.personal` and `….preview` (mobile.md › 5d has the next steps: development first, then reply to Apple's email for distribution, which TestFlight needs).
- **«Cobrar amb l'app de Stripe» in the member app (plan.md › 2026-12-01 · W6):** where Tap to Pay can't be used, the charge sheet sends the order and shows the amount and the note big, and opens Stripe's app through its store page (Stripe offers no link that fills it in). JS only, so it ships as an EAS Update; not published yet. It shows only with Stripe on, so not on production until the live keys. Open: a sale «Ara» has no number, so it can't be charged this way.

- **Production takes live cards (1 Dec):** the live restricted and publishable keys, the live webhook (six events, all delivered so far), the live payment-method configuration, and `TAP_TO_PAY_PLATFORMS` `android,ios`. Tap to Pay PaymentIntents use `allowed_payment_method_types` (Stripe's endive version refuses `payment_method_types`).
- **Filming Apple's review videos (1 Dec, mobile.md › 5d, tap-to-pay-iphone-review.md):** a development build installed by cable on a friend's registered iPhone (iOS 18.6.2: Apple warns it needs updating by 19 Jan 2027). Video 1 (New User) is done; videos 2 + 3 were partly filmed. The user keeps the files in the gitignored `temp/`: **don't submit them**, the user does. Fixed on the way: the server address in local builds, the announcement as an in-app layer, the SDK losing or re-finding the reader, the charge sheet that couldn't close, errors in Catalan from codes.
  - **«Assaig» was reopened on production for filming** (it had been closed at 01:18 UTC): close it again when filming is over. Deploys while it's open need `COMANDES_DEPLOY_DURING_EVENT=assaig-2026`.
  - **The one real test payment** (53,00 € on «Assaig», 16:22 Spanish time) was refunded by the user in Comandes.
  - **Next (2 Dec):** the inline Tap to Pay button is done (704579d, 779b03f), and the development build with every fix is **already compiled** at `apps/member/ios/build/dd/Build/Products/Release-iphoneos/Comandes.app` (gitignored, on the user's Mac; signed for the registered test iPhone). When the friend plugs his iPhone in and taps «Trust»: `xcrun devicectl list devices` for its UDID, then per take `xcrun devicectl device uninstall app --device <UDID> org.barrakudesbegur.comandes.personal` and `xcrun devicectl device install app --device <UDID> <that .app>`. The session stays signed in (the Keychain survives a reinstall); sign out in «Jo» before deleting the app for good. Film videos 2 + 3 again (the script: tap-to-pay-iphone-review.md › The videos; the wireframes page and Apple's Catalan toolkit copy are in the gitignored `temp/apple/`). Then the Continental Europe uploader and the reply to Apple (Case-ID 23842431); the user submits.
  - **Before re-filming, fix two things the first videos showed** (reviewed frame by frame on 1 Dec; the 53 € test payment is refunded). **Both done in the evening** (location in the setup with «Abans de començar»; Catalan declared in iPhone Tap to Pay builds), checked by typecheck, tests and an `xcodebuild` of the module in a scratch clone, not yet on a phone. The development build must be **rebuilt** before filming: the compiled one predates them.
    1. **Location is asked mid-checkout:** iOS's «Allow "Comandes" to use your location?» appeared right after the PIN, while «Processant el pagament…» (`temp/vid2.MOV` at 0:51; the Stripe SDK asks on its first charge). Apple's guide: permissions "must" be requested "well in advance of the checkout flow", after a pre-alert screen. Request when-in-use location during the Tap to Pay setup (the announcement's call to action and «Jo» › «Tap to Pay a l’iPhone» › «Activar»), with a short explanation first. iOS only: add a `requestLocation` function to the local module `apps/member/modules/tap-to-pay-education` (CLLocationManager), not expo-location, which would change Android's fingerprint.
    2. **Apple's screens aren't in Catalan:** the payment and PIN screens showed in English, the «How to Tap» tutorial in German (the phone's language). Apple's guide: "set the correct language in Xcode for your app for the Tap to Pay on iPhone screens to be properly localized". Declare Catalan (`CFBundleDevelopmentRegion` `ca`, `CFBundleLocalizations` `["ca"]`) through the Tap to Pay-only config plugin, so only iPhone Tap to Pay builds change.
    - Then re-film all three: video 1 to show the location question in the setup, and videos 2 + 3 in one take (cart, options, button, payment with PIN, «Rebut»; the timeout shot is an optional extra, the exit-the-app notification isn't needed on video).
  - **Open, smaller:** a help link from Tap to Pay errors the member can't fix (HIG, tap-to-pay-iphone-review.md › Checked against Apple's HIG).
- **Production release pending the user (1 Dec evening):** production runs API 4e19cc5 and member web 2a89b89; staging is at HEAD. The release (`npm run deploy:production`, then `deploy:member-web:production`, then production.yml) needs either the user's OK for `COMANDES_DEPLOY_DURING_EVENT=assaig-2026` (another session's permission check refused it) or «Assaig» closed after filming. The staging member-web deploy waits until no iPhone build is running (its `expo export --clear` clears Metro's cache).
- **The production phones haven't taken updates since 60516f6** (the Apple-assets config plugin changed every build's fingerprint, not only Tap to Pay builds): Android gets a new Play build with the release; the iPhones on TestFlight (`0.1.0 (2)`) and the ad hoc build need a new `production-personal` (TestFlight) and/or `production-personal-adhoc` build (mobile.md › 5b, 5c). Nobody has taken it yet.
  - **Checked against Apple's full guide (1 Dec evening):** the guide v1.8, its `.numbers` checklist and Stripe's guide (all in `temp/apple/`) against the app: nothing blocking. «Cobrar amb l'app de Stripe» no longer uses Apple's symbol on iPhone, and the warming button says «Encara no està a punt». tap-to-pay-iphone-review.md now has the guide's real items, the checklist's answers (› Filling Apple's checklist), and, for the videos: a short **onboarding clip (0)** to film apart, **removing the merchant in Apple Business Connect and waiting 15 minutes** to show the terms again, and **uninstalling Stripe's Terminal app** from the recording iPhone so the setup progress shows. The launch email waits for the publishing entitlement.
  - **Release state (1 Dec, 19:20):** staging's API is at HEAD (`5a7e315`'s API, version `8f219117`); staging's member web build is not redeployed yet (it waited for the iPhone rebuild: `npm run deploy:member-web:staging`). **Production is not released:** the API is still at `4e19cc5` and the member web build at `2a89b89`, because «Assaig» is open and overriding the guard needs the user's word. Once it's closed (or the user approves `COMANDES_DEPLOY_DURING_EVENT=assaig-2026`): `npm run deploy:production`, `npm run deploy:member-web:production`, then the phones through `production.yml`. **No production phone takes updates now:** their builds (Android `c10c04e8…`, iPhone `99f275c9…`) predate 1 Dec's native changes (HEAD is Android `73f0a584…`, iPhone `d5003041…`), so `production.yml` will build Android and submit it to Play production, and the iPhones need a new `production-personal` or ad hoc build.

## Done in the second session

- **iPhones (plan.md › 2026-11-30 · iPhone):** production has its own TestFlight app, «Comandes Barrakudes», apart from prova, so a phone never mixes staging and production builds. It has an external group «Membres Barrakudes» with a public link, test information in Catalan, Spanish and English, and review notes answered like Play's. docs/ops/mobile.md › 5b has every id.
- **The member picker (plan.md › 2026-11-30 · people):** wherever a person is added («Fer responsable» and «Convidar algú» in «Persones», «Algú altre» in assigned tables, the admin's «Afegir un membre» and invitations). It shows everyone comandes knows, with photos, searched on the phone without accents, plus «Convidar …» for a new email. `GET /events/{eventId}/known-members` serves it to managers and admins. An invitation for someone already known takes effect at once. Checked in the browser against the local API.
- **The sticker crossfade** on the product sheet (customer app and member app), asked by the user through quina's session. quina's next session changes quina's player.
- **The tablet mode offer (plan.md › 2026-11-30 · tablet mode):** on a wide screen, a manager signed in on their own device gets a banner in «Nova» («Activar», «Ara no»); «Ara no» is remembered on the device and points to the new «Més › Mode tauleta». Checked in the browser.
- docs/ops/infra.md and production.md now say Tap to Pay is on for Android in the Workers.

## First tasks for the next session

1. **iPhones now, through Expo (the user's priority at the end of the second session).** Members register with the link above, then install from a build that includes their phone. When more have registered: `cd ~/.config/comandes/tools && node eas-gql.mjs 'query { account { byName(accountName: "barrakudesbegur") { appleDevicesPaginated(first: 100) { edges { node { createdAt deviceClass } } } } } }'` counts them, then `node adhoc.mjs` and the `production-personal-adhoc` build (runbook.md and mobile.md › 5c), and give the user the new build link for the group. `asc.mjs` and `eas-gql.mjs` in that folder are small helpers for Apple's and Expo's APIs (they never print UDIDs). The App Store Connect API key alone can't do this without the script: eas-cli refuses to make ad hoc credentials without a terminal.
   - Open questions from the user: should the 18 Apple team invitations be re-sent with access to the production app as well (internal TestFlight, no review)? They expire on 3 Dec; Apple's emails didn't reach some members.
2. **Beta App Review for the public link** (submitted 30 Nov, with the full review contact; usually a day, slower 18–25 Dec). Check it with the App Store Connect API (`GET /v1/builds/1b787646-4391-4bc1-8d57-b97b9ae42ebe/buildBetaDetail` › `externalBuildState`; the key and how to sign a request are in `~/.config/comandes/invite-testers.mjs`), or in App Store Connect › TestFlight.
   - **Approved** (`IN_BETA_TESTING`): share https://testflight.apple.com/join/3SDTK6Nu in the group chat, then `node ~/.config/comandes/invite-testers.mjs --withdraw` withdraws the 18 team invitations to prova.
   - **Rejected** for lack of a demo account: make a reviewer account (a dedicated Google account invited as an external member), and the user types its password into TestFlight › Test Information › Sign-in information (never in git); then submit again.
3. **Check that «Assaig» being open on production is meant** (it was open on 30 Nov in the evening, though the first session left both events as drafts). While it is, every production deploy and phone update needs the guard's override.
4. **Tell quina** (session `Quina app support comandes`, which had closed): the crossfade is done in comandes; nothing changed in quina's contract subset (`members.read` is a new action, but quina sees actions only as strings). And production's «Assaig» is open (below, «What quina needs» › 3), if that was meant.

Not this session's: quina's session asked comandes for the real Quina venue map, sized landmarks, new landmark icons, a public read of the map and a `venue.updated` stream event. The user said this session isn't in charge of the venue map, so nothing was done and quina's session was told so.

Still to check, from the first session:
- **The director's manager role** was written straight into D1, and each event's room caches the manager list. Edit both production events once in the app (save the venue address or a start time) to re-sync them, then check that she has manager rights there. The venue address was written the same way, so check it too.

## Next

1. Re-sync both production events (above).
2. Tell quina the new menu ids and the give-away enum values it will see.
3. Real devices: Tap to Pay on an unrooted Android phone with the Play build (Stripe refuses rooted phones), and «Comandes Barrakudes» from the TestFlight link on an iPhone.
4. The 22 Dec rehearsal, following `docs/ops/rehearsal.md`, then the night, following `docs/ops/runbook.md`.

## Waiting on the user

- The Stripe **live** restricted key and the publishable key (`docs/ops/secrets.md`), then the live webhook and the live payment-method configuration.
- Apple's answer to the Tap to Pay entitlement request (sent 1 Dec from the personal team; mobile.md › 5d), then the reply asking for distribution. Apple's organization account, for the app's own bundle id later.
- The organizers' answers: Red Bull alone at 2,00 € but +1,00 € in a combinat? Vermut? Any more spirits? The Nutella bikini at 3,50 €?
- Real prices confirmed, the venue map drawn, and the members invited.

## What quina needs from comandes

quina's ordering app is live in production, switched off until an event is linked in quina's Admin. It was verified on staging's «prova»: pay at handover, card 4242 with 3-D Secure, refunds, and the quick picks. Both environments' keys are set on quina's cloud. Tell the quina session (`Quina app support comandes`):
1. when production card payments are on, meaning the live Stripe keys and the live `pmc_`, before 22 Dec;
2. before adding any enum value or union member in quina's subset (`x-comandes-quina` operations), as agreed;
3. when production's «Assaig» and «Quina Musical» are opened. quina links them from Admin, after re-reading `.secrets/quina-production.json` for the ids.
