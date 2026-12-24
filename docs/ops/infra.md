# Infrastructure

What exists for Comandes in Cloudflare, Stripe, PAYCOMET and Google, the ids, how to recreate each piece, and what needs the user. Set up on 30 Nov 2026 by the infra workstream (W0c).

No secret, key, token or account id is written here. The Cloudflare account id comes from `npx wrangler whoami`; Stripe's from `stripe get /v1/account`. Resource ids, the Access client id and the team domain are fine to keep here. The secrets are listed in [secrets.md](secrets.md).

Everything is on the same Cloudflare account and the same Stripe account as quina-musical (the "Barrakudes" account in both).

## What exists

### Cloudflare: D1

| Name | Database id | Jurisdiction | Runs in | For |
|---|---|---|---|---|
| `comandes-staging` | `d4190d7d-90c7-4e6d-8726-e2c446737364` | `eu` | EEUR | `--env staging` |
| `comandes-production` | `d03e378f-66ee-4578-9c35-97d32512742c` | `eu` | EEUR | `--env production` |
| `comandes-staging-updates` | `69350ca0-1bd0-4c14-a083-9c5dc0b8b80a` | `eu` | EEUR | the prova update Worker (`apps/updates`, `--env staging`) |
| `comandes-production-updates` | `90c55716-17f2-485d-af13-77b0b609375a` | `eu` | EEUR | the production update Worker (`apps/updates`, `--env production`) |

- The API's two were empty on 30 Nov (no tables yet). Read replication is off on all four.
- The update Workers' two, made on 5 Dec, hold one table, `clients`: each phone's last check, keyed by a random id per install (not personal data). They have no jurisdiction set, unlike the API's.
- With a jurisdiction set, Cloudflare ignores location hints and picked Eastern Europe (EEUR). The data stays in the EU either way.
- Local development uses wrangler's local D1, which needs no remote database.

### Cloudflare: R2

| Bucket | Jurisdiction | Location | Public access |
|---|---|---|---|
| `comandes-staging-files` | `eu` | EEUR | none: no `r2.dev` URL, no custom domain |
| `comandes-production-files` | `eu` | EEUR | none: no `r2.dev` URL, no custom domain |
| `comandes-updates-staging` | `eu` | EEUR | none: no `r2.dev` URL, no custom domain |
| `comandes-updates` | `eu` | EEUR | none: no `r2.dev` URL, no custom domain |

- Files go in and out only through their Worker.
- The update buckets (5 Dec) hold the phones' updates: `assets/`, `updates/`, `embedded/`, `launch/`, `patches/` and `pointers/` (`apps/updates/src/records.ts`).
- An EU-jurisdiction bucket needs `"jurisdiction": "eu"` on its binding, and `-J eu` on every `wrangler r2` command (`npx wrangler r2 bucket info comandes-staging-files -J eu`). Without it, wrangler looks in the default jurisdiction and says the bucket doesn't exist.

**For `apps/api/wrangler.jsonc`** (its owner fills these in; the names there on 30 Nov were placeholders that don't match):

```jsonc
// env.staging
"d1_databases": [{ "binding": "DB", "database_name": "comandes-staging", "database_id": "d4190d7d-90c7-4e6d-8726-e2c446737364", "migrations_dir": "migrations" }],
"r2_buckets": [{ "binding": "FILES", "bucket_name": "comandes-staging-files", "jurisdiction": "eu" }],
// env.production
"d1_databases": [{ "binding": "DB", "database_name": "comandes-production", "database_id": "d03e378f-66ee-4578-9c35-97d32512742c", "migrations_dir": "migrations" }],
"r2_buckets": [{ "binding": "FILES", "bucket_name": "comandes-production-files", "jurisdiction": "eu" }],
```

### Cloudflare: hostnames

None of these has a DNS record yet (checked 30 Nov), so a Worker Custom Domain can take each one on its first deploy:

| Hostname | What |
|---|---|
| `comandes.barrakudesbegur.org` | production: the API, the customer app, the ready board |
| `comandes-staging.barrakudesbegur.org` | staging, the same, with Stripe in test mode |
| `equip-comandes.barrakudesbegur.org` | the member app's web build, production |
| `equip-comandes-staging.barrakudesbegur.org` | the member app's web build, staging |
| `comandes-updates.barrakudesbegur.org` | the production phones' update server (5 Dec) |
| `comandes-updates-staging.barrakudesbegur.org` | the prova phones' update server (5 Dec) |

The two update hostnames were made as Custom Domains by each Worker's first deploy, on 5 Dec. They're baked into the phone builds, so they can't change without new builds on every phone.

### Cloudflare: the update Workers

The member app's over-the-air update servers (ADR 0016, `docs/plan-expo-cloud.md` › The update Worker's API), one Worker per environment, from `apps/updates`. They speak Expo's update protocol to the unchanged `expo-updates` in the app.

| Worker | Hostname | D1 | R2 | Signing key id | Serves |
|---|---|---|---|---|---|
| `comandes-updates-staging` | `comandes-updates-staging.barrakudesbegur.org` | `comandes-staging-updates` | `comandes-updates-staging` | `preview-2026` | prova builds |
| `comandes-updates` | `comandes-updates.barrakudesbegur.org` | `comandes-production-updates` | `comandes-updates` | `production-2026` | production builds |

- **Separate from the API** on purpose: an API deploy or rollback never touches the hotfix path. They have no Durable Object, no `workers.dev` URL and no preview URLs.
- **Phones use** `GET /manifest` and `GET /assets/:hash`. The release scripts use `/admin/*`, with the `PUBLISH_TOKEN` secret ([secrets.md](secrets.md#publish_token-the-update-workers)).
- **They hold no signing key.** Each checks every upload against its environment's certificate (`apps/member/certs/`, bundled into the Worker).
- **Deploy:** `npm run deploy:<staging|production> -w @comandes/updates`, which applies the D1 migration first (deploy.md).
- **Cost:** the Workers, R2 and D1 fit in Cloudflare's free allowances.

### Phones: Apple's and Google's push

The API sends members' pushes straight to APNs and FCM (ADR 0016; mobile.md › Push). There's no other sender.
- **APNs:** the key `VDYG8U4D2F` on the personal Apple team `QWUV9H4A3G`, «Sandbox & Production», team scoped (mobile.md › 5). Hosts `api.push.apple.com` and, for development-signed builds, `api.sandbox.push.apple.com`. Cloudflare reaches them over HTTP/2 from a Durable Object alarm (checked 5 Dec), but local `wrangler dev` can't.
- **FCM v1:** the Firebase project `comandes-play`, service account `expo-fcm@comandes-play.iam.gserviceaccount.com` (mobile.md › 8).
- The secrets: `APNS_PRIVATE_KEY` and `FCM_SERVICE_ACCOUNT` ([secrets.md](secrets.md#apns_private_key)). Both are free.

### Cloudflare: Workers plan

The account is on the **Workers Free** plan (seen 30 Nov). The spec needs Workers Paid before the night. That's a billing change, so it's the user's (see Needs the user).

On Free, the Durable Object quota (100k SQLite rows written a day) is the whole account's, shared with quina. It ran out at 06:50 UTC on 30 Nov, and every `EventRoom` write then fails until 00:00 UTC. So Paid is needed for staging tests too, not only for the night.

### Cloudflare Access (Zero Trust)

- **Team domain:** `barrakudesbegur.cloudflareaccess.com`. It's the existing team, shared with quina-musical and Fitxes.
- **Seats:** 1 of 50 in use on 30 Nov.
- **Login methods that exist:** Google ("Compte personal Barrakudes") and One-time PIN. The Google one (id `44a496fc-025f-4522-a72d-c3ce3587334b`) lists `picture` under Optional configurations › OIDC Claims (added 30 Nov), so every Access app can map Google's profile photo.

**The list `comandes-external`**

| Field | Value |
|---|---|
| List id | `a19172ac-fea3-46f2-a561-9e96501fe82e` |
| Type | User Emails |
| Entries | none (empty on purpose) |
| Description | External members of Comandes, who log in with a one-time email code. Comandes edits this list when someone is invited or removed. |

**The application `comandes`** (Access for SaaS, OIDC)

| Field | Value |
|---|---|
| Application id | `56f829cc-87dc-4085-8786-05be10d1531b` |
| Client id | `01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1` |
| Issuer | `https://barrakudesbegur.cloudflareaccess.com/cdn-cgi/access/sso/oidc/01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1` |
| Discovery | `<issuer>/.well-known/openid-configuration` |
| Authorization | `<issuer>/authorization` |
| Token | `<issuer>/token` |
| JWKS | `<issuer>/jwks` |
| Userinfo | `<issuer>/userinfo` |
| Scopes | `openid`, `email`, `profile` (`groups` removed) |
| OIDC claims | `picture` (scope `profile`, IdP claim `picture`, not required): the member's Google profile photo. Added 30 Nov. It works because the Google login method lists `picture` under its OIDC Claims. An email-code sign-in has none |
| Redirect URLs | `comandes://auth`, `https://equip-comandes.barrakudesbegur.org/auth`, `https://equip-comandes-staging.barrakudesbegur.org/auth`, `http://localhost:8081/auth` |
| PKCE | on |
| Allow PKCE without client secret | on (a public client: the app can't keep a secret) |
| Client secret | **exists.** Access makes one for every OIDC app and shows it only at creation. It was not copied, and Comandes doesn't need it. See Needs the user. |
| Access token lifetime | 5 minutes (default) |
| Refresh tokens | off. Comandes uses Access only at login, then issues its own sessions (ADR 0005). |
| Advanced OIDC flows | none (no hybrid, no implicit) |
| Policies, in order | 1. **Is Barrakudes official email** (the existing reusable policy, id `6d79bfe9-7b90-43dd-b1ad-1e36b7d430c2`, Allow, email domain `barrakudesbegur.org`). 2. **Is in comandes-external list** (new, id `36410d4d-5c63-4c89-868f-8f023c883b63`, Allow, Include: Email list `comandes-external`). Separate Allow policies are ORed. |
| Login methods | Google and One-time PIN, picked one by one. "Accept all available identity providers" is off, so a provider added later doesn't open this app. |
| Instant authentication | off (there are two methods) |

The discovery document, checked on 30 Nov, lists `grant_types_supported: ["authorization_code_with_pkce"]`, `token_endpoint_auth_methods: ["client_secret_basic", "client_secret_post", "none"]`, `response_types_supported: ["code"]` and RS256 ID tokens. The JWKS has two RSA keys. The ID token's `aud` is the client id and its `iss` is the issuer above.

**Important for the member app's web build: the token endpoint doesn't do CORS.** A preflight `OPTIONS` to `<issuer>/token` answers 404 with no `Access-Control-*` headers, and the `POST` answers without `Access-Control-Allow-Origin` (checked 30 Nov from `https://equip-comandes.barrakudesbegur.org` and `http://localhost:8081`). So a browser can't exchange the code itself. The fix:
- the app runs the authorization request with PKCE as planned;
- it then sends `{ code, codeVerifier, redirectUri }` to `POST /v1/auth/session`;
- the Worker exchanges the code at the token endpoint (server to server, no CORS), checks the ID token against the JWKS, and issues Comandes' sessions.

Native builds could exchange the code themselves, but one path for every platform is simpler.

The same token endpoint answers errors with a `302` to the redirect URL (`?error=invalid_grant…`) rather than a JSON error body, so the Worker should not follow redirects on that call and should treat a `302` as a failed exchange.

### Stripe

Checked with the Stripe CLI (logged in to "Barrakudes de Begur"), in test mode and live mode.

| | Test mode | Live mode |
|---|---|---|
| Country, currency | ES, EUR | ES, EUR |
| Card statements | | **1 Dec:** descriptor changed from `BARRAKUDES DE BEGUR` to `BARRAKUDES BEGUR` (prefix `BARRAKUDES`), to match the brand name, the domain and the Brandfetch profile; the trading name stays «Barrakudes de Begur». MCC changed from 5734 (computer software, "Shopping" in banking apps) to **8641** (civic, social and fraternal associations). Logo in banking apps: submitted to Ethoca (Sep 2024) and claimed on Brandfetch, but Brandfetch's Transaction API doesn't match the descriptor yet (reported to Brandfetch 1 Dec). Which bank takes it from where: docs/research/2026-12-15-bank-app-logos.md |
| Account type | Standard, non-profit | the same |
| Charges, payouts | enabled, enabled | enabled, enabled |
| `card_payments` capability | active | active |
| Requirements due | none | none until 1 Dec. **Since the 1 Dec edits to the business details:** `company.verification.document` (a document proving the association), due **Tue 15 Dec**. The user uploads it in the Dashboard |
| Terminal | a connection token was created fine; one default Terminal configuration exists | the same |
| Terminal Locations, readers | none yet (Comandes creates one Location per event) | **1 Dec:** one Location per production event («Assaig», «Quina Musical»), made the way the API makes them (plan.md › 2026-12-01 · Terminal); ids in D1 `events.stripe_location_id`. No readers yet |
| Team, for the Terminal app | | **1 Dec:** one member invited as Terminal Operator, for an iPhone (runbook.md › Stripe Terminal app on iPhones) |
| Payout schedule | | **1 Dec:** automatic daily payouts, already the fastest schedule. `delay_days` 7: Stripe's first-payout timing in Spain (7 calendar days, then 3 business days). **First live charge: 1 Dec**, €53 by Tap to Pay on «Assaig» (fee €0.84, i.e. 1.4% + €0.10), available on 8 Dec, so the first payout is then. No Instant Payouts: the account isn't eligible yet (new, no live history; the balance has no `instant_available`, and the bank account lists only `standard`). Sabadell itself supports them, to its debit cards or by SEPA Instant |
| Apple's Tap to Pay terms | | **accepted 1 Dec** by the user in Apple Business, with the association's own Apple Account. An admin accepts them once, on the web, from a Terminal onboarding link (`POST /v1/terminal/onboarding_links`, `link_type=apple_terms_and_conditions`) with an Apple ID tied to the association |
| Webhook endpoints | none | none |

**Payment-method domains** (ids not recorded: they contain part of the account id)

| Domain | Test mode | Live mode |
|---|---|---|
| `comandes-staging.barrakudesbegur.org` | **registered 30 Nov by W0c.** Enabled. Apple Pay, Google Pay, Link active | not registered (staging is test mode only) |
| `comandes.barrakudesbegur.org` | enabled; Apple Pay, Google Pay, Link active | **verified 30 Nov:** enabled; Apple Pay, Google Pay, Link active |
| `quina.barrakudesbegur.org` | enabled; all active | enabled; all active |
| `quina-dev.barrakudesbegur.org` | enabled; all active | **disabled** |
| `barrakudesbegur.org` | enabled; Apple Pay **inactive** (the association file isn't served there), the rest active | enabled; all active |

Stripe already shows Apple Pay active on both Comandes names, although neither name resolves yet. So Stripe doesn't seem to need Apple's domain-association file on them any more. If Apple Pay doesn't show on a real iPhone once staging is up, serve the file from `/.well-known/apple-developer-merchantid-domain-association` (from `https://stripe.com/files/apple-pay/apple-developer-merchantid-domain-association`) and press "Verify" again in the Dashboard.

**Payment Method Configuration** for Comandes' online PaymentIntents and the customer app's Elements (`STRIPE_PAYMENT_METHOD_CONFIGURATION`, a Worker secret, `STRIPE_PAYMENT_METHOD_CONFIGURATION`). Customers pay by card, Apple Pay or Google Pay only; without it, the Payment Element offered every method the account enables (MB WAY, Bancontact, EPS…). The id isn't secret: `GET /v1/events/{id}` hands it out. The account's "Default" configuration is untouched (quina uses it).

| Name | Test mode | Live mode |
|---|---|---|
| `comandes (targeta, Apple Pay, Google Pay)` | **``pmc_…` (kept out of git: Stripe ids embed part of the account id; it's in the staging secret and `apps/api/.dev.vars`)`, created 30 Nov:** card, Apple Pay and Google Pay `on`; every other method (Link included) `off`. Used by local and staging | not created yet: the command is in [secrets.md](secrets.md) › `STRIPE_PAYMENT_METHOD_CONFIGURATION`. Until then production leaves card payments off |

**Webhook endpoints** aren't created yet, because the Workers aren't deployed. The commands are in [secrets.md](secrets.md) › `STRIPE_WEBHOOK_SECRET`.

### Stripe Terminal: Tap to Pay requirements (Stripe's docs, read 30 Nov 2026)

Sources: [iPhone](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay?platform=ios), [Android](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay?platform=android).

**Both platforms**
- A Terminal **Location** is required to connect (Comandes makes one per event, with the venue's Spanish address).
- Connection tokens come from the Worker (`POST /v1/terminal/connection-token`).
- PIN entry is supported. Contactless cards above the regional limit, and some issuers' SCA requests, ask for a PIN. Wallets (Apple Pay, Google Pay) usually don't.
- One active reader connection per device. Connect in the background at startup, and use automatic reconnection when the app returns to the foreground.
- Testing PIN: physical test cards with amounts ending in `.03`.
- Device and SDK minimums change. Stripe announces them on `terminal-announce@lists.stripe.com`.

**iPhone (Spain: generally available)**
- iPhone XS or later, on an iOS version from the last year (Apple's list). Not on iOS betas. PIN needs iOS 16.4 or later.
- The Apple entitlement `com.apple.developer.proximity-reader.payment.acceptance`: first the development one, then a distribution one after internal testing (the spec's risks cover the organization account and the timings).
- **Apple requires a "How to Tap" overlay** before review: `ProximityReaderDiscovery` (`content(for: .payment(.howToTap))`, then `presentContent`), iOS 18+, with a fallback screen for older iOS. It's new since the 29 Nov research; it matters for the member app's Tap to Pay screen.
- iPads can't do Tap to Pay (research of 29 Nov).

**Android (Spain: public preview)**
- Android 13 or later; a security patch from the last 12 months; NFC and an ARM processor; Google Mobile Services and the Play Store app; a hardware-backed keystore (`FEATURE_HARDWARE_KEYSTORE` 100 or later); not rooted, bootloader locked, the maker's OS unmodified; **Developer options off**; a stable internet connection. Emulators don't work, and the simulated reader enforces the same device checks.
- **The PIN screen also fails** if an accessibility service is running, the screen is being recorded, another app draws an overlay, or someone takes a screenshot (`TAP_TO_PAY_INSECURE_ENVIRONMENT`). Password managers and some launcher or battery apps register accessibility services, so a member's phone can pass the tap and fail the PIN. The member app should explain that error in a few words.
- The `MODIFY_AUDIO_SETTINGS` permission must be in the merged manifest (the SDK declares it), so the payment sounds aren't muted.
- Implement the update-requirements callback to warn about coming OS, patch or SDK minimums.
- Issue #1124 (Play-installed builds) still applies: test a Play-installed build early.

#### Is Android Tap to Pay on for this account? (checked 30 Nov 2026)

**Yes, as far as Stripe is concerned. Nothing to enable, nothing to request.**

- Stripe's Tap to Pay page lists **ES under "Availability in (Public preview)"**, and the regional page lists Tap to Pay on Android and on iPhone as readers for ES. Public preview here is a country rollout, not an account gate: the docs name no request form, no waiting list and no support ticket. (A request form exists only for *private* previews, which this isn't.)
- **No account capability to switch on.** `GET /v1/accounts/<id>` in test mode and in live mode returns the same list (`card_payments` active, charges and payouts enabled, no requirements due, none pending) and has **no `card_present_payments` capability at all**: that one only shows on Connect connected accounts. A standard account takes Terminal payments without it.
- **No dashboard switch anywhere.** Checked in live mode: Settings › Terminal settings has only "Hardware orders" and "Encryption"; Settings › Account features lists four unrelated flags; Settings › Product previews has one unrelated preview (Global Payouts). Terminal › Overview redirects to a "Sell in person with Stripe" wizard that only picks between ready-made apps and custom software — comandes needs neither, since it calls the API directly.
- **Terminal configuration:** one default per mode (live `tmc_…MeW`, test `tmc_test_…O7k`), both empty, no Tap to Pay or reader-type fields. No Locations and no readers in either mode (on 30 Nov; live mode got the events' Locations on 1 Dec, above).
- **The flow comandes uses was tried end to end in test mode:** a Location with the Begur address (`country: ES`) was created and deleted again; a connection token scoped to that Location works (also checked on 30 Nov by W0c); and a `card_present` PaymentIntent of 250 cents in EUR with `capture_method: automatic` — exactly what `payments.ts` sends — came back `requires_payment_method`, ready for the SDK to confirm on the device. The rest needs a real phone: emulators are refused, and the **simulated** reader enforces the same device checks.
- **SDK:** `@stripe/stripe-terminal-react-native` 6.0.0 pulls `com.stripe:stripeterminal-taptopay:6.0.0` (its `taptopay.enabled` is on by default), which is the version the docs ask for.
- **On for Android in the Workers (30 Nov):** `TAP_TO_PAY_PLATFORMS` is `android` in `wrangler.jsonc` for staging and production (local dev has `android,ios`). iPhones get `notApproved` until Apple's entitlement and the organization account. The live-mode test of issue #1124 runs on a Play-installed build.
- **The user's own Android phone is rooted, so it can't be the test phone.** The SDK refuses rooted devices and unlocked bootloaders; that's Stripe's payment-security rule, not a setting. The early live-mode test needs an unrooted phone with the Play-installed build.

### Redsys (Banco Sabadell's TPV Virtual Redsys): the default

Customers' payments on Redsys's own page (ADR 0017, `docs/plan-redsys.md`, research in `docs/research/2026-12-07-redsys-sabadell.md`). It's the default: an event without a manager's choice pays on Redsys wherever its three secrets are set. Stripe stays set up beside it. The merchant code (FUC), the terminal and the key are secrets ([secrets.md](secrets.md) › Redsys), so none of Sabadell's is written here.

| Terminal | Hosts (`REDSYS_LIVEMODE`) | Worker | State, 9 Dec |
|---|---|---|---|
| Redsys's public test terminal (999008881), then Sabadell's test one | sis-t (`false`) | `comandes-staging` | not set; the public one can go on once quina's copy is updated |
| Sabadell's live terminal | sis (`true`) | `comandes` | waiting on Sabadell |

**The hosts** (pagosonline.redsys.es; Sabadell's pages at https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/introduccion):
- The page: `https://sis-t.redsys.es:25443/sis/realizarPago` (test), `https://sis.redsys.es/sis/realizarPago` (live). A form POST only.
- REST (refunds): `…/sis/rest/trataPeticionREST` on the same hosts.
- The query service (Consulta SOAP): `…/apl02/services/SerClsWSConsulta`. Workers reach port 25443 (`allow_custom_ports`, on since our compatibility date).
- Admin module: https://sis-t.redsys.es:25443/canales/bsabadell/ (test), https://canales.redsys.es/admincanales-web/index.jsp#/login (live).

**The API's side**
- `GET /v1/redsys/pay/{ref}`: comandes' page, the `PaymentRedirect.url`. It signs the try's form (`HMAC_SHA512_V2`) and posts it to Redsys at once, once. Opened again or after its expiry it sends the customer to the order instead (Redsys refuses an order number twice).
- `POST /v1/redsys/notifications`: Redsys's notification (a form POST with `Ds_SignatureVersion`, `Ds_MerchantParameters`, `Ds_Signature`), verified with the key. Redsys publishes no IP list: the signature is the proof, so no firewall rule may block it. It answers 200 quickly.
- `GET /v1/redsys/return/{ref}/ok|ko`: `UrlOK` and `UrlKO`, sent with every payment, so nothing is set per URL in the admin module. With the terminal's «Enviar parámetros en las URLs» on, the return carries the signed fields and pays the order at once.
- `POST /v1/redsys/check/{ref}`: where the customer's bank posts its answer after its check of a card typed in our own form (ADR 0021). It comes from any bank's site, so no firewall rule may block it.
- The card frame: `https://sis-t.redsys.es:25443/sis/getInputNC` (test), `https://sis.redsys.es/sis/getInputNC` (live). Only sites in the terminal's «Dominios inSite permitidos» can show it (Canales › the terminal's settings, changed by the bank).
- The order number (`Ds_Merchant_Order`): 4 digits and 8 capitals or digits, new for every try; comandes shows it as `redsysOrder`, to find the payment in the admin module.
- Pending tries are polled through the query service at about 30 s, 2, 5, 15 and 30 minutes; refunds go by REST, and the query is asked before any retry. A probe of the key runs at most every 10 minutes per isolate, before anything lists or accepts Redsys: a refused key hides it everywhere, and Stripe takes the payments.
- comandes' page posts a try only while it's the order's current one: a page left open after a newer try sends the customer to the order.

**The admin module, per terminal (the user, or Sabadell)**
1. «Notificación online»: **HTTP**. «Sincronización»: **Asíncrona** (Redsys queues and resends).
2. «Enviar parámetros en las URLs»: **Sí**. No receipt screen («No mostrar recibo»), so the customer comes straight back.
3. Methods: Bizum, Apple Pay and Google Pay switched on by the bank. They show on Redsys's page with no work here.
4. **Velocity checks lifted:** Sabadell's defaults block an IP or a card after 3 payments in 24 h, and foreign cards (research note › Limits). Ask the bank; check live with five payments from one phone on mobile data with one card.
5. Refunds by REST and the query service allowed for the merchant.
6. The page's look: optional, three levels (colours, a 30 kB logo, our CSS), validated by the bank.

Local development:
1. **The fake:** in `apps/api/.dev.vars`, `REDSYS_MERCHANT_CODE=999008881`, `REDSYS_TERMINAL=1`, `REDSYS_SECRET_KEY=fake`, and `PUBLIC_ORIGIN=https://localhost:8787`; then `npx wrangler dev --local-protocol https --cwd apps/api`. «Pagar ara» opens comandes' page, which posts to `/v1/redsys/fake/realizarPago`: «Pagar amb targeta», «Pagar amb Bizum», «Fallar», «Cancel·lar». Each sends a properly signed notification through the real handler and comes back like Redsys. Only on a local Worker on localhost.
2. **Redsys's real test page:** the same, with `REDSYS_SECRET_KEY=sq7HjrUOBfKmC576ILgskD5srU870gJ7` (Redsys's public test key). Its notifications can't reach localhost; the return's signed fields and the polling pay the order.
3. Checked against sis-t on 9 Dec from a laptop (`docs/plan-redsys.md` › Built): the signed form opens Redsys's page with no SIS error, in both signature versions; the probe gets `XML0024`; a refund of an order that doesn't exist gets `SIS0054`, and one with a wrong key `SIS0042`.

### PAYCOMET (Banco Sabadell's TPV Virtual): dropped, 17 Dec

**Not used, and nothing here is left to do** (ADR 0015): a fixed monthly fee that can't be paused between events. Kept as a description of the code until it's removed. `serviciotpv@paycomet.com` still matters: it's also the support for Sabadell's Redsys terminals, ours included.

Customers' payments on PAYCOMET's own page, while an event's online provider is PAYCOMET (ADR 0015, `docs/plan-paycomet.md`). Stripe stays set up beside it. The terminal numbers, the customer code, the password and the API key are all secrets ([secrets.md](secrets.md) › PAYCOMET), so none is written here.

| Terminal | Mode | Worker | Notification URL | State, 5 Dec |
|---|---|---|---|---|
| Sandbox | test (`PAYCOMET_LIVEMODE` `false`) | `comandes-staging` | `https://comandes-staging.barrakudesbegur.org/v1/paycomet/notifications` | waiting on Sabadell |
| Production | live (`PAYCOMET_LIVEMODE` `true`) | `comandes` | `https://comandes.barrakudesbegur.org/v1/paycomet/notifications` | waiting on Sabadell |

Local development has no terminal, so the API has a fake PAYCOMET page instead:
1. In `apps/api/.dev.vars`, set `PAYCOMET_API_TOKEN=fake`, any terminal number (digits), any account code and password, and `PUBLIC_ORIGIN=https://localhost:8787`. `PaymentRedirect.url` must be https, so the fake refuses to start on http.
2. Build the customer app (`npm run build -w @comandes/customer`), then run `npx wrangler dev --local-protocol https --cwd apps/api`. Accept the self-signed certificate once.
3. Switch the event to «Paycomet» in the member app. «Pagar ara» then opens `https://localhost:8787/v1/paycomet/fake/{ref}`, which shows the amount, «Pagar» and «Fallar». Each button sends a properly signed notification through the real handler, then goes to the return route.

The fake works only with `ENVIRONMENT=local` on a localhost origin. On staging or production the API switches PAYCOMET off and logs an error, and the fake's routes answer 404.

**The API's side**
- **REST:** `https://rest.paycomet.com`, with the key in the `PAYCOMET-API-TOKEN` header: `/v1/form` makes the payment page for one try, `/v1/payments/{order}/info` reads its state, `/v1/payments/{order}/refund` refunds (whole or in part).
- **The reference** (PAYCOMET's `order`): letters and digits, at most 20, new for every try. comandes shows it on the payment as `paycometOrder`, so a manager can find it in the panel.
- **Two routes outside the oRPC contract,** next to the Stripe webhook (`apps/api/src/integrations/routes.ts`):
  - `POST /v1/paycomet/notifications`: PAYCOMET's notification, a form POST, checked by `NotificationHash` = SHA-512 of `AccountCode + TpvID + TransactionType + Order + Amount + Currency + md5(password) + BankDateTime + Response`. It answers 200 quickly. A source IP outside PAYCOMET's list (below) is logged.
  - `GET /v1/paycomet/return/{ref}?r=ok|ko`: where PAYCOMET's page sends the customer (`urlOk`, `urlKo`). The API sets both on each payment, so there's nothing to set in the panel. It asks PAYCOMET for the payment's state, then redirects (302) to the order page (`/<slug>/comanda/<orderId>`), the pay page (`/<slug>/pagar/<payToken>`) or the API client's `returnUrl`, with `payment=ok|ko&orderId=…`.
- **PAYCOMET's notification IPs** (docs.paycomet.com › Notificación de la operación, checked 5 Dec): `99.81.26.182`, `99.80.172.90`, `99.81.94.3`. They may come from outside Spain: no firewall rule on the zone may block them.
- **Notifications have no documented retries,** so the room also asks PAYCOMET about each pending payment, at about 30 s, 2, 5, 15 and 30 minutes.

**The panel, per terminal (the user)**
1. **Notification URL:** Terminales › the terminal › Notificaciones: the terminal's URL above, notified by URL (an HTTP POST).
2. **The payment form's look:** Terminales › Formulario de pago: the CSS the lead provides, so the page looks like ours in light and dark. Not written yet.
3. **Methods:** Apple Pay, Google Pay and Bizum switched on (Sabadell does it on request). Apple Pay is «only for private companies»: Sabadell confirms an association qualifies.
4. **Fraud filters:** the per-IP limits relaxed. The API sends each customer's IP (`originalIp`), and at the venue customers pay on mobile data (it has no Wi-Fi), where many share a carrier's IPs.
5. **The API key:** for that terminal only, with Authorization, Refund and Query (secrets.md › PAYCOMET).

What's still to try on the sandbox (the return in an installed web app, the notification's details, how long a form lives, the minimum amount, refunds by API): `docs/plan-paycomet.md` › To check in the sandbox.

### Google (the reports in Google Sheets)

| What | Value |
|---|---|
| Project | `comandes-reports` (name "comandes reports"), created 30 Nov with the personal Google account `gcloud` is logged in to. No organization. |
| APIs enabled | Google Sheets API (`sheets.googleapis.com`), Google Drive API (`drive.googleapis.com`) |
| Service account | `comandes-sheets@comandes-reports.iam.gserviceaccount.com` ("comandes Sheets reports") |
| Keys | one, made 30 Nov (key id `4f83f68bad6a3d319e559d7bf4416aa2e088fa70`), in the gitignored `.secrets/google-sheets-key.json`; set on staging (secrets.md › `GOOGLE_SERVICE_ACCOUNT_KEY`) |
| Shared drive | `0ALn5Zkat2uZEUk9PVA` (the organization's; `comandes-sheets` is a member). The report template and each event's copy are at its root |
| Report template | «comandes · plantilla d'informe», `1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg` ([sheets-template.md](sheets-template.md)) |
| IAM roles on the project | none needed. The service account gets its access from its membership in the shared drive. |

No billing account is linked. The Sheets and Drive APIs don't need one.

A service account has no Drive storage of its own, so every file it creates must live in the shared drive. The code copies the template with `supportsAllDrives=true` and the shared drive as the parent.

## How to recreate

Run these from the repo root. Each one is safe to rerun: it fails if the thing already exists.

**D1**
```sh
npx wrangler d1 create comandes-staging --jurisdiction eu
npx wrangler d1 create comandes-production --jurisdiction eu
npx wrangler d1 info comandes-staging          # check: jurisdiction eu
```

**R2**
```sh
npx wrangler r2 bucket create comandes-staging-files --jurisdiction eu
npx wrangler r2 bucket create comandes-production-files --jurisdiction eu
npx wrangler r2 bucket dev-url get comandes-staging-files -J eu   # check: public access disabled
```
Undo: `npx wrangler r2 bucket delete <name> -J eu` (empty it first); `npx wrangler d1 delete <name>`.

**The update Workers' D1 and R2**, both in the EU jurisdiction, like the API's (the D1 logs each phone's random install id). Put a new D1's id in `apps/updates/wrangler.jsonc`, then deploy, which applies the migration:
```sh
npx wrangler d1 create comandes-staging-updates --jurisdiction eu
npx wrangler d1 create comandes-production-updates --jurisdiction eu
npx wrangler r2 bucket create comandes-updates-staging --jurisdiction eu
npx wrangler r2 bucket create comandes-updates --jurisdiction eu
npm run deploy:staging -w @comandes/updates
npm run deploy:production -w @comandes/updates
```
A new bucket starts empty: the phones then get no updates until the next publish, and no patches from their builds' bundles until `node scripts/member/build.ts --record-embedded <out dir>` records them again. The Worker needs its `PUBLISH_TOKEN` again only if the Worker itself was deleted.

**The Zero Trust list** (dashboard: Zero Trust › Reusable components › Lists › Create manual list)
- Name `comandes-external`, type **User Emails**, no entries, the description above. Save.
- Its id is in the URL of its edit page (`…/one/reusable-components/lists/<id>`).

**The Access app** (dashboard: Zero Trust › Access controls › Applications › Create new application › SaaS applications › OpenID Connect (OIDC))
1. Application: type `comandes` and pick it as a custom name.
2. Scopes: remove `groups`, keep `openid`, `email`, `profile`.
3. Redirect URLs: add the four above.
4. Turn on **Proof Key for Code Exchange (PKCE)**, then **Allow PKCE without Client Secret**.
5. Leave Advanced settings as they are: 5-minute access tokens, refresh tokens off, no additional OIDC flows.
6. Access policies: add the existing **Is Barrakudes official email**. Then **Create new policy**: name `Is in comandes-external list`, action Allow, Include › Email List › `comandes-external`. Save the policy.
7. Login methods: turn off "Accept all available identity providers", then tick One-time PIN and Google. Leave instant authentication off.
8. Save. The client id and the endpoints are on the app's page. A new app gets a **new client id**, so update `ACCESS_OIDC_CLIENT_ID` and `ACCESS_OIDC_ISSUER` (secrets.md) and the member app's config.

Never make "Login method = One-time PIN" an Include rule on its own: anyone with an inbox could log in.

Undo: delete the app, then the policy `Is in comandes-external list` (Access controls › Policies), then the list. Leave "Is Barrakudes official email" alone: quina-musical and Fitxes use it.

**Stripe**
```sh
stripe get /v1/account                                    # test mode: country, capabilities
stripe payment_method_domains create --domain-name=comandes-staging.barrakudesbegur.org   # test mode
stripe get /v1/payment_method_domains                     # check
stripe switch <account id> --live                         # live mode, then use `stripe get --live …`
stripe get --live /v1/payment_method_domains
stripe switch <account id>                                # back to test mode
stripe get /v1/payment_method_configurations              # the comandes one: which methods are on
```
To recreate the Payment Method Configuration, run the production command in [secrets.md](secrets.md) › `STRIPE_PAYMENT_METHOD_CONFIGURATION` without `--live`, then set the new id with `wrangler secret put STRIPE_PAYMENT_METHOD_CONFIGURATION --env staging` and in `apps/api/.dev.vars`.

**Google**
```sh
gcloud projects create comandes-reports --name="comandes reports"
gcloud services enable sheets.googleapis.com drive.googleapis.com --project=comandes-reports
gcloud iam service-accounts create comandes-sheets --project=comandes-reports \
  --display-name="comandes Sheets reports" \
  --description="Writes comandes' event reports into the organization's shared drive"
```
Google never reuses a deleted project's ID, so if the project is ever deleted, pick a new ID and update the service account's email everywhere.

## Needs the user

No sign-in, two-factor, CAPTCHA or terms screen came up during this setup. These steps are the user's because they cost money, need a secret only the user should see, or need a name only the user knows.

1. **Workers Paid.** The account is on Workers Free. The spec needs Paid before the night: Dashboard › Compute › Workers plans › Paid › Upgrade (5 USD a month, plus usage).
2. **The live Stripe restricted key, and the test one.** Creating a restricted key asks for two-factor verification. The exact permissions are in [secrets.md](secrets.md) › `STRIPE_SECRET_KEY`.
3. **The live Stripe webhook endpoint**, once the production Worker is deployed. The lead can create the test-mode one itself (secrets.md › `STRIPE_WEBHOOK_SECRET`).
4. **The Cloudflare API token for the Zero Trust list** (secrets.md › The Zero Trust list Worker). Cloudflare can't limit a token to one list: the only permission that edits lists is **Zero Trust: Edit**, which also edits Access apps. So it goes only into the separate `comandes-access-sync` Worker, which the production API reaches through a service binding. The secrets file explains how to keep the token as narrow as possible, plus an option that needs no token at all.
5. **The Google service account key:**
   ```sh
   gcloud iam service-accounts keys create ~/comandes-sheets-key.json \
     --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --project=comandes-reports
   ```
   Then put it into the Workers and delete the file (secrets.md › `GOOGLE_SERVICE_ACCOUNT_KEY`).
6. **The shared drive.** Name the organization's shared drive for the reports. Then:
   1. In Google Drive, open the shared drive › the drive name › **Manage members**.
   2. Add `comandes-sheets@comandes-reports.iam.gserviceaccount.com` as **Contributor** (it can add and edit files, but can't delete them or change members). Untick "Notify people".
   3. If Drive refuses an outside address: the project belongs to a personal Google account, so the service account is outside `barrakudesbegur.org`. A Workspace admin allows it in two places:
      - Admin console › Apps › Google Workspace › Drive and Docs › Sharing settings: sharing outside the organization allowed, at least to allowlisted domains, with `comandes-reports.iam.gserviceaccount.com` on the list;
      - the shared drive's own settings: "Allow people outside barrakudesbegur.org to access files" on.
   4. The drive's id is the last part of its URL (`https://drive.google.com/drive/folders/<id>`). It goes into `GOOGLE_SHARED_DRIVE_ID`.
7. **The Access client secret:** not needed, because Comandes is a public client with PKCE. If a confidential client is ever wanted (only the Worker exchanges codes, so it could hold one), press **Reset secret** on the app's page, copy it once, and `npx wrangler secret put ACCESS_OIDC_CLIENT_SECRET --env production --cwd apps/api`. That would also need code to send it.
8. **Expo, dormant since 5 Dec:** delete what it still holds, and replace the APNs key it has a copy of (mobile.md › [Done on 5 Dec](mobile.md#done-on-5-dec-no-expo-service-left), secrets.md › `APNS_PRIVATE_KEY`).
9. ~~PAYCOMET~~: dropped on 17 Dec. Nothing to do.
10. **The phones' secrets** (5 Dec): `APNS_PRIVATE_KEY`, `FCM_SERVICE_ACCOUNT` and the update Workers' `PUBLISH_TOKEN` are set (`scripts/worker-secrets-phones.sh`). Still to run: `! scripts/github-secrets.sh` for the GitHub environments `member-prova` and `member-release` (secrets.md › The phones' release secrets).

## Open points for the lead

- **The names in `apps/api/wrangler.jsonc` don't match** what exists: it says `comandes` (production D1), `comandes-files` and `comandes-files-staging`. The real names are `comandes-production`, `comandes-production-files` and `comandes-staging-files` (the snippet above).
- **Staging and production share the Access app and the `comandes-external` list.** That's fine for logging in, because Comandes itself decides who is a member (`POST /v1/auth/session` refuses anyone who isn't). But staging removing an invitation could remove an address that production still needs. Settled on 30 Nov: only production has the `comandes-access-sync` Worker and its binding, so staging never edits the list. If staging needs invitations, add a second list `comandes-external-staging` as a third Allow policy, with a `comandes-access-sync-staging` Worker of its own (secrets.md).
- **Apple Pay and the association file:** see Stripe above. The spec's note that Apple Pay "verifies once the deployed customer app serves Apple's domain-association file" looks outdated, because Stripe already shows it active.
