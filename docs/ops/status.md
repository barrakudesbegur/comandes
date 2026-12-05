# Where comandes stands

Written on 30 Nov 2026, at the end of the second session, and updated since (latest: 4 Dec afternoon) (the first one built everything), as the handover to the next one. `docs/plan.md` holds the decisions, and `docs/ops/` the infrastructure, the secrets, the runbook and the rehearsal script.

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

## Done: hotfixes reach every phone (5 Dec)

The user's rule: a hotfix during the event must reach every phone as soon as possible, without anyone refreshing. quina found phones keeping the old Xarrup.
- **Illustrations are content-addressed** (35e198e): `<name>.<12 hex of SHA-256>.<ext>`, served `immutable`; legacy keys `no-cache`. A new drawing is a product save, which reaches open menus live.
- **comandes' customer app updates itself** (8fb7082): `/version.json`, reloads at a safe moment.
- **`menu.category_updated`** (9aa17bc): a category's icon or name reaches open phones live too.
- **Staging:** all of it is live (API 03d9ce9d, member web c1b2ab99), and the seed moved the menus to hashed keys. quina-musical-19 has the shapes and the diff.
- **Production (5 Dec):**
  - **Deployed:** the API (0411520d) and member web (57d9a4de). The user moved their `/permissions` rules to `.claude/settings.local.json` (ignored), so the tree is clean.
  - **Phones:** the EAS workflow can't run, because the free plan's CI/CD minutes are spent until 1 Jan (mobile.md). The member app update was published from the laptop instead: `update:preview` (f7337d75 iOS, plus Android), and `update:production` (0c8be2d6 iOS, 9c636814 Android), with runtimes matching the installed builds.
  - **Menus moved:** `production-data.ts` ran with the user's sign-in (5 Dec). It uploaded 60 files and updated 14 products and 1 category. «Quina Musical» (draft) has all 45 drawing URLs hashed, and Xarrup is `product-xarrup.120ece3673d7.svg`, `immutable`. The closed «Assaig» keeps legacy URLs, served `no-cache`. quina-musical-19 knows it's live.
- **Customer first-load JS:** 119,9 of 120 KB. Next: lazy legal pages (about 114,6 KB), after a router focus fix.

## In progress: off Expo's cloud (from 5 Dec)

The user asked for the definitive plan with nothing put off for time, and approved it: `docs/plan-expo-cloud.md`, ADR 0016. Research: `docs/research/2026-12-05-leaving-expo-services.md` and `docs/research/2026-12-05-expo/`. Ops: `docs/ops/mobile.md` (rewritten), deploy.md, runbook.md, rehearsal.md (drills 11–13), secrets.md, infra.md.

- **Built and committed (5 Dec):** X0 4e603ee; X1/X3/X5 9fc9462; X4 7af2e81; X6 3cc7442; X2 a9d015a. `npm run check` green: 1,808 tests.
  - `apps/updates`: deployed on comandes-updates-staging and comandes-updates (EU R2 and D1); `PUBLISH_TOKEN` set by the user.
  - API: direct APNs/FCM push, `PUSH_SENDER=direct` on staging (deployed e757beb3 with migration 0010), `expo` on production until the staging device checklist. `APNS_PRIVATE_KEY` and `FCM_SERVICE_ACCOUNT` set on both by the user.
  - Gate 1 passed: a Durable Object alarm reaches APNs over HTTP/2.
  - Gate 2 passed: `LEGACY_EAS=1` reproduces the four installed runtimes (iOS `6db7a362…`, Android `73f0a584…`).
  - Signing material downloaded from Expo into `.secrets/`; update keys in `.secrets/updates/`. Backed up by the user to Proton Pass on 5 Dec (4 entries: both update keys, the Android keystores, the iOS distribution certificate).
- **Prova on our pipeline (5 Dec):** iOS `0.1.0 (487453)` on TestFlight internal (runtime `dda1837e…`), Android `487465` on Play internal (runtime `5050290c…`), both tagged `native/preview/…`, embedded bundles recorded. Gate 4 passed (Apple and Google accepted our signing).
- **Gate 5, updates (5 Dec):** an Android emulator (signed release APK) and an iPhone Simulator (Release build) on the prova runtimes each verified the signature («Manifest code signing signature verified successfully»), downloaded our update and applied it by themselves: 38 s from publish to running on Android, about a minute on iOS. An update older than the build's own bundle is ignored, as the protocol says. Still to do on a device: push (needs a signed-in member) and a real JS change shipped as a patch.
- **Production (5 Dec):** API 1aefeb7c (migration 0010; `PUSH_SENDER` still `expo`) and member web deployed, no event open.
  - iPhone `0.1.0 (487508)` (`.personal`, runtime `42abdd1d…`) uploaded, in «Membres Barrakudes», **submitted for Beta App Review**.
  - Android `487518` (runtime `ed036208…`) **on Play's production track, in review**. mapping.txt (179 MB) accepted.
  - Both tagged `native/production/…`; embedded bundles recorded on comandes-updates.
  - `update:production` published: our server (iOS and Android, 0.3 KiB patches from the embedded bundles) and EAS for today's builds (iOS `6db7a362…` 01a24669, Android `73f0a584…` 01a2466a). Old builds now check every minute and register their own push token.
  - **Once both stores approve:** `npm run update:production -- --announce-new-build --message "…"` (old builds then show «Instal·la la versió nova de l'app»), tell the members (draft in the conversation of 5 Dec), and move the organizer from the ad hoc build to the TestFlight link.
- **Next:**
  1. Push on a device: staging is `direct`; a member signs in on the prova build (or the borrowed iPhone), then the checklist in rehearsal.md › 12.
- **GitHub Actions live (5 Dec):** the user ran `scripts/github-secrets.sh` (environments `member-prova`, `member-release` with the user as reviewer). main pushed at ccdb182: member-prova found both prova builds and published a signed update with 0.3 KiB patches from CI (no `EXPO_TOKEN`, so no legacy EAS publish from CI: old prova builds get updates only from the laptop). The run's log has no holder name and no issuer id.
  2. `! scripts/github-secrets.sh` (the user), then push main: CI prova takes over.
  3. Production builds (TestFlight external «Membres Barrakudes», Play production), `PUSH_SENDER=direct` on production, the JS update through both servers.
  4. Borrowed-iPhone session; members install; `--announce-new-build` once the stores approve.
  5. The cut on Mon 28 Dec (plan › The cut).
- **Waiting on the user:** delete the two unused non-EU D1s `comandes-updates-staging` and `comandes-updates` (asked 5 Dec).

## In progress: Paycomet for online payments (from 5 Dec)

The user approved Paycomet (through Banco Sabadell) as a second online provider, chosen per event, with Stripe kept. The plan, owner and milestones: `docs/plan-paycomet.md`; the research: `docs/research/2026-12-04-stripe-vs-sumup-fees.md`. Waiting on Sabadell for a sandbox and a production terminal.

- **P0–P5 so far (5 Dec), pushed (38a1317):**
  - **Commits:** P0 9adfbee (contract, domain, ADR 0015); 9b0148d (member app, docs); 5155eb2 (customer app); 4ac2a48 (API).
  - **Review:** `/code-review` found six issues: five bugs and a rule break in the mock. All were real and are fixed with tests (ae3eed7 API, a73387c cart and mock). `npm run check` is green: 1,544 tests.
  - **Decisions:** plan.md › Decisions log, 5 Dec.
- **Staging deployed (5 Dec):** the API (version 194d4fed, migration 0009 applied) and the member web build (a736f061). PAYCOMET is off there until Sabadell's sandbox terminal: «assaig» shows `stripe` and no `paycomet`. quina-musical-19 has the openapi diff (a36df6a → a73387c).
- **Production deployed (5 Dec, the user's go-ahead):** the API (e8cf5430, migration 0009 applied) and the member web build (65697567). The guard found no open event. PAYCOMET is off there (no secrets): «quina-2026» shows `stripe` and no `paycomet`. No phone update was published: the phones' member app reads the new fields leniently, and the switch is only needed once PAYCOMET's production terminal exists.
- **Next:** Sabadell's sandbox terminal (the user). Then set staging's four secrets (secrets.md), the panel's notification URL and the form CSS, run the sandbox checklist (plan-paycomet.md › "To check in the sandbox"), and the switch drill.
- **To try it before Sabadell's sandbox:** the API's local fake PAYCOMET page (`PAYCOMET_API_TOKEN=fake`, `PUBLIC_ORIGIN=https://localhost:8787`, `wrangler dev --local-protocol https`; docs/ops/secrets.md), or the customer app's mock (`npm run dev:mock -w @comandes/customer`, `/quina-2026?mock=paycomet`).
- **quina (P6):** built by `quina-musical-19`, quina's ordering session, as the user chose. It starts with the user's design pass, once it's free of the 4 Dec batch. `quina-musical-ce` sent it our wire shape and our answers (5 Dec). Nothing in quina parses our responses strictly, so our deploys don't wait for it. Send the openapi diff to `quina-musical-19` after the staging push. If it isn't listed, tell the user.

## Done on 4 Dec, afternoon (ca85eca)

Four asks from the user through quina's session (`quina-musical-19`), decided by comandes (plan.md › Decisions log, 4 Dec, tags `legal`, `customer, member`, `illustrations`, `names`):
- **Legal texts through the API:** `GET /v1/events/{eventId}/legal` (`getLegalTexts`, in quina's subset) serves «Qui ven» and «Privadesa» as structured blocks, from `packages/domain/src/legal.ts`; the customer app's pages render the same blocks (`LegalDocument.svelte`). quina has the shape and the openapi diff (bd23ec2 → 64e6ac4, additive).
- **The no-under-18 sign** (a circle, «18», a red stroke upper-left to lower-right) replaces every «+18» mark in the customer and member apps; token `ageSign`, reference `design/icons/sign-18.svg`. Members keep «Si dubtes, demana el DNI».
- **Xarrup:** the classic shot glass the user picked (quina's concept a) for the product and its five spirits; the Jägerbomb's shot in the same glass, solid green. Uploaded straight to both R2 buckets with `wrangler r2 object put … --jurisdiction eu` (checked by hash).
- **Combinations without «amb»:** «Vodka llimona», «Vodka Red Bull», «Jäger Red Bull». Staging seed rerun (both menus read them, ids kept). Production too: `production-data.ts` run with the user's sign-in on 4 Dec («Quina Musical» reads the new names, combination ids kept; the closed «Assaig» keeps the old ones, as history).
- **No subline on Clara or «Palitos, fuet i formatge»** (7eb5906): staging seed rerun, production through `production-data.ts` with the user's sign-in; both «Quina Musical» menus checked.
- **Apple Pay / Google Pay in quina (checked, nothing to fix in comandes):** both `pmc_` have card, Apple Pay and Google Pay on, and `quina.barrakudesbegur.org` is active for both wallets in test and live. quina's production Game links to staging (test mode), where the account's **Default** configuration has Google Pay off: if quina's Elements omit `paymentMethodConfiguration`, Google Pay hides in test mode only. quina is checking its side; the Default configuration is quina's, left alone.

- **Production test event «Prova producció»** (`prova-produccio`, `evt_01m90tcnzcp0e37yy9abdj190v`): a throwaway copy of «Quina Musical» opened on 4 Dec for the user's wallet check through quina, **closed the same evening** (no orders, cash 0,00 €). The real «Quina Musical» stays a draft. quina re-links its production Game to staging after asking the user (`quina-musical-19`).
- **Apple Pay and Google Pay now show at checkout** (a6d46b3, staging and production, checked in Chrome on both): the page's Permissions-Policy `payment=(self "https://js.stripe.com")` blocked the wallets' nested frames, and the Express Checkout `layout` with `maxRows` plus `overflow: 'never'` never got ready; wallets are now `always`, not `auto`. quina's own cause was the same `auto` (no Permissions-Policy, CSP or `layout` there); fixed in quina 9a062882, live with its next cloud deploy.

Released: staging and production API + customer app, member web, and EAS updates on `preview` and **`production`**. Apple approved `0.1.0 (5)` for external testing (`BETA_APPROVED`), so the production channel now gets updates: the TestFlight iPhones (runtime `6db7a362…`) and Android production build 5 (`73f0a584…`) take them.
- **Waiting on the user:** share https://testflight.apple.com/join/3SDTK6Nu in the group chat, then `node ~/.config/comandes/invite-testers.mjs --withdraw` withdraws the 18 team invitations to prova.

## Done on 4 Dec (18b3e12)

Three more asks from the user through quina's session, decided by comandes (plan.md › Decisions log, 4 Dec):
- **Begudes, Menjar, Cartrons:** the menu's three categories, cards last; a product may carry its own colour (`tone`), so drinks keep theirs; category edits reach events that aren't closed.
- **Cards off sale to customers only:** `availability.audience: 'customers'`; members keep selling at the current price and label («Clients: Durant la quina»); managers have «Aturar la venda».
- **A pickup carries where the customer is, and members can bring it** (ADR 0014): «Portar-la» turns it into a delivery with `fromPickup` (`order.handover_changed`); pickups waiting 5 minutes are listed for members; customers read «Te la portem» or «No t'hem vist».

quina runs on 18b3e12 since 4 Dec (quina 341d2fb5, cloud 2b1370c0). During a round its cloud sets a card off sale with `audience: 'customers'` while a later round of that type remains, and off sale to everyone (members too) during and after the type's last round, the user's rule.

Released at 18b3e12, with migration 0008: staging API (`a5829adb`, seed rerun), member web and the `preview` EAS Update; production API (`b2f43d55`) and member web (`30f04034`); `production-data.ts` run with the user's sign-in («Quina Musical»: 3 categories, card ids kept; the closed «Assaig» untouched). quina has the openapi diff. The `production` EAS Update still waits for Beta App Review.

## Done on 3 Dec, evening (6aebd48)

Asked by the user through quina's session (`quina-musical-3d`), and quina's three suggestions, each checked online first (plan.md › Decisions log, 3 Dec, tags `names`, `handover`, `webhooks`, `menu`, `customer`, `member`):
- **Line names** (ADR 0011): every pick reads in one line with its plural («2 Estrelles», «Bikini de pernil», «Combinat de rom» + «Fanta Taronja»). Set in the catalog editor («Dibuixos i noms»), seeded for the real menu, snapshotted on lines.
- **Members take lines** (ADR 0012): a per-line `taken` mark; only what a member carries reads «De camí».
- **Webhooks say what changed:** `data.change = { type, lineIds }`; receivers fetch the order (docs/api/webhooks.md rewritten).
- **Price labels** (ADR 0013): the card stays one entry, repriced, with a label («Des de la Quina 3») set in the same PATCH; carts follow in place.
- **Catalog edits reach open events:** saving a product updates its entries at every event that isn't closed, ids kept (`menu.followCatalog`).
- **No DNI wording for customers:** the +18 mark only; members read «+18 · Si dubtes, demana el DNI».

Released:
- staging API + customer (`f516a636`, migration 0007 applied, seed rerun: line names live), staging member web (`a398b078`), the `preview` EAS Update;
- production API + customer (`fbe313f2`, migration 0007 applied) and member web (`9b5de773`), deployed by Claude once the user allowed it;
- `production-data.ts` run with the user's sign-in: «Quina Musical» (draft) has the line names with every id kept, card ids included. It also remade 12 entries of the closed «Assaig» (new ids; orders and reports read their snapshots); the loader now leaves closed events alone (986354e).

quina runs on 6aebd48 since 3 Dec, 9:52 pm (quina main 97481f99, cloud abbe9dec). Its cloud sends `priceLabel` «Des de la Quina N» with prices and availability at each round change, to the environment its Game links to (today staging's «Quina Musical (prova)»). Verified on 4 Dec with the user on staging: a real order (Estrella + Bikini de pernil, delivery to E5) handed over in parts from the member web, with quina's player updating live at each step. That test order 6 on «Quina Musical (prova)» is handed over but not charged (6 €); left as is. **Still to do:** once Apple passes `0.1.0 (5)` (still `WAITING_FOR_BETA_REVIEW` on 3 Dec evening), `npm run update:production -- --message "…"`.

## Done on 3 Dec

The user tried the app and sent five issues; five agents fixed them in 67a3378 (plan.md › Decisions log, tags `handover`, `multidevice`, `sheets`, `nav`, `nova-grid`):
- **Orders handed over in parts** (ADR 0010): the tray's lines at placing («Ja li dones ara» in the checkout), the rest when ready («Què li dones?»); «Llest»/«Desfer» per station from any device; «Rebutjar»; the order detail opens over the bar view.
- **No device required:** the bar view on any phone (Perfil › Barra), «Venda» from a phone does the bar's own lines at once (`atStationId`), the customers switch and «Menú» in the bar; managers, tables, blocked customers, devices and metrics now live; resume after sleep in ~3 s; 11 race tests.
- **Navigation:** three tabs (Comandes, «+», Per portar); Jo + Més are the profile, behind the member's photo; an icon connection badge; every screen has a header back that names where it goes. Android predictive back stays **off** (react-native-screens 4.30 has no predictive animation, and with the flag on, Android 15–16 skips JS back handling): `app.config.ts` says why.
- **Sheets:** drag down from anywhere, steps with back (button, Android back, Esc, iOS edge swipe), a cancelled confirmed close («Seguir cobrant») springs back open.
- **Nova:** «Només dibuixos», four columns of illustrations, remembered per device.

Released: staging API + customer (`ff2a4132`), staging member web (`80a08369`), the `preview` EAS Update (iOS `5ea4a04b…`, Android `1bb0c8da…`), and production's API + customer (`752676e2`) and member web (`45da8c91`), deployed by the user at 1cf646e (`--allow-dirty`, for another session's untracked research note). **The `production` EAS Update waits** for Apple's Beta App Review of `0.1.0 (5)` (still `WAITING_FOR_BETA_REVIEW` on 3 Dec), so the reviewed app doesn't change under the reviewer; then `npm run update:production -- --message "…"`.
- **quina:** additive only (line `readyAt`/`handedOver`, input `handOverNow`, `{ lineIds }` bodies on member routes), plus a new log type `order.lines_handed_over` in `EVENT_LOG_ENTRY_TYPES` (members' `history` and `LiveChange`). Told quina's session (`quina-musical-74`) on 3 Dec, and asked it to build the player's side with the best flows it finds online; its suggestions for comandes get checked against our own research before any is applied.
- **To try on real phones:** the gestures listed in the session's summary (sheet drag with scroll, Android back inside «Cobrar ara», iOS edge swipe in sheets and screens), the bar view on a 320–390 pt phone, reconnecting after the background.

## Done on 1 Dec

- **Stripe's Terminal app for an iPhone member:** one member invited to Stripe as Terminal Operator (pending until they accept); both production events have their live Terminal Location (plan.md › 2026-12-01 · Terminal). Apple's Tap to Pay terms accepted by the user with the association's Apple Account. Still to do: the Stripe live keys and webhook, without which those payments never reach their orders.
- **The Tap to Pay on iPhone entitlement, requested from the personal team** for `org.barrakudesbegur.comandes.personal` and `….preview` (mobile.md › 5d has the next steps: development first, then reply to Apple's email for distribution, which TestFlight needs).
- **«Cobrar amb l'app de Stripe» in the member app (plan.md › 2026-12-01 · W6):** where Tap to Pay can't be used, the charge sheet sends the order and shows the amount and the note big, and opens Stripe's app through its store page (Stripe offers no link that fills it in). JS only, so it ships as an EAS Update; not published yet. It shows only with Stripe on, so not on production until the live keys. Open: a sale «Ara» has no number, so it can't be charged this way.

- **Production takes live cards (1 Dec):** the live restricted and publishable keys, the live webhook (six events, all delivered so far), the live payment-method configuration, and `TAP_TO_PAY_PLATFORMS` `android,ios`. Tap to Pay PaymentIntents use `allowed_payment_method_types` (Stripe's endive version refuses `payment_method_types`).
- **Submitted to Apple, 2 Dec evening:** the three videos (take 1; take 2 whole; take 2 cut from the products to «Cobrat») and the checklist went through the Continental Europe uploader (files in the gitignored `temp/upload 2 Dec/`), and the user replied to Apple's email to reopen Case-ID 23842431. Member web is live on staging and production at 962740a. Waiting for Apple. If Apple asks for the progress bar or the button before the terms, film take 3 (below); its staging build is ready. The 53 € test payment was refunded by the user (51,22 €, so Stripe's balance stays at 0), and «Assaig» is closed again on production.
- **Filming, 2 Dec evening:** three takes, one real payment, no unlinking (tap-to-pay-iphone-review.md › The videos; the storyboard artifact "Tap to Pay video shoot").
  - **Filmed** (in the gitignored `temp/`): take 1 = `IMG_0252.MOV` (New User; Apple's How to Tap shows in German because of the friend's phone language, which stays as it is; Apple configured the phone during sign-in, so no progress bar). Take 2 = `IMG_0253.MOV` (Existing User + the checkout, 53 € with PIN, live mode, partly refunded by the user: 51,22 €); it shows ~8 s of «s'està preparant» because the press came before the prepared intent was ready and the app dropped it (Stripe shows it cancelled 1 s after creation). A fix (wait for the in-flight preparation) was in progress at the end of the session: check it landed and passes.
  - **Left:** take 3 on the staging build (`scratchpad` `build-staging.sh`: staging API + `EXPO_PUBLIC_TAP_TO_PAY_TEST_UPDATE=1`, Stripe's sandbox `testReaderUpdate` so the 3.9.1 progress bar shows). **Install it clean** (uninstall first): installed over the live build it reopened the live event id against staging and failed (`IMG_0254.MOV`). Comandes is currently **uninstalled** on the friend's iPhone. Then maybe re-film the checkout with the 5.6 fix (a second payment over 50 €, the user's call). Then cut: video 2 = take 2 + take 3, video 3 = take 2 from adding products to «Cobrat»; crop and mute.
  - **Checklist:** filled in `temp/apple/Comandes - App Review Requirements Checklist 1_8.numbers`, corrected after four independent reviews. Add after filming: the How to Tap language note, the 3.9.1 progress shown via Stripe's sandbox test update in video 2, the measured 5.6 timing. Upload form: Continental Europe (link in the private memory, not here); the user submits, then reopens Case-ID 23842431.
  - **App changes today, uncommitted:** permissions always behind our pre-alerts (no notification ask at sign-in on Tap to Pay iPhones), the setup waits for How to Tap before «Tot a punt», progress on every setup step, the 5.7 initializing panel, no spinner on the button, the long name, the 5.6 prepared-intent fixes, How to Tap in its own layer (the iOS 18.6.2 freeze), the iOS-update message, the sandbox test update switch. `npm run check -w @comandes/member` passed at each step.
- **Filming Apple's review videos (1 Dec, mobile.md › 5d, tap-to-pay-iphone-review.md):** a development build installed by cable on a friend's registered iPhone (iOS 18.6.2: Apple warns it needs updating by 19 Jan 2027). Video 1 (New User) is done; videos 2 + 3 were partly filmed. The user keeps the files in the gitignored `temp/`: **don't submit them**, the user does. Fixed on the way: the server address in local builds, the announcement as an in-app layer, the SDK losing or re-finding the reader, the charge sheet that couldn't close, errors in Catalan from codes.
  - **«Assaig»** was reopened on production for filming and closed again by the user on 2 Dec evening.
  - **The one real test payment** (53,00 € on «Assaig», 16:22 Spanish time) was refunded by the user in Comandes.
  - **Next (2 Dec):** the inline Tap to Pay button is done (704579d, 779b03f), and the development build with every fix is **already compiled** at `apps/member/ios/build/dd/Build/Products/Release-iphoneos/Comandes.app` (gitignored, on the user's Mac; signed for the registered test iPhone). When the friend plugs his iPhone in and taps «Trust»: `xcrun devicectl list devices` for its UDID, then per take `xcrun devicectl device uninstall app --device <UDID> org.barrakudesbegur.comandes.personal` and `xcrun devicectl device install app --device <UDID> <that .app>`. The session stays signed in (the Keychain survives a reinstall); sign out in «Jo» before deleting the app for good. Film the three videos again (the script: tap-to-pay-iphone-review.md › The videos; the wireframes page and Apple's Catalan toolkit copy are in the gitignored `temp/apple/`). Then the Continental Europe uploader and the reply to Apple (Case-ID 23842431); the user submits. **Decided 1 Dec:** nothing is sent until the re-filmed set exists, then one upload (the three videos, cropped to the phone and silent as `temp/Apple 1–3 …mp4` were, plus the checklist) and one email; the first takes stay unsent (the location question after the PIN).
  - **Before re-filming, fix two things the first videos showed** (reviewed frame by frame on 1 Dec; the 53 € test payment is refunded). **Both done in the evening** (location in the setup with «Abans de començar»; Catalan declared in iPhone Tap to Pay builds), checked by typecheck, tests and an `xcodebuild` of the module in a scratch clone, not yet on a phone. The development build must be **rebuilt** before filming: the compiled one predates them.
    1. **Location is asked mid-checkout:** iOS's «Allow "Comandes" to use your location?» appeared right after the PIN, while «Processant el pagament…» (`temp/vid2.MOV` at 0:51; the Stripe SDK asks on its first charge). Apple's guide: permissions "must" be requested "well in advance of the checkout flow", after a pre-alert screen. Request when-in-use location during the Tap to Pay setup (the announcement's call to action and «Jo» › «Tap to Pay a l’iPhone» › «Activar»), with a short explanation first. iOS only: add a `requestLocation` function to the local module `apps/member/modules/tap-to-pay-education` (CLLocationManager), not expo-location, which would change Android's fingerprint.
    2. **Apple's screens aren't in Catalan:** the payment and PIN screens showed in English, the «How to Tap» tutorial in German (the phone's language). Apple's guide: "set the correct language in Xcode for your app for the Tap to Pay on iPhone screens to be properly localized". Declare Catalan (`CFBundleDevelopmentRegion` `ca`, `CFBundleLocalizations` `["ca"]`) through the Tap to Pay-only config plugin, so only iPhone Tap to Pay builds change.
    - Then re-film all three, **as corrected on 2 Dec** in tap-to-pay-iphone-review.md › The videos (checked against Apple's checklist recording notes and Stripe's guide 5.7; storyboard in the "Tap to Pay video shoot" artifact): video 1, then video 3 straight away (a cart over 50 €, the button, a PIN payment; no declined, timeout or exit-the-app shots), then unlink the merchant, wait 15 minutes, reinstall, and film video 2 apart (signed in, «Ara no» on the announcement, the button shown before the terms, accepted from the checkout button, a PIN payment). Videos 2 and 3 are no longer one take.
  - **Open, smaller:** a help link from Tap to Pay errors the member can't fix (HIG, tap-to-pay-iphone-review.md › Checked against Apple's HIG).
  - **Apple 5.6 (its screen within 1 s of the press), measured on the 1 Dec video:** 1.5 s for our API to create the PaymentIntent, then 7.5 s inside the SDK because it had dropped the reader while the app showed it ready. Fixed in 61c086c (the SDK's real `getConnectionStatus`, and a warm-up when the charge sheet opens); expect about 2 s now, to measure tomorrow. Under 1 s needs the PaymentIntent created before the press: **done the same evening** (d558a0a: a card_present intent prepared when the charge sheet opens and held in the SDK, attached to the order at the press in parallel with Apple's screen; no D1 migration, the event room adds its own table), reviewed, deployed to production and in the rebuilt development app. To measure on the video: open the sheet, wait a second, then press.
- **Production released (1 Dec, ~20:00 Spanish time), with the user's OK for the open-event override:** API and customer app at abd7160 (version 6b14ced3), member web at abd7160 (413f713f). It includes the prepared Tap to Pay payments (Apple 5.6), the Catalan error messages and the charge-sheet fixes. **Still pending:** the phones: `production.yml` run `01a23309-c432-7802-8460-6d387afadab5` at f788259, started by hand with `accept_open_events=1` at 19:20 UTC, was queued behind prova's builds on Expo's free tier (https://expo.dev/accounts/barrakudesbegur/projects/comandes/workflows/01a23309-c432-7802-8460-6d387afadab5). Android has no production build for this fingerprint, so it builds and submits to Play production (Google reviews it); check it finished with `npm run eas -- workflow:view 01a23309-c432-7802-8460-6d387afadab5` and a new iPhone `production-personal` / ad hoc build (below).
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
2. **Beta App Review for the public link.** Apple **rejected** `0.1.0 (2)` on 1 Dec (2.1(a): no demo account). Fixed on 2 Dec (ADR 0009, app-review.md): the review account `revisio@comandes.invalid` signs in with a password through «Accés de revisió», as a member of production's demo event «Demostració» (`evt_01m8w5sd8nna5a5apnk7g9tygr`, open, customer ordering paused). Production's API and member web are at 8fe1359, `REVIEW_SIGN_IN_PASSWORD` is set (`.secrets/review-sign-in-production`), and App Store Connect has the username, the password and the notes. **Build `0.1.0 (5)`** (EAS `ceb46a37-2f53-4b11-8e1b-faae389f27a8`, at 5300bb5 with 962740a's Tap to Pay changes, no Tap to Pay entitlement) was uploaded with `altool` (mobile.md › 5b), added to «Membres Barrakudes» with its «What to Test», and **submitted for Beta App Review on 2 Dec at 22:49** (`WAITING_FOR_REVIEW`). The old thread closed when it was submitted, so there was no reply to send. Expo's own submission of build 5 (`35e2c695-95fc-49ee-be54-e08b3bdb9c8a`) was still queued: when it runs, Apple refuses it as a duplicate, which is harmless.
   - **Approved** (`IN_BETA_TESTING`, `GET /v1/builds/7cec24b1-b5a2-4f7c-82a0-8e51c2d04234/buildBetaDetail` › `externalBuildState` with `~/.config/comandes/tools/asc.mjs`): share https://testflight.apple.com/join/3SDTK6Nu in the group chat, then `node ~/.config/comandes/invite-testers.mjs --withdraw` withdraws the 18 team invitations to prova.
   - **Rejected again:** read Apple's message, and check that «Demostració» is still open and the review sign-in answers (`GET /v1/auth/config` › `reviewSignIn`).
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

- Off Expo's cloud: confirm deleting the two unused non-EU update D1s.
- The Stripe **live** restricted key and the publishable key (`docs/ops/secrets.md`), then the live webhook and the live payment-method configuration.
- Apple's answer to the Tap to Pay entitlement request (sent 1 Dec from the personal team; mobile.md › 5d), then the reply asking for distribution. Apple's organization account, for the app's own bundle id later.
- The organizers' answers: Red Bull alone at 2,00 € but +1,00 € in a combinat? Vermut? Any more spirits? The Nutella bikini at 3,50 €?
- Real prices confirmed, the venue map drawn, and the members invited.

## What quina needs from comandes

quina's ordering app is live in production, switched off until an event is linked in quina's Admin. It was verified on staging's «prova»: pay at handover, card 4242 with 3-D Secure, refunds, and the quick picks. Both environments' keys are set on quina's cloud. Tell the quina session (`Quina app support comandes`):
1. when production card payments are on, meaning the live Stripe keys and the live `pmc_`, before 22 Dec;
2. before adding any enum value or union member in quina's subset (`x-comandes-quina` operations), as agreed;
3. when production's «Assaig» and «Quina Musical» are opened. quina links them from Admin, after re-reading `.secrets/quina-production.json` for the ids.
