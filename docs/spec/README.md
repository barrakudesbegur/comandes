# comandes: the spec

comandes takes and tracks orders and payments at Barrakudes' events. This spec is what the user and the design interview of 29–30 Nov 2026 agreed. It's the input for the mockups and for the implementation plan.

- [domain.md](domain.md): what comandes keeps, its rules, and how orders move
- [api.md](api.md): the public API outline
- [screens.md](screens.md): the screens of each app
- [../../GLOSSARY.md](../../GLOSSARY.md): the terms, which every doc and screen uses
- [../adr/](../adr/): the decisions and why they were made
- [../research/2026-11-29-findings.md](../research/2026-11-29-findings.md): the research behind them, with sources

## Scope

- **One organization, many events** (ADR 0001). The first event is the Quina Musical, on 27 Dec 2026.
- **Token parties:** at big parties, comandes sells the drink tokens like any other product, at the till. The swap at the bar stays physical, and Barrakudes' Fitxes app keeps tracking the tokens. Recording swaps is for later (domain.md › Not in v1).
- **The full scope is for that night.** The user wants it all, and some parts are switched off if their approval doesn't arrive in time.
- **Apps:**
  - the **member app**: Expo, for iOS, Android and the web, with a phone layout and the tablet **bar view** (ADR 0006);
  - the **customer app**: a generic web app;
  - the **ready board**;
  - the API, used first by the **quina player app**.
- **Not in v1:**
  - invoices (ADR 0008);
  - the warehouse;
  - Bizum in person, tips, combos (Bizum on the phone comes with the bank's page, Redsys's or PAYCOMET's);
  - moving cash between boxes;
  - recording card numbers (that stays in quina's console);
  - a local server for outages (ADR 0007).

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    MA[Member app<br/>iOS · Android · web]
    CA[Customer app<br/>web]
    RB[Ready board<br/>web]
    QP[Quina player app<br/>quina-musical]
  end
  subgraph Cloudflare["Cloudflare (EU)"]
    W[Worker<br/>REST /v1 · auth · CORS · routing]
    DO[(EventRoom<br/>one Durable Object per event<br/>SQLite)]
    D1[(D1<br/>members · catalog · events · clients)]
    R2[(R2<br/>photos · exports · archives)]
    UP[Update Workers<br/>signed phone updates · R2 · D1]
  end
  QC[quina cloud]
  ST[Stripe]
  RS[Redsys<br/>Banco Sabadell]
  PC[PAYCOMET<br/>Banco Sabadell]
  AC[Cloudflare Access<br/>Google · email code]
  GS[Google Sheets]
  AP[APNs · FCM]
  MA -- REST · WebSocket --> W
  CA -- REST · SSE --> W
  RB -- SSE --> W
  QP -- REST · SSE --> W
  QC -- REST, secret key --> W
  W --> DO
  W --> D1
  DO --> R2
  W -- webhooks --> QC
  QC -- Web Push --> QP
  W -- Web Push --> CA
  DO -- push --> AP --> MA
  MA -- updates --> UP
  MA -- Tap to Pay SDK --> ST
  CA -- Stripe.js --> ST
  QP -- Stripe.js --> ST
  ST -- webhooks --> W
  CA -- its page --> PC
  QP -- its page --> PC
  W -- REST --> PC
  PC -- notifications --> W
  CA -- its page, through ours --> RS
  QP -- its page, through ours --> RS
  W -- REST · SOAP --> RS
  RS -- notifications --> W
  MA -- login --> AC
  W -- ID token check --> AC
  DO -- sheet refresh --> GS
```

- **One Worker** serves the API, checks sessions and keys, applies CORS and rate limits, and routes everything event-scoped to that event's Durable Object (ADR 0003).
- **`EventRoom`**, one Durable Object per event, using SQLite:
  - It's the only writer for the event's data.
  - It keeps the event log (`seq`) that feeds the member WebSockets (hibernated), the SSE streams and the webhook outbox.
  - Its alarms handle webhook retries, the expiry of orders paid now, the sheet refresh every 5 minutes, and closing tasks.
- **D1** holds what spans events. **R2** holds files.
- **The update Workers** (`apps/updates`, one per environment) serve the member app's over-the-air updates, signed on the laptop (ADR 0016). They're apart from the API, so an API deploy never touches the hotfix path.
- Everything is created in the EU jurisdiction, on the same account as quina-musical, on **Workers Paid**.
- **No deploys while an event is open**, because a deploy drops the hibernated sockets.

### Hostnames (a proposal; easy to change)
- **`comandes.barrakudesbegur.org`:**
  - the customer app, with table links such as `/<event>/t/<tableId>` and pay links;
  - the ready board, at `/<event>/llestes`;
  - the API at `/v1`, its docs at `/v1/docs`, and `/v1/openapi.json`.
- **The member app's web build:** on a hostname of its own, so its sessions never share an origin with customer pages. The name is still to pick, e.g. `equip-comandes.barrakudesbegur.org`.

## Stack

All of these versions were checked at the end of Nov 2026. Pin exact versions, and re-check them when the build starts.

- **Monorepo:** npm workspaces, as in quina-musical. Node 26, TypeScript 5.9, `strict`, erasable syntax only. Exact versions pinned (`save-exact`).
- **`packages/domain`:** pure TypeScript, shared by the API and the apps:
  - pricing and totals;
  - the order state machine;
  - the order-number allocator;
  - the change calculator;
  - the permission checks.
- **`packages/contract`:**
  - Zod 4 schemas plus an oRPC contract;
  - the build makes `openapi.json` (OpenAPI 3.1, with an extra 3.2 file for the SSE item schemas);
  - oasdiff runs in CI.
  - oRPC should be on the stable line, moving to v2 when it's released. Fallback: Hono with `@hono/zod-openapi`.
- **`packages/client`:**
  - a framework-free typed client: fetch, plus SSE with reconnect and catch-up by `seq`;
  - published to npm, so quina-musical and outside apps can use it;
  - anyone else can generate a client from `openapi.json`, for example with Orval.
- **`apps/api`:**
  - a Cloudflare Worker (wrangler 4), with `EventRoom`, D1, R2 and the rate-limit binding;
  - Hono for routing glue, CORS and the raw Stripe webhook route;
  - `jose` for JWTs;
  - stripe-node with the fetch client;
  - fetch to PAYCOMET's REST API, and to Redsys's REST API and query service, with Zod on every response;
  - a WebCrypto Web Push library, such as `@pushforge/builder`;
  - tests with vitest and `@cloudflare/vitest-pool-workers`.
- **`apps/member`:**
  - Expo SDK 58 (RN 0.88, New Architecture), with SDK 59 when it's stable;
  - Expo Router;
  - TanStack Query v5, with persisted mutations to ride out brief drops (ADR 0007);
  - expo-auth-session with PKCE against Access, expo-secure-store and expo-notifications;
  - expo-updates against our own update server, with signed updates (ADR 0016); builds and store uploads by our own scripts, on the Mac and in GitHub Actions;
  - `@stripe/stripe-terminal-react-native` 6.x, in native builds only, behind a runtime switch;
  - react-native-svg, gesture-handler and reanimated for the venue map;
  - the web build through react-native-web.
- **`apps/customer`:**
  - Svelte 5 with Vite, the same stack as the quina player app, so it's small on a crowded 5G network and doubles as the reference client;
  - Stripe.js with the Express Checkout Element and the Payment Element, or a redirect to the bank's page, Redsys's or PAYCOMET's (ADR 0015, 0017);
  - a service worker for Web Push;
  - the ready board as a route.

## Integrations

**Stripe** (the Barrakudes account)
- **Terminal:**
  - one Location per event, at its venue address;
  - connection tokens;
  - `card_present` PaymentIntents confirmed on the device;
  - Tap to Pay on Android and on iPhone, each switched on per platform when allowed.
- **Online:** PaymentIntents with automatic payment methods (cards, Apple Pay, Google Pay). Used while the event's online provider is Stripe, by API clients that don't ask for a bank's page, and as the fallback when the bank's page can't start a payment.
- **Payment-method domains:** `quina.barrakudesbegur.org` is registered, and Stripe shows Apple Pay and Google Pay active on it (30 Nov 2026). `comandes.barrakudesbegur.org` was registered by the user on 30 Nov 2026. Apple Pay on it verifies once the deployed customer app serves Apple's domain-association file.
- **Webhooks:** payment intents, refunds, and payments from Stripe's own Terminal app, matched by note.
- **The stopgap if iPhone Tap to Pay isn't approved in time:** members use Stripe's Terminal app with the **Terminal Operator** role, which can take payments only, with no refunds and no Dashboard.

**Redsys** (Banco Sabadell's TPV Virtual Redsys, ADR 0017): the default
- **Online only, and the default.** An event without a manager's choice pays on Redsys wherever Redsys is set up (its three secrets), and with Stripe otherwise. «Pagar ara» places the order and sends the customer to comandes' own page `/v1/redsys/pay/{ref}`, which posts the signed form to Redsys's page at once (Redsys opens only from a form POST). There they pay by card or Bizum, and come back to their order. The bank doesn't offer Apple Pay or Google Pay (18 Dec).
- **Signatures:** `HMAC_SHA512_V2` (WebCrypto) for the form and REST refunds; `HMAC_SHA256_V1` (3DES from workerd's `node:crypto`) for the query service, its only version.
- **Notifications:** a signed form POST to `/v1/redsys/notifications`. It's the source of truth; the return's signed fields are an early copy; tries whose notification doesn't come are polled through the query service (Consulta SOAP).
- **Refunds:** REST (`trataPeticionREST`, type 3). No idempotency key, so a refund is recorded as being tried and the query is asked before any retry.
- **Kept cards** (ADR 0020, `REDSYS_SAVED_CARDS`): a customer may keep the card they pay with on Redsys's page (pay-by-reference). Their later payments are one tap over REST with the reference, plus their bank's 3-D Secure check on Redsys's page when it asks. Both the customer app and Quina use the event’s `redsys.savedCards` flag. Saving a card requires an explicit opt-in.
- **The card form on our own page** (ADR 0021, `REDSYS_CARD_FORM`): the customer types the card in Redsys's frame inside our page (inSite), and comandes pays over REST with the operation id it gives. comandes runs the bank's check itself (`/v1/redsys/check/{ref}`). Both apps follow the event's `redsys.cardForm`, and go to Redsys's page where the frame can't be shown.
- **A key that doesn't work** (the probe, at most every 10 minutes) makes Redsys unavailable: Stripe takes the payments.
- **Terminals:** Redsys's public test terminal or Sabadell's test one on staging, Sabadell's live one on production. Secrets and settings: `docs/ops/` (secrets.md, infra.md). Plan: `docs/plan-redsys.md`.

**PAYCOMET** (Banco Sabadell's other TPV Virtual, ADR 0015): **dropped on 17 Dec 2026**, for its fixed monthly fee. The code is still there, off; this describes it until it's removed
- **Online only.** While an event's online provider is PAYCOMET, «Pagar ara» places the order and sends the customer to PAYCOMET's own page, where they pay by card, Apple Pay, Google Pay or Bizum, and back to their order.
- **The provider is per event.** A manager switches it in the member app («Pagaments en línia»), and the next «Pagar ara» uses it, with no deploy. Stripe stays set up, for the switch and the fallback.
- **REST:** a form per payment (`/v1/form`), its state (`/info`) and refunds, with an API key.
- **Notifications:** a signed form POST to `/v1/paycomet/notifications`, one URL per terminal. It's the source of truth; payments whose notification doesn't come are polled.
- **Terminals:** a sandbox one for staging and a production one, from Sabadell. The secrets and panel settings are in `docs/ops/` (secrets.md, infra.md).
- **In person: nothing.** Tap to Pay and Stripe's Terminal app stay on Stripe; cash and the external card terminals never used a provider.

**Cloudflare Access** (ADR 0005)
- One Access for SaaS OIDC app, "comandes", a public client with PKCE.
- Policy: the existing "Is Barrakudes official email" (Google), **or** an email in the Zero Trust list "comandes-external" (one-time code).
- comandes edits that list with an API token limited to it, kept as a Worker secret.

**Google Sheets**
- A service account is a member of the organization's shared drive.
- For each event, comandes copies the template spreadsheet into the shared drive and overwrites its data tabs: while the event is open, and once more at close.
- The template's charts and formatting update from that data.

**Push**
- **Member app:** the event's room sends straight to Apple (APNs) and Google (FCM), in Expo's payload format (ADR 0016). No push goes through Expo.
- **Customer app:** Web Push with comandes' VAPID keys.
- **The quina player app:** gets its pushes from quina's cloud, which acts on comandes' webhooks. comandes never pushes to it.

**quina-musical** (ADR 0004)
- **Card entries:** two menu entries, «Cartró normal» and «Cartró especial», because availability is set per entry. Normal cards stop being sold before the Especial, while the special card sells all night. quina's cloud sets their price and availability with a secret key whose scope is limited to them. Members can override both.
- **Webhooks:** quina's cloud receives order webhooks and sends the pushes.
- **Table QRs:** quina's links are `quina.barrakudesbegur.org/26/t/<tableId>`.
  - The phone saves the table id and shows the label from `GET /events/{id}/tables`.
  - The player sends `tableId` with each delivery order.
  - Table ids are short and survive copying the venue map, so QRs printed for the Quina also work at the Assaig rehearsal and at later events that copy the map.
- **When cards can be sold:** never during a round, except a card type that doesn't play that round. Between rounds, a card sells at the coming round's price. quina's cloud sets this with the `unavailable` availability.
- **Customers:** the player stores the customer token in localStorage, plus a cookie copy.

## Dates (a proposal; the user will adjust them)

| When | What |
|---|---|
| Mon 14 Dec | API spec frozen. quina builds against a mock made from it. |
| Thu 17 Dec | Staging running in Stripe test mode and on Redsys's test terminal, for quina's end-to-end tests and real-phone tests of Apple Pay and Google Pay |
| Sun 20 Dec | A live 1 € payment and refund with Redsys and with Stripe |
| Thu 17 Dec | Joint rehearsal of quina and comandes by video call, on the real server with live payments (Redsys and Stripe), on a separate event, «Assaig 17 desembre». Small real payments are refunded afterwards. There's no rehearsal on 22 Dec. |
| Sun 27 Dec, morning | Tests in the venue, before opening to the public |
| Sun 27 Dec | The Quina Musical: card sales from 17:00, the start at 18:00 |

## Risks and open points

**Approvals and platform**
- **Apple Tap to Pay:**
  - It was thought to need the Barrakudes organization account, which is pending. On 1 Dec the entitlement was requested from the personal team instead, for the TestFlight app (docs/ops/mobile.md › 5d).
  - Then come the development approval (1–2 days) and the publishing approval (1–2 weeks, plus feedback rounds).
  - Until then, iPhones run TestFlight builds from the personal account with Tap to Pay off, and the Stripe Terminal app is the stopgap.
- **Android Tap to Pay in Spain is a Stripe public preview.** Do a live-mode payment from a Play-installed build early, because of issue #1124.
- **Some volunteers' phones won't qualify.** They need Android 13+, a recent security patch, Google services, and Developer options off. Those members use cash, the pay QR or the Sabadell terminals.
- **Apple Pay inside in-app browsers** (Google Lens, Instagram) may not appear. The card form on the same page covers it.

**Redsys** (docs/plan-redsys.md)
- **Sabadell is the critical path:** the test and live terminals, Bizum, Apple Pay and Google Pay switched on, refunds by REST and the query service allowed. If they're late, the Quina runs on Stripe and nothing else changes.
- **Sabadell's default «velocity checks»** block an IP or a card after 3 payments in 24 hours: customers pay on mobile data (the venue has no Wi-Fi) behind carriers' shared IPs, so they must be lifted, in writing, and tested live.
- **quina** reads the new values leniently (its copy was checked on 9 Dec): `Payment.provider` and `redsysOrder` are dropped, `Refund.route` is an open enum.

**Cloudflare**
- **Access seats:** 50 free, shared with the other projects. About 22 members today.
- **Workers Paid** must be on before the night.

**Tax**
- **Verifactu:** RDL 43/2026 still needs Congress's ratification. If it fails, the deadline is 1 Jan 2027. That matters only if comandes ever issues invoices (ADR 0008).
- **The VAT rate for drinks:** 10%, or 21% if it counts as a show. It's set per menu entry, and the gestor confirms.

**Scope**
- The full scope by 27 Dec is large. The implementation plan orders the work so the order-to-payment path, the bar view and the quina API are solid first.
