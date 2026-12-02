# Tap to Pay on iPhone: Apple's review checklist and videos

What Apple's **"Tap to Pay on iPhone App & Marketing Requirements and Review Guide" (v1.8, Oct 2026)** asks of the member app, how Comandes meets each item, how to show it in the videos, and the answers for the checklist's "Other information". The guide itself and Apple's uploader link are in Apple's emails (docs/ops/mobile.md › 5d), not here.

Context:

- **Distribution: Unlisted.** Comandes is an internal app for the association's members. An admin invites them, and they sign in with their association (Google) account through Cloudflare Access. There is no public sign-up. It ships through TestFlight now and may become an Unlisted App Store app.
- What that changes, per Apple's guide: the onboarding requirements (2.x) apply to public apps only. The enabling requirements (3.x) apply because admins accept Apple's terms with an Apple Account on the iPhone (in the app). Education (4.x) is "strongly recommended". Checkout (5.x) applies to all apps (Stripe's own guide calls it recommended for Unlisted; we meet it anyway).
- **Members are the merchant's staff, not merchants.** The guide (Onboarding merchants › Important): "Merchant onboarding applies only to the owner of the business that is accepting payments and not to the employees using devices to accept payments. If a business owner onboarded and activated Tap to Pay on iPhone, the onboarding requirements … do not apply to any of the merchant's employees." That's Comandes: one business owner (the association), whose members charge for it. Quote it in the checklist's comments for 2.x and 3.4.
- **Apple's terms** were accepted for the association's Stripe account on 1 Dec, on the web through Apple Business, from a Stripe onboarding link (`link_type=apple_terms_and_conditions`; docs/ops/runbook.md › Stripe Terminal app on iPhones). Admins can also accept them in the app.
- **Merchant:** one, the association (Barrakudes de Begur), on Stripe Terminal (PSP Stripe, `@stripe/stripe-terminal-react-native` 6.0.0). Region: Spain. App language: Catalan.
- IDs and wording below are the guide's, checked on 1 Dec against its full text, Apple's checklist (`App Review Requirements Checklist 1_8.numbers`) and Stripe's «Tap to Pay on iPhone Implementation» guide (all three in the gitignored `temp/apple/`; R = required, C = conditional, Rec = recommended).

## Where things are in the app

| What | Where |
|---|---|
| The Tap to Pay button (checkout) | Nova › add items › «Cobrar ara» (or an order › «Cobrar») › the charge sheet. First method, full width: «Tap to Pay a l’iPhone» with the SF Symbol `wave.3.right.circle` |
| Settings | «Jo» › «Tap to Pay a l’iPhone» («Estat i com es cobra amb el mòbil»): `/[eventId]/tap-to-pay` |
| The announcement | A full-screen layer when an event opens, once per device (apps/member/src/features/selling/tap-to-pay/TapToPayIntro.tsx) |
| The code | `apps/member/src/features/selling/tap-to-pay/` (provider, errors, receipt, announcement, settings) and `charge/` (the charge sheet) |

## The checklist

### 1. General

| ID | Status | How it's met | How to show it |
|---|---|---|---|
| 1.1 R: only iPhone XS or later | **Met** | On iOS the app reads the model id (`expo-device`) and never offers Tap to Pay below `iPhone11,x` (the XS, XS Max and XR) or on an iPad; Stripe's `supportsReadersOfType` then checks the phone. An unknown model (a simulator) is left to Stripe's check. Unit tested (`iphoneCanTapToPay`) | Checklist answer only |
| 1.2 C: deployment target at the minimum iOS of the PSP's Tap to Pay setup; 1.3 C: require A12 iPhones and iPads with `UIRequiredDeviceCapabilities` (both only when Tap to Pay on iPhone is the app's primary payment method) | **N/A** | Tap to Pay is one of six ways to charge (cash, the bank's card terminal, the pay QR, give-aways); the app's main job is taking and delivering orders. Deployment target is iOS 16.4 (PIN entry) | — |
| 1.4 R: before iOS 17.6, handle "OS version not supported" with a message to update | **Met** | The SDK reports it as `UNSUPPORTED_OPERATION` with the iOS error `2910` (`SCPErrorUnsupportedMobileDeviceConfiguration`) or the reader's error name `osVersionNotSupported`. On an iOS older than 17.6 that reads «Actualitza l'iOS per cobrar amb Tap to Pay a l’iPhone.»; the button stays, and pressing it shows that message. Unit tested | Hard to film (needs an old iOS). Checklist answer; can be shown on an iPhone XS kept on iOS 17.5 if one exists |
| 1.5 R: warm up at launch and when the app returns to the foreground | **Met** | Stripe needs the event's Terminal Location to connect, so the warm-up starts when an event opens: at launch the app opens the only open event straight away (or the one the member picks). It initializes the SDK, checks the device and `easyConnect`s in the background, with `autoReconnectOnUnexpectedDisconnect`. On every return to the foreground without a reader, it connects again (`AppState`). Apple's terms are never shown by a warm-up | New User video: the settings status going «Connectant…» → «A punt per cobrar» right after opening |
| 1.6 R: "terms accepted" comes from Apple, not a local flag | **Met** | Status `needsTerms` comes only from the SDK's connect errors (`3930` / `accountNotLinked`), on every connect. Nothing about the terms is stored. (The app stores only whether this device showed the announcement.) | Checklist answer |
| 1.7 Rec: Face ID or Touch ID sign-in (apps on the public App Store) | **Not done** | Unlisted. Sign-in is the association's Google account through Cloudflare Access, plus a 4-digit app PIN on shared devices | — |
| 1.8 C: follow the Human Interface Guidelines (apps on the public App Store) | **N/A, followed anyway** | Unlisted. The HIG's label, symbol and flow are followed (Checked against Apple's HIG, below) | — |
| 1.9 C: follow the Tap to Pay on iPhone Developer Marketing Guidelines and the Marketing Toolkit (apps on the public App Store) | **N/A, followed anyway** | Unlisted. The announcement is the toolkit's «Hero» tile, the copy is the toolkit's, the name is never shortened on iPhone, and no artwork of ours depicts an iPhone or Tap to Pay on iPhone | — |
| Onboarding, prose: system permissions explained with a pre-alert screen and requested "well in advance of the checkout flow" | **Met** | Stripe's SDK needs location for every payment, and left to itself iOS asked after the PIN of the first one (1 Dec). Now the setup asks, as a full-screen wizard (2 Dec): after Apple's Hero, a step per permission iOS would still ask («La ubicació», which Stripe needs to charge cards; «Els avisos», for 5.12), each with our own illustration (no iPhone, no Tap to Pay in it) and, as Apple's HIG wants of a pre-alert, one button, «Continuar», and no way to leave it; then iOS's question; then Apple's terms for an admin. «Jo › Activar» opens the same wizard. A member who skipped it is asked when pressing the checkout button, before Apple's screen. Code: `ui/SetupWizard.tsx`, `tap-to-pay/TapToPayIntro.tsx`, `location.ts`, the local module's `requestLocation` | Both enabling videos, between «Activa-ho ara» and Apple's terms or «Tot a punt» |
| Regional, prose: "set the correct language … for the Tap to Pay on iPhone screens to be properly localized" | **Met** | iPhone Tap to Pay builds declare Catalan as the app's only localization (`CFBundleLocalizations: ['ca']`, with `CFBundleDevelopmentRegion` `ca`); before, Apple's payment and PIN screens came up in English and «How to Tap» in the phone's language | Every video: Apple's screens in Catalan |

### 2. Onboarding merchants

| ID | Status | Why |
|---|---|---|
| 2.1 R: account creation easy to find | **N/A** | Public apps only, and only for business owners, not their employees (Context). Comandes has one merchant (the association); members are invited by an admin and sign in with their association account. The first screen says to sign in with that account |
| 2.2 R: digital onboarding started in the app, done on an iPhone | **N/A** | Same. The association's Stripe account was set up on the web, once |
| 2.3 R: onboarding under 15 minutes | **N/A** | Same. An invited member can charge as soon as they sign in and open the event |

### 3. Enabling Tap to Pay on iPhone

| ID | Status | How it's met | How to show it |
|---|---|---|---|
| 3.1 R: highly visible, discoverable communication | **Met** | The full-screen announcement when an event opens (below), the «Jo» row, and the button itself in every checkout | New User and Existing User videos |
| 3.2 Rec: full-screen modal (splash) | **Met** | Apple's «Hero» in-app tile from the Marketing Toolkit, in Catalan, unaltered, full screen, as the setup wizard's first step, with our full-width call to action over its «[Your CTA]» pill and a close button («Ara no») above the image. See 6.2 for how the image reaches the build | Both enabling videos, first shot after opening the event |
| 3.3 R: shown to every eligible user at least once | **Met** | The modal shows once per device on an iPhone that can take Tap to Pay: while Apple's terms wait for an admin, and once more the first time it's ready. Plus one local notification with Apple's push copy (6.3) | Delete and reinstall the app to see it again |
| 3.4 R: clearly shows how to enable it at the end of every new-merchant onboarding | **N/A** | No in-app merchant onboarding (2.x; members are staff). The announcement greets every member when the event first opens, which is the end of their sign-in | — |
| 3.5 R: a clear action to accept Apple's terms | **Met** | Admins: «Activa-ho ara» on the announcement, «Activar Tap to Pay a l’iPhone» in settings, and the checkout button itself. Each connects with `tosAcceptancePermitted`, which opens Apple's terms sheet | New User video (announcement), Existing User video (checkout button) |
| 3.6 R: enable it outside the checkout (settings) | **Met** | «Jo» › «Tap to Pay a l’iPhone» › «Activar Tap to Pay a l’iPhone» (admins), with the status and «Tornar-ho a provar» | New User video |
| 3.7 R: a trigger in the checkout | **Met** | The checkout button works whatever the state: an admin's press opens Apple's terms, then Apple's education, then charges (HIG: "present the terms and conditions if necessary and automatically display the Tap to Pay on iPhone screen when configuration completes") | Existing User video |
| 3.8 R: only admins accept | **Met** | Only members with `admin` connect with `tosAcceptancePermitted: true`. Warm-ups never allow it | — |
| 3.8.1 R: non-admins told to ask an admin | **Met** | Checkout button: «Demana a un administrador que activi Tap to Pay a l’iPhone.» right under the button, the other methods still there; settings: the same banner. The announcement isn't shown to them until it can be used (the user's call, 2 Dec) | Existing User video, signed in as a non-admin, if filmed |
| 3.8.2 C: enterprise/unlisted: accept the terms outside the app | **Met** | Accepted on 1 Dec in Apple Business, from Stripe's onboarding link (`POST /v1/terminal/onboarding_links`, `link_type=apple_terms_and_conditions`) with the association's Apple Account | Explained in the New User video's notes |
| 3.9 Rec: after terms and education, a screen inviting to try it | **Met** | «Tot a punt» · «Ja pots cobrar targetes i mòbils amb aquest iPhone.» · «Anar a cobrar» (opens Nova), after the education in the announcement and in settings | New User video |
| 3.9.1 R: configuration progress with `PaymentCardReader.Event.updateProgress(_:)` or the PSP's equivalent, and "not ready yet" at first setup and in typical use | **Met** | Apple's event carries the configuration's completion, 1 to 100, while `prepare` runs (iOS SDK). Stripe's equivalent (its guide, 5.3.12) is the Tap to Pay reader's update callbacks, which the React Native SDK forwards as `onDidStartInstallingUpdate`, `onDidReportReaderSoftwareUpdateProgress` (0 to 1) and `onDidFinishInstallingUpdate`. They show as «Tap to Pay a l’iPhone encara no està a punt» with a bar and «Configurant el mòbil… 45 %»: in settings, in the announcement, and under the checkout button when it's pressed during setup. In typical use, while it isn't connected yet, «Encara no està a punt» shows under the checkout button | New User video (first setup), Checkout video (pressing right after opening the app) |

### 4. Educating merchants (strongly recommended for Unlisted)

| ID | Status | How it's met | How to show it |
|---|---|---|---|
| 4.1 R: ProximityReaderDiscovery on iOS 18+ (Apple: this fulfils 4.4, 4.6, 4.7 and 4.8) | **Met** | Local Expo module `apps/member/modules/tap-to-pay-education` (`content(for: .payment(.howToTap))`, the API's only topic, `presentContent` from the topmost view controller). Before iOS 18: Apple's own copy from the toolkit («Com funciona», «Introducció del PIN», «Accessibilitat durant la introducció del PIN»), as text, no artwork | New User video |
| 4.2 R: education after the terms | **Met** | In the app: right after Apple's terms sheet, from the announcement, settings or checkout. Terms accepted on the web (our case): the announcement shows the first time the phone is ready, with «Activa-ho ara» opening the setup wizard (the permissions iOS would still ask, then the education), then «Tot a punt» | New User video (re-accepted in the app); the notes explain the web case |
| 4.3 R: education reachable later | **Met** | «Jo» › «Tap to Pay a l’iPhone» › «Com es cobra» | Both enabling videos |
| 4.4 C: education outside the app uses the Marketing Toolkit | **Met** | The only one is the launch email (6.1), from the toolkit's «Launch» email | — |
| 4.5 R: shows how to accept contactless cards | **Met** | Apple's «How to Tap», localised by Apple. Before iOS 18, the toolkit's «Com funciona» copy | New User video |
| 4.6 R: shows how to accept Apple Pay and other digital wallets | **Met** | The same | New User video |
| 4.7 C (region): mentions PIN entry and the PIN screen's accessibility options | **Met** | Spain needs it (every region but JP and TW). Apple's «How to Tap» covers it; before iOS 18, the toolkit's «Introducció del PIN» and «Accessibilitat durant la introducció del PIN» | New User video |
| 4.8 C (region): mentions the fallback method where the region requires one | **N/A** | Only CA, GL, IE, IM, JE, UK and MX need one. The app offers other methods anyway (Datàfon, «QR per pagar», cash) | — |

### 5. Checking out

| ID | Status | How it's met | How to show it |
|---|---|---|---|
| 5.1 R: obvious, prominent button | **Met** | Full-width primary button, the first method under the amount | Checkout video |
| 5.2 R: no scrolling, at the top | **Met** | First item of the charge sheet, above the 2 × 2 grid of other methods | Checkout video |
| 5.3 C: never altered, greyed out or obscured | **Met** | Never disabled once shown (also on Android). When it can't charge now (no connection, under Stripe's €0.50, nothing due, an iOS to update, Apple's terms pending for a non-admin), pressing it says why right under the button (an alert, read out), with the other methods still below it. An admin's press with terms pending opens Apple's terms. It's hidden only where Tap to Pay can never work: not this build, the API off for this platform, the event without a Terminal Location, a device that can't (1.1) | Existing User video |
| 5.4 C: button copy | **Met** | «Tap to Pay a l’iPhone», Apple's Catalan long form: the HIG gives buttons the long form unless space is constrained, and ours is full width. Android says «Tap to Pay» | Checkout video |
| 5.5 C: icon is `wave.3.right.circle(.fill)` | **Met** | `wave.3.right.circle` via expo-symbols. On iOS the app's own contactless glyph is replaced by this symbol everywhere, and no custom artwork depicts Tap to Pay on iPhone or an iPhone. «Cobrar amb l'app de Stripe», which shows only where our Tap to Pay can't and opens another app, has the "leaves the app" icon on iPhone instead | Checkout video |
| 5.6 R: Apple's UI within 1 s, 90 % of the time | **Met by design: to measure** | No screen of ours in between: the press keeps the charge sheet's methods on screen, the button spinning with «Preparant…», and Apple's screen opens over them. Nothing waits for the network after the press: while the methods show (Tap to Pay offered, online, at least €0.50), the app has the API prepare a `card_present` PaymentIntent for the amount (`POST /events/{eventId}/card-intents`) and the SDK retrieve it; the press goes straight to `processPaymentIntent` on it, and the API attaches it to the order (`createPayment` with `paymentIntentId`) in parallel. It's prepared again when the amount or the member changes, and before the API would cancel it (15 min); without one ready (offline a moment ago, still preparing), the press takes the old path (create, retrieve, then Apple's screen). The reader is warm before the press (1.5) and checked when the charge sheet opens. Measure on a real iPhone on the venue's network | Checkout video (filmed timing) |
| 5.7 R: an "initializing" screen when pressed while configuring | **Met** | The press waits for the same connection already under way: the button spins (keeping Apple's label, 5.3) with «Preparant…» under it, and «Tap to Pay a l’iPhone encara no està a punt» shows right under it, with the progress bar when the SDK reports it; then Apple's screen opens by itself | Checkout video: press right after opening the app |
| 5.8 R: "processing" after a successful read | **Met** | When the SDK's payment status goes from waiting for input to processing (Apple's sheet closed with a checkmark): «Processant el pagament…» · «Esperant la resposta del banc» | Checkout video |
| 5.9 R: clear outcome: approved, declined, timed out | **Met** | «Cobrat» (with the check and «7,50 € amb Tap to Pay a l’iPhone»), «Pagament rebutjat», «Temps esgotat» (no card read in time, or the bank didn't answer), «No s'ha cobrat» (anything else after a card was read), each on its own screen with the reason and «Tornar-ho a provar» / «Cobrar d'una altra manera». A failure before Apple's screen read a card (the connection, the SDK, our API, the system cancelling it) is no payment outcome: «No s'ha cobrat» and the reason show under the button, as an alert, with the methods still there; pressing it again retries | Checkout video: one approved, one declined (Stripe test card), one left to time out |
| 5.10 R: confidential digital receipt, approved or declined | **Met** | «Rebut» under the result: «Compartir el rebut» opens the iOS share sheet (Messages, WhatsApp, AirDrop, Mail) to send it to the customer's own phone, and a QR holds the same text for the customer's camera. Content: «Barrakudes de Begur», date and time, «Comanda 12», the lines, the total, «Visa ···· 4242» when the SDK gives it, and «Aprovat» / «Rebutjat» / «Temps esgotat». No service of ours sends it | Checkout video |
| 5.11 C (region): regional requirements | **Met** | Spain, from the guide's table: PIN entry in the education (4.7), and PIN entry works (iOS 16.4+). The rest isn't Spain's: a fallback method (4.8), surcharges (we add none), IFR card brand choice (BE, DE, DK, FR, NO) and debit or credit choice (BR) | Checkout video: a PIN transaction |
| 5.12 R: a local notification if it wasn't approved after the member left the app | **Met** | If a Tap to Pay payment fails, is declined or is cancelled by the system while the app isn't in the foreground: «No s'ha cobrat» · «El pagament de 7,50 € de la comanda 12 no s'ha completat.» Notification permission is asked when Tap to Pay is set up (the announcement, settings), never during a sale | Checkout video: start a payment, swipe home, the notification arrives |

### 6. Marketing

| ID | Status | How it's met |
|---|---|---|
| 6.1 R: a launch email to every eligible user, from the toolkit's «Launch» email | **To send, after the publishing entitlement** | Not in the app. The association emails the members (below). The guide: marketing and communications wait until the app is generally available, "except for in-app merchant education and awareness". So send it once members can install a build with the publishing entitlement, not before |
| 6.2 R: an in-app splash with the toolkit's «Hero» | **Met** | The setup wizard's first step is Apple's «Hero» tile (Catalan, 9:16, or 1:1 on wide screens), unaltered, with the wizard's button over «[Your CTA]»: in our colours and font (the guide allows "light customization options, including inserting brand colors, custom fonts"), as wide as the blank band around the pill (the full width on 9:16; the text column on 1:1, where Apple's photo reaches that height), never over Apple's copy or legal line (`hero.ts` › `heroButton`, unit tested), and with Apple's own call to action, «Activa-ho ara» (the toolkit's list has no «Primers passos», used until 2 Dec). Every later step puts its button in that same place. Our illustrations elsewhere in the wizard depict neither an iPhone nor Tap to Pay on iPhone, as the guide's marketing summary forbids. Its text is read to VoiceOver from the image's label. Without the images the same layer shows Apple's copy as text. iPhone Tap to Pay builds bundle the images (`app.config.ts` wraps the config with the assets plugin, below) |
| 6.3 R: a push notification to every eligible user | **Met** | One local notification per device, 15 minutes after the iPhone first can take Tap to Pay, with Apple's push copy («Proposta de valor»): «Accepta pagaments en persona amb Tap to Pay a l’iPhone.» · «Accepta pagaments sense contacte en persona a l’iPhone amb targetes de dèbit i crèdit físiques, Apple Pay i altres carteres digitals. Subjecte a les condicions vigents.» Only if notifications are allowed |

**Apple's six-month rule:** the words «ara» and «ja» may be used only in the six months after launch (Apple's legal note in the copy document). The «Hero» image says «Ara pots acceptar…», and the text fallback repeats it (`strings.ts › intro.body`). Fine for the Quina Musical; if Tap to Pay on iPhone is still in use after **June 2027**, ask Apple for a toolkit tile without «Ara», or drop the modal.

**Launch email (6.1).** Build it from the toolkit's «Launch» (Llançament) email template, not only its copy. The guide allows "light customization" only: our logo, colours, fonts and the call to action. No text of our own beyond the call to action. Apple's Catalan copy:

> **Tap to Pay a l’iPhone amb Comandes.**
> Ara pots acceptar pagaments sense contacte directament a l’iPhone. No et fa falta cap altre dispositiu. Subjecte a les condicions vigents.

Call to action: «Prova-ho avui mateix» (from the toolkit's list). The steps («obre Comandes, entra a l'esdeveniment i, en cobrar, tria «Tap to Pay a l’iPhone»») go in a separate message of ours, not in Apple's email.

### How Apple's toolkit stays out of git

The toolkit is gated by Apple, and this repo is public.

- The two JPGs live in `apps/member/assets/apple-tap-to-pay/` (`hero-9x16.jpg`, `hero-1x1.jpg`), gitignored by `apps/member/.gitignore`. On a new Mac, copy them there again from the toolkit (`In_App_Tiles` › the Catalan `…_Hero.zip`).
- JavaScript never `require`s them, so Metro and CI work without them. `apps/member/plugins/with-apple-tap-to-pay-assets.ts` copies them into the generated Xcode project as bundle resources at prebuild, when they exist. The app loads them by file name (`Image source={{ uri: 'hero-9x16.jpg' }}`, which React Native resolves against the app bundle); if loading fails, the modal falls back to text.
- `apps/member/app.config.ts` applies the plugin only to iPhone Tap to Pay builds (`return tapToPayIos ? withAppleTapToPayAssets(expo) : expo`).
- **Local builds** (the development-entitlement build made on the Mac with `expo prebuild` + `xcodebuild`, docs/ops/mobile.md › 5d) pick the images up from the folder directly.
- **EAS builds** upload what git doesn't ignore, so they'd leave the images out. `apps/member/.easignore` repeats every ignore rule of the repo except the images. But eas-cli currently reads `.easignore` **only at the repo root** (docs.expo.dev/build-reference/easignore; eas-cli PR #4387, which would read it next to `eas.json`, isn't merged). So for an EAS iPhone build that needs the images, either `cp apps/member/.easignore .easignore` before `eas build` (and delete it after; when it exists, it replaces every `.gitignore`), or set `EAS_NO_VCS=1` with `EAS_PROJECT_ROOT` set to the repo root's absolute path. Check with `eas build:inspect --stage archive` that the two JPGs are in the archive and that `.secrets/` isn't.
- The Marketing Toolkit link and the uploader link stay in Apple's emails.

## The videos

Apple's "Details for user flow recordings": film with **a second device** (Tap to Pay on iPhone's screens can't be screen-recorded), in one take per flow, with the phone's language as the app's (Catalan). Use production («Comandes Barrakudes») on a test event in live mode, or prova with Stripe test mode and Stripe's physical test cards.

**Before filming:**

1. The recording iPhone: an iPhone XS or later on the latest iOS, the build with the publishing or development entitlement, notifications allowed for Comandes, signed in as an **admin**.
2. A second iPhone (or the same, signed out and in again) signed in as a **non-admin** member, for 3.8.1.
3. To film acceptance in the app, Apple's terms must be pending. They belong to the **merchant** (the association's Stripe account, Apple's "Merchant ID"), not to an Apple Account or a phone: once accepted, every phone can charge without accepting again. To show the terms sheet again, remove the merchant from Tap to Pay on iPhone in Apple Business Connect (Apple's page, linked from the checklist's recording notes: support.apple.com › Apple Business Connect guide › `abcb71e19fc3`), then **wait up to 15 minutes** before filming. Or film on prova (Stripe test mode), whose merchant may still have them pending: check first. Say in the notes that in normal use the terms were accepted on the web (3.8.2).
4. Delete and reinstall Comandes before each enabling video: the announcement shows once per device.
5. For the configuration progress (3.9.1) to show, the iPhone must be configured from scratch. Apple: "uninstall all Tap to Pay applications from your iPhone. This will remove all payment acceptance configurations". That includes **Stripe's Terminal app**, if it's on the recording iPhone.
6. Cards: a contactless card or phone wallet, and a card above Spain's contactless limit (€50) or, in test mode, a Stripe physical test card with an amount ending in **.03**, for the PIN. A test card that declines, for 5.9.

### 0. Onboarding (a short clip of its own)

Guide v1.8: when merchant onboarding happens outside the app, "you must still provide a video recording of that onboarding process … — a written explanation alone is not sufficient". Strictly that's for public App Store apps, but a clip is cheap and saves a round of questions. Video 1 was filmed on 1 Dec without it, so film this apart and upload it with the others.

| # | Shot | What's on screen |
|---|---|---|
| 1 | Notes card | "The merchant is the association; its Stripe account and Apple's terms were set up once, on the web. Members are its staff: an admin adds them, and they sign in with the association's Google account. There's no public sign-up." |
| 2 | Admin phone | «Més» › «Administració» › «Membres» › «Afegir un membre»: the new member's @barrakudesbegur.org email, «Sí, afegir». (Someone from outside: «Invitacions» › «Convidar algú».) |
| 3 | The new member's iPhone | Install Comandes, sign in with that Google account, the event opens, and the announcement shows (3.1). Video 1 goes on from there |

### 1. New User Flow

| # | Shot | What's on screen |
|---|---|---|
| 1 | Notes card (text on screen or voice-over) | "Comandes is an internal app for one merchant, the association; members are invited by an admin and sign in with their association account, so there's no in-app sign-up or KYC (2.x don't apply to Unlisted apps). Apple's terms were accepted on the web through Apple Business (3.8.2); we unlinked them to show acceptance in the app." |
| 2 | Open Comandes, sign in | The sign-in screen, the association's Google account |
| 3 | The event opens | Nova, then the full-screen announcement: Apple's «Hero» tile with «Activa-ho ara» (3.1–3.3, 6.2) |
| 4 | Tap «Activa-ho ara» | The wizard: «La ubicació» · «Continuar», iOS asks (allow while using); «Els avisos» · «Continuar», iOS asks (allow); «Les condicions d'Apple» · «Veure les condicions», Apple's terms sheet: sign in with the association's Apple ID and accept (3.5, 3.8) |
| 5 | Apple's «How to Tap» | Apple's screens, through to the end (4.1, 4.2) |
| 6 | «Tot a punt» | If Apple is still configuring: «Tap to Pay a l’iPhone encara no està a punt» with the bar «Configurant el mòbil… 45 %» (3.9.1); then «Tot a punt» · «Anar a cobrar» (3.9) |
| 7 | Settings | «Jo» › «Tap to Pay a l’iPhone»: «Estat» «A punt per cobrar», «Com es cobra» opens Apple's screens again (3.6, 4.3) |
| 8 | Close | Back to Nova; the checkout button is there (next video) |

### 2. Existing User Flow

| # | Shot | What's on screen |
|---|---|---|
| 1 | Notes card | "An existing member updates the app. The terms are pending (unlinked for this recording)." |
| 2 | Non-admin phone: open the event | No announcement while the terms wait (2 Dec) |
| 3 | Non-admin: a checkout | Add an item, «Cobrar ara»: «Tap to Pay a l’iPhone» is first and not greyed out (5.1–5.3). Press it: the same message under the button, the other methods still below it |
| 4 | Admin phone: open the event | The announcement with «Activa-ho ara»; tap «Ara no» (the close button) to show the checkout path instead |
| 5 | Admin: a checkout | Add an item, «Cobrar ara», «Tap to Pay a l’iPhone»: Apple's terms sheet (3.7), accept |
| 6 | Education | Apple's «How to Tap» right after (4.2); when it closes, the payment carries on: the button spins, «Preparant…» under it, with «Tap to Pay a l’iPhone encara no està a punt» and the bar under it if Apple is still configuring (3.9.1, 5.7), then Apple's payment screen |
| 7 | A PIN payment | The customer taps the card above the limit (or the .03 test card), Apple's PIN screen, enters the PIN (5.11) |
| 8 | Result | «Processant el pagament…», then «Cobrat», «Rebut» (5.8–5.10) |
| 9 | Settings | «Jo» › «Tap to Pay a l’iPhone» › «Com es cobra» (4.3) |

Fallback payment method: not required in Spain (4.8). If asked, show «Cobrar d'una altra manera» › «QR per pagar».

### 3. Checkout Flow

| # | Shot | What's on screen |
|---|---|---|
| 1 | Nova | Add two drinks to the cart, «Cobrar ara» (or enter an amount with «Import lliure») |
| 2 | The charge sheet | The amount, then «Tap to Pay a l’iPhone» first and full width with Apple's symbol, the other methods below (5.1, 5.2, 5.4, 5.5) |
| 3 | Press it | The button spins («Preparant…») and Apple's payment screen opens over the sheet at once, no screen in between (5.6) |
| 4 | Tap a card or phone | Apple's checkmark, then «Processant el pagament…» · «Esperant la resposta del banc» (5.8) |
| 5 | Approved | «Cobrat», «7,50 € amb Tap to Pay a l’iPhone» (5.9) |
| 6 | Receipt | «Rebut» → «Rebut per al client»: the QR and the text; «Compartir el rebut» opens the share sheet; send it by Messages (5.10) |
| 7 | A PIN payment | A new sale above the limit (or €X.03 with the test card): Apple's PIN screen, the PIN, «Cobrat» (5.11) |
| 8 | Declined | A declining card: «Pagament rebutjat», the reason, «Rebut» shows «Rebutjat» (5.9, 5.10) |
| 9 | Timed out | Press the button and let Apple's screen wait without a card: «Temps esgotat» (5.9) |
| 10 | Left the app | Press the button, swipe home before tapping: the notification «No s'ha cobrat» arrives; open it: under the button, «No s'ha cobrat» and the reason (5.12) |
| 11 | Not ready yet | Force-quit Comandes, open it and press the button at once: it spins, «Tap to Pay a l’iPhone encara no està a punt» and the bar show under it, then Apple's screen opens by itself (5.7) |

## Filling Apple's checklist

Apple's `.numbers` file has two tabs to fill, then goes to the uploader with the videos (mobile.md › 5d). It opens in Numbers (free on the Mac App Store, or at icloud.com). Each requirement row has a **Status** and optional **Comments**: use the status above, and for every N/A row put the reason in the comments.

The first tab:

| Field | Answer |
|---|---|
| Team ID | The personal team's (mobile.md › 5d) |
| App Name | Comandes Barrakudes |
| PSP Name | Stripe |
| Date | The day it's sent |
| Version | The app version of the build in the videos (`0.1.0`) |
| Existing or New app | New |
| Distribution type | Unlisted |
| Number of Devices | 0-99 |

The «Other Information» rows:

| Question | Answer |
|---|---|
| Distribution | Unlisted (TestFlight now, possibly an Unlisted App Store app later). Internal app for the association's members |
| PSP | Stripe (Stripe Terminal React Native SDK 6.0.0, Tap to Pay on iPhone) |
| Country | Spain |
| Supported schemes | Visa, Mastercard, American Express and Discover contactless cards, and NFC wallets (Apple Pay, Google Pay, Samsung Pay), as Stripe lists for Tap to Pay on iPhone (docs.stripe.com/terminal/payments/setup-reader/tap-to-pay?platform=ios) |
| Refunds | Referenced refunds (the checklist's «requires a purchase transaction first»), in the app: a member opens the order › «Retornar» (or «Retornar diners de la comanda 12»), and the API refunds the original PaymentIntent through Stripe to the same card («Es retornen 7,50 € a la targeta del client»). No card tap needed |
| Receipts | The checklist's «scanning a QR code» and «using iOS Share»: digital, for approved and declined payments, through the iOS share sheet (Activity view: Messages, WhatsApp, AirDrop, Mail) and a QR code with the same text. No SMS or email service of our own |
| PIN | Supported (iOS 16.4+), with Apple's accessibility options on the PIN screen |
| PIN fallback | Not applicable: Spain isn't in the list of regions that need one. If asked anyway: «Card Reader» (the bank's own card terminal, recorded as «Datàfon») and «Other» (the pay QR: the customer pays on their own phone with Apple Pay, Google Pay or a card; cash) |
| Terms acceptance | By an admin only, in the app (announcement, settings, checkout) or on the web through Apple Business (done 1 Dec) |

## Checked against Apple's HIG (1 Dec)

The Human Interface Guidelines' «Tap to Pay on iPhone» page, read on 1 Dec, against the checkout as it is now:

- "Let merchants select the checkout option and then display a progress indicator… indeterminate… determinate if configuration is ongoing": the spinner beside the button's label, and Apple's progress bar under it.
- "Automatically display the Tap to Pay on iPhone screen when configuration completes": no screen of ours before Apple's.
- The label «Tap to Pay a l’iPhone», the SF Symbol `wave.3.right.circle` (kept while it works: the spinner is added after the label, never in the symbol's place), and the app's own button style.
- "Display a progress indicator while payment is authorizing" («Processant el pagament…»), "clearly display the result" and "offer a digital receipt, such as through a QR code" («Rebut»).
- "Reuse your checkout screen, letting merchants accept an alternate form of payment" when it can't complete: the failure shows under the button, the other methods stay.
- **Not done yet:** "make it easy for merchants to get help with issues they can't resolve" (a help link from the errors a member can't fix on the spot).
- Apple's review guide also mentions "an intermediate initializing screen (if Tap to Pay on iPhone takes more than 300 ms to open)": here it's the «Preparant…» line and the spinner on the checkout screen, which the HIG allows. If the reviewer wants a fuller screen, it's a small change.

## What only a real iPhone can confirm

- The iOS error number and reader error name for an old iOS (1.4) and for terms not accepted (`3930`, `accountNotLinked`): the mapping relies on Stripe's documented `SCPError` numbers and Apple's `PaymentCardReaderError` names.
- That `onDidChangePaymentStatus` goes `waitingForInput` → `processing` when Apple's sheet reads the card (5.8). Without it, a declined card still gets its receipt; only the «Processant…» step would be skipped.
- That reader-update progress events arrive during the first configuration (3.9.1).
- The time from press to Apple's screen (5.6), with a prepared card intent (the usual case) and without (pressed within a second of opening the sheet, or right after coming back online).
- That the «Hero» images load from the bundle by file name, and that our pill covers «[Your CTA]» exactly on the phones used for filming.
- The local notifications (5.12, 6.3) with notification permission granted.
- That iOS asks for location in the setup (the wizard's «La ubicació» step, then iOS's question) and never again in a payment, and that Apple's payment, PIN and «How to Tap» screens show in Catalan with `CFBundleLocalizations` (below).
