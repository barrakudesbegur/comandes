# Staging end to end (30 Nov 2026)

The first end-to-end run on **staging** (`comandes-staging.barrakudesbegur.org`, Stripe sandbox), one person and one browser, following the single-person scenarios of [rehearsal.md](rehearsal.md). Bugs found were fixed and redeployed the same day. What couldn't run on staging was run on an isolated local stack (below), with the same code.

## State of staging during the run

- **Workers Paid** is on: rooms write (an order placed and cancelled on «Assaig», 30 Nov ~13:55 UTC).
- **Stripe is off on staging.** `GET /v1/events/{id}` has no `stripe` block: `STRIPE_PUBLISHABLE_KEY` is still `disabled`, and the API turns Stripe on only when both keys are set (`src/env.ts`). So:
  - no card payment, pay QR, card refund or automatic refund can run;
  - the webhook endpoint (`we_…`, enabled, API version `2026-11-18.endive`) answers **503 `featureDisabled`** to every event. Other apps' PaymentIntents on the same sandbox keep failing delivery (`stripe events list`: `pending_webhooks=1`). Stripe retries for 3 days and may disable an endpoint that keeps failing, and emails about it.
- **Member sign-in on staging needs the user** (step 2 below).
- Deploys of the API and the member web build took the tree as it was, with other agents' uncommitted work.

## Needs the user

1. **The publishable key** (test mode, the same sandbox as the secret key and the webhook):
   ```sh
   npx wrangler secret put STRIPE_PUBLISHABLE_KEY --env staging --cwd apps/api
   ```
   Then `GET /v1/events/evt_01m8p7rf7cz88ny13ex10ybwdd` (with `Sec-Fetch-Site: same-origin`) shows `stripe`, and the webhook starts answering 200.
2. **A Google sign-in in Chrome.** The Chrome profile used by Claude in Chrome has no @barrakudesbegur.org account, so Access → Google stops at the account chooser and would need a password. Sign in to the org account in that Chrome profile once, or sign in on `https://equip-comandes-staging.barrakudesbegur.org` yourself.
3. **The first admin on staging.** No API makes one (the dev login's `admin` exists only locally; `production-data.ts --make-first-admin` is production-only). After the first sign-in, in D1:
   ```sh
   npx wrangler d1 execute DB --remote --env staging --cwd apps/api \
     --command "UPDATE members SET admin = 1 WHERE email = '<your address>'"
   ```
   Then set a PIN in the app.

With 1–3 done, rerun the rows marked *blocked*.

## Results

| # | Scenario | Result | Notes |
|---|---|---|---|
| 1 | Member web build deployed and loads | **Pass** | `npm run deploy:member-web:staging`. CSP, HSTS, `X-Frame-Options: DENY` present. One 500 right after the deploy, gone in seconds. |
| 2 | Sign-in through Access with Google | **Blocked** | Access shows «Log in to comandes» and hands over to Google; no org account in the profile (above). The popup opens a separate window; cancelling it shows «No s'ha acabat d'entrar». CORS and `GET /v1/auth/config` from the member origin are right. |
| 3a | Customer app: order to the table, pay later | **Pass** | `/assaig/t/kg1ny` remembers table 3, cart, «Demanar i pagar 1,50 € després», order 1 «Rebuda». |
| 3b | Customer app: pay now, card 4242 | **Blocked** | Stripe off. The cart says «Ara no es pot pagar amb el mòbil» and offers paying later only. |
| 3c | Unpaid-order limit | **Pass** | With one open unpaid order: «Ja tens una comanda sense pagar», button disabled. |
| 4 | Bar view: «Llest» | Staging blocked · **local pass** | Arrival animation, masonry, ready shelf, toast with «Desfer». |
| 5 | «Per portar», handover, ID check | Staging blocked · **local pass** | Delivery to table 4: «M'ho emporto», «+18 · Demana el DNI», «No ha passat el DNI» removes the beer (`idCheckFailed`, no PIN), cash 3,00 € with 5 € given shows 2,00 € change, order delivered. |
| 6 | Pay QR paid with a test card | **Blocked** | Stripe off. The charge sheet greys out «QR per pagar»: «Els pagaments amb targeta no estan activats». |
| 7 | Refund with a manager PIN | **Fail** | The member app has **no refund action** for a paid order once handed over (open issue 1). The PIN approval itself passes: on the shared tablet, «Comandes de clients» asks for a manager. A wrong PIN gives «PIN incorrecte · queden 4 intents», then the right PIN pauses ordering and customers get `orderingPaused`. That needed fix 2. |
| 8a | Customer cancels an unpaid order | **Pass** | «Segur que la vols cancel·lar?» → «Cancel·lada · L'has cancel·lada tu». The ready board drops it at once. |
| 8b | Customer cancels a paid order (automatic refund) | **Blocked** | Stripe off. |
| 9 | Ready board | **Pass** | Staging `/assaig/llestes`: «En preparació» follows live. Locally: «Llest» shows the number big («Acaba de sortir»). «En preparació» lists pickup numbers, not deliveries (as designed). |
| 10a | Sold out, from quina's key | **Pass** | «Cartró normal» set unavailable or sold out: the customer menu greys it live, the open cart marks it «S'ha esgotat» and disables ordering, and the API refuses it (`409 soldOut`). Restored to «Disponible», 15,00 €. |
| 10b | Sold out, from the manager tools | **Local pass** | After fix 4 (the entry screen crashed). «Esgotat» shows on the customer menu at once; back to «Disponible». |
| 11 | quina's `csk_` PATCHes the card entries | **Pass** | Price 13,00 € with «Durant la quina», then back. Scopes hold: another entry gives 403 «scopes don't cover that», `customerVisible` gives 403. |
| 12 | Stripe CLI: PaymentIntents, refunds, webhooks | **Blocked** | Nothing of Comandes' in the sandbox (Stripe off). The webhook endpoint is registered; deliveries fail with 503 until step 1. |

## Fixed and deployed

1. **Members were signed out an hour after signing in (critical).**
   - The apps send the access token on every call, the refresh included. The web's access cookie even lives as long as the refresh cookie.
   - `resolveCaller` refused any expired or ended access token with 401 before the refresh procedure ran. So the refresh failed and the member was signed out: web (cookie) and native (bearer) alike, the bar tablet included.
   - A stale cookie also blocked signing in again, and `GET /auth/config`.
   - Fix: `/v1/auth/config`, `/session`, `/refresh` and `/dev-session` ignore the member's access token (`app.ts`, `auth/caller.ts`). The refresh checks the CSRF header itself when it reads the cookie (`procedures/auth.ts`).
   - Tests: `apps/api/test/auth.test.ts`. Reproduced locally first (expired access → refresh 401), verified after (200). On staging, an ended token no longer refuses `/auth/config`.
2. **Shared tablet: the name picker and «Qui ho aprova?» had nobody to show.**
   - A shared device had to name the acting member on every request, but the client sends it only on changes.
   - So every read failed with 403 (roster, orders, order detail, menu, stations, settings, assignments). The bar view worked only from the socket snapshot and the cache, and a freshly enrolled tablet had an empty roster.
   - Fix: the roster is readable by a shared device without naming anyone, for its own event only (`getRoster`, `authorizeMember`'s `requireActing`). The client sends the picked member on reads too (`packages/client`), so other reads run with that member's own permissions.
   - The API test that asserted the 403 was wrong and is corrected; the client test is updated.
3. **Bar shelf: «Recollida» handed over an unpaid pickup without charging it.**
   - The customer app offers «Pagar en recollir-la», but the bar view had no way to take that money.
   - Fix: «Recollida» on a pickup that still owes opens the charge sheet. Once paid, it's handed over with the usual «Desfer» window (`bar/BarView.tsx`).
   - Verified locally: order 4, cash, «Comanda 4 recollida», then paid and handed over in the API.
4. **The manager's menu entry crashed after the bar view (`stations.map is not a function`).**
   - The bar cached the raw `{ items }` and `{ members }` responses under the keys the manager tools and orders screens use for plain arrays.
   - Fix: the bar caches the arrays too (`bar/queries.ts`, `DemoBar.tsx`). The persisted cache's buster moves to `+2`, so no device keeps the old shape.

Staging API: version `ee297f07`. Member web: version `9625615b`. Checks: API 201 tests, client 81, member 176; typecheck, lint and format clean on the files touched.

## Open issues

2. **Stripe off on staging** (user step 1). Meanwhile the webhook endpoint fails every delivery.

Fixed on 30 Nov (checked on a local API and the member web in Chrome, then deployed to staging):
1. **Refunds in the member app.** Every order that took money, in any state, offers «Retornar» in its detail: lines (some of a line's units too) or an amount, the reason, how it goes back (cash out of this device's box, card through Stripe and pending until its webhook, the datàfon by hand), then «Retorn fet». A manager on their own phone confirms; a shared tablet, or a member who isn't a manager, gets the PIN pad that shows who approves. Closed orders are under Comandes › «Tancades»; the bar view has «Cobrades» for counter sales. Unblocks rehearsal 2.1–2.3 and 10.1.
3. **Copy:** a shared tablet's cash success says the station's box («a la caixa de la Barra»).
4. **Manager tools on a shared tablet** say «Cal un responsable» with «Posar el PIN» on every manage screen; a manager's PIN opens them for the member picked. Any screen of the event now reads in the picked member's name after a reload (the 403 on `menu/entries` was the missing acting member).
5. **quina's `csk_`** (`orders` scope) reads only the orders placed through its own API client, like its webhooks; anything else is `notFound`.
6. **Staging's `MEMBER_WEB_ORIGINS`** no longer lists `http://localhost:8081`.

## The local stack used for member scenarios

Isolated from other agents (the load test uses :8788, the seed :8787):
- API: `wrangler dev --port 8795 --persist-to <scratch>/state --var PUBLIC_ORIGIN:http://localhost:8795 --var MEMBER_WEB_ORIGINS:http://localhost:8096` (in `apps/api`), after `wrangler d1 migrations apply DB --local --persist-to <scratch>/state`.
- Seeded with `POST /v1/internal/seed` (header `Comandes-Seed-Token`), not `npm run seed:local`, which would overwrite `.secrets/quina-local.json`.
- Member web: `EXPO_PUBLIC_API_ORIGIN=http://localhost:8795 npx expo start --web --port 8096` (in `apps/member`). `CI=1` turns off file watching, so restart it after a change.
- Sign-in: «Entrada de prova» with a fake @barrakudesbegur.org address, made admin in local D1. The bar tablet came from «Fer-la compartida».
- Stripe stays off locally too (`.dev.vars`).
