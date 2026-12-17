# Production

What's live on production, what's set, and what the user still has to do before the Quina Musical (27 Dec). Written on 30 Nov 2026, the day of the first production deploy. How to deploy is in [deploy.md](deploy.md), the secrets in [secrets.md](secrets.md), the resources in [infra.md](infra.md).

No secret, account id, NIF or person's name is written here.

## What's live

| What | Worker | Where | Version on 30 Nov |
|---|---|---|---|
| The API (`/v1`), the customer app, the ready board | `comandes` | `https://comandes.barrakudesbegur.org` | tag `981adcd6e640-dirty` |
| The member app's web build | `comandes-equip` | `https://equip-comandes.barrakudesbegur.org` | tag `981adcd6e640-dirty` |
| The Zero Trust list Worker | `comandes-access-sync` | none (only the API's `ACCESS_SYNC` binding) | first deploy |

- **The tag ends in `-dirty`:** both run commit `981adcd` exactly, deployed with `--allow-dirty` because the tree also held other agents' uncommitted files that don't ship (a test, docs). The first deploy, at `e639098` plus then-uncommitted `apps/api` work, was replaced by it.
- **D1** `comandes-production`: migrations 0001 to 0004 applied. **R2** `comandes-production-files`: the illustrations go in when the data is loaded (below).
- **Vars:** `TAP_TO_PAY_PLATFORMS` is `android`: Tap to Pay on Android phones; iPhones wait for Apple's entitlement. `PAYCOMET_LIVEMODE` is `true` from the deploy that brings PAYCOMET (ADR 0015), and `REDSYS_LIVEMODE` `true` (with `REDSYS_SIGNATURE_VERSION` `HMAC_SHA512_V2`) from the deploy that brings Redsys (ADR 0017).
- **Smoke test, 30 Nov:** `/v1/health` answers `{"status":"ok"}`; `/v1/openapi.json`, `/v1/docs`, the customer app and `/v1/auth/config` (the Access issuer and client id) answer 200; `/v1/events` without a session answers 401. The member web build loads its sign-in screen, with the CSP for production's API, HSTS and `X-Frame-Options: DENY`.

## What's set

**The API Worker `comandes`** (`npx wrangler secret list --env production --cwd apps/api`):

| Secret | Value |
|---|---|
| `SESSION_PEPPER`, `PIN_PEPPER` | generated (48 random bytes each). **Keep them:** changing either ends every session or every PIN |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | a generated P-256 pair, made with Node's crypto in the formats the API reads. **Keep it:** a new pair breaks every customer's push subscription |
| `VAPID_SUBJECT` | `https://comandes.barrakudesbegur.org` |
| `ACCESS_OIDC_ISSUER`, `ACCESS_OIDC_CLIENT_ID` | the Access app `comandes` (infra.md) |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | the same `comandes-sheets` key as staging (`.secrets/google-sheets-key.json`): revoking it stops both. secrets.md has the command for a key of production's own |
| `GOOGLE_SHARED_DRIVE_ID`, `GOOGLE_SHEETS_TEMPLATE_ID` | the reports' shared drive and template (sheets-template.md), the same as staging |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | `disabled`: card payments and Terminal answer `featureDisabled` |
| `STRIPE_PAYMENT_METHOD_CONFIGURATION` | not set: online payments stay off even with the keys |
| `EXPO_ACCESS_TOKEN` | `disabled`, and unused since Expo Push went on 5 Dec: to delete (secrets.md › Gone since 5 Dec) |
| `APNS_PRIVATE_KEY`, `FCM_SERVICE_ACCOUNT` | set 5 Dec (`scripts/worker-secrets-phones.sh`): push straight to Apple and Google (mobile.md › Push) |
| `PAYCOMET_API_TOKEN`, `PAYCOMET_TERMINAL`, `PAYCOMET_ACCOUNT_CODE`, `PAYCOMET_PASSWORD` | not set (5 Dec): PAYCOMET is off, and customers pay with Stripe. They come with Sabadell's production terminal |
| `REDSYS_MERCHANT_CODE`, `REDSYS_TERMINAL`, `REDSYS_SECRET_KEY` | not set (9 Dec): Redsys is off, and events pay with Stripe. They come with Sabadell's live Redsys terminal; the third makes Redsys every event's default (secrets.md › Redsys) |
| `SEED_TOKEN` | **not set, ever.** Production can't be seeded |

**`comandes-access-sync`:** `ZERO_TRUST_LIST_ID` and `ZERO_TRUST_ACCOUNT_ID` are set. `ZERO_TRUST_API_TOKEN` isn't, so every call is a logged no-op: inviting an external member doesn't add them to Access's list yet.

## The first admin

The API never makes an admin by itself: an `@barrakudesbegur.org` address becomes a member at its first sign-in, but not an admin, and only an admin can make another. So the first one is made once, in D1, by the loader below (`--make-first-admin`). Its one statement promotes the member who just signed in, only if they're an `@barrakudesbegur.org` member and nobody is an admin yet. After that, admins are made in the app (Administració › Membres).

## Loading the data (the user)

The first load ran on 30 Nov with the mockups' menu (`.secrets/quina-production.json` is from it). The organizers' real menu (below) goes in by running it again. It needs an admin's sign-in, so the user runs it. From the repo root, on the laptop where wrangler is logged in:

```sh
npm run deploy:production   # first: the combination names need migration 0006 and the API that reads them
node apps/api/scripts/production-data.ts
```

Add `--make-first-admin` only if nobody is an admin yet.

1. Port 8081 must be free (stop Expo's dev server first): the script listens on `http://localhost:8081/auth`, a redirect the Access app allows.
2. It prints a link. Open it in the browser where your `@barrakudesbegur.org` Google account is signed in, and pick «Google · Compte personal Barrakudes». The page then says «Fet. Ja pots tancar la pestanya.»
3. It loads, through the admin API with your session (ended at the end):
   - **the organization** from `.secrets/organization-production.json` (gitignored, mode 600, already there): the legal name the user gave, the NIF, and the address and contact email from barrakudesbegur.org's own page. The NIF is in that file only, never in git;
   - **the illustrations and icons** from `design/`;
   - **the catalog:** `src/seed/quina.ts`'s six categories (tones and icons) and the organizers' fourteen products of 30 Nov: Aigua, Refresc (seven variants), Clara, Birra (Estrella, Daura), Combinat («Alcohol» and «Amb què?», Red Bull +1 €, six named combinations), Xarrup («Què?»: the same spirits as Combinat), Vi blanc, Patates xips (Ruedas, Caseras), Barreja de fruits secs, Crispetes, Palitos, fuet i formatge, Bikini (four variants), and the two cards. The mockups' extras (Free Damm, Tall de pizza, Cafè, Aigua amb gas, Cava, Entrepà de fuet, Gelat) are archived;
   - **two draft events:** «Assaig» (`assaig-2026`, 22 Dec) and «Quina Musical» (`quina-2026`, 27 Dec), both starting at 20:00 Begur time as a placeholder, each with the stations «Barra» (prepares) and «Cartrons» (doesn't), the fourteen menu entries (the two cards at «Cartrons»), and quina's table link `https://quina.barrakudesbegur.org/26/t/{tableId}`. No venue address and no venue map;
   - **quina's API client** (`cpk_`, a `csk_` scoped to «Cartró normal» and «Cartró especial», the `cpr_` proof key) and its **webhook endpoint** `https://quina.barrakudesbegur.org/hooks/comandes` with the seven event types. They go to `.secrets/quina-production.json` (mode 600), in the same shape as `quina-staging.json`, and never to the screen.
4. It can run again, after any change to `src/seed/quina.ts`, and brings the catalog and both menus in line with it:
   - Products, variants, option groups and options are found by name (or a `formerNames` one, so «Cervesa» becomes «Birra») and keep their ids. What differs is updated, what's missing is added, and the retired products are archived and taken off the menus.
   - A menu entry whose prices or place differ is patched, and its price history records it. One whose product changed shape is taken off and added again: a new entry id, the same availability, and orders keep their snapshots.
   - The two card entries are quina's: they're only moved to «Cartrons», never repriced.
   - Events, stations, quina's client and its endpoint are kept (by slug, name or URL), and so are the file's keys. `--rotate-quina-secrets` makes a new proof key and signing secret.
   - A rerun also undoes price changes made in the app to anything but the cards.
   - It prints what it changed, for example `14 products (2 added, 7 updated, 7 archived)` and `14 menu entries (2 added, 2 updated, 7 made again, 2 removed)`.

Tested on 30 Nov against local Workers (`--origin http://localhost:<port> --dev-login <email>`, local only, writing `.secrets/quina-local-production-data.json`):
- a fresh state loaded by the previous version of the script, with a card repriced and Crispetes sold out, as quina and a manager would;
- then this version, twice. The first run reshaped everything: the card kept quina's price and moved to «Cartrons», and Crispetes stayed sold out. The second run changed nothing.

Then hand `.secrets/quina-production.json` to the quina session, as for staging. Its event ids and card entry ids don't change.

## The venue map (the user)

The Quina venue is data, not drawing: `packages/domain/src/quina-venue.ts` has the map the user described on 1 Dec (the member app's dev fake serves it too), and `apps/api/scripts/quina-venue.ts` saves it to one event through the API (`PUT /v1/events/{id}/venue-map` with `If-Match`), signed in as a manager of the event or an admin.

- **The map:** 360 × 388 map units. Five long tables of five, each table a rectangle 56 × 52 (rotation 0), touching end to end: columns A to E from the left (centres x = 40, 110, 180, 250, 320), rows 1 to 5 from the top (y = 90, 142, 194, 246, 298), so A1 is the left table nearest the stage and E5 the right one nearest the bar. Three bands along the edges: «Premis» (icon `prizes`, centre 92, 28, 168 × 40) and «Escenari» (`stage`, 268, 28, 168 × 40) at the top, «Barra» (`bar`, 180, 360, 344 × 40) along the bottom. No areas. Every table stays 44 px or more on a 360 px phone.
- **Ids:** each table gets a fresh 5-character id, kept forever. A rerun keeps the ids of the tables and landmarks it finds by label, so it's safe to run again: a map that's already this one isn't saved (the version stays).
- **Only after the API that knows sized landmarks is deployed** (`npm run deploy:production`): an older API would drop the bands' size.

From the repo root, on the laptop, with port 8081 free (stop Expo's dev server first), as for the data:

```sh
node apps/api/scripts/quina-venue.ts --event quina-2026 --dry-run   # what it would do
node apps/api/scripts/quina-venue.ts --event quina-2026
```

1. It prints a link. Open it in the browser where your `@barrakudesbegur.org` Google account is signed in, and pick «Google · Compte personal Barrakudes» (Access, as `production-data.ts` does). The session ends when the script does.
2. It prints the map it found, how many tables keep their id and how many are new, and saves. Then it lists each table's id by label (A1 `k7m2q`, …): the QR codes are printed from the map builder's «Imprimir QR», which uses the same ids.
3. If the event's map has tables the Quina map doesn't (a test map, say), it stops before saving: their ids would be retired and their QR codes stop working. Add `--replace` once you're sure.
4. «Assaig» gets the same map, with the same table ids, by copying it from «Quina Musical» («Copiar d'un altre esdeveniment» in Assaig's «Mapa del recinte»), not by running the script on it, which would give it other ids.

`--origin https://comandes-staging.barrakudesbegur.org` does the same on staging (the same Access sign-in). On a local Worker, `--origin http://localhost:<port> --dev-login <email>` signs in with the dev login instead (tested on 1 Dec against `wrangler dev`: a map with two tables refused without `--replace`, then saved at version 3 keeping the id of the table labelled «a1» as A1, then a rerun saved nothing).

## What the user still has to do

1. **Load the data** (above).
2. **Stripe, live mode** (secrets.md and infra.md):
   - the restricted key `comandes-production` → `STRIPE_SECRET_KEY`, and the live publishable key → `STRIPE_PUBLISHABLE_KEY`;
   - the live webhook endpoint `https://comandes.barrakudesbegur.org/v1/stripe/webhook` with the six events → `STRIPE_WEBHOOK_SECRET`;
   - the live Payment Method Configuration → `STRIPE_PAYMENT_METHOD_CONFIGURATION` (secrets.md has the Stripe CLI command). Without it, customers can't pay from their phones; Tap to Pay doesn't need it.
3. **The Zero Trust token** on `comandes-access-sync` (secrets.md › `ZERO_TRUST_API_TOKEN`). Until then, external members can't sign in; `@barrakudesbegur.org` members can.
4. **The venue address** of both events (Administració › Esdeveniments › «Adreça del recinte»), with a street, a postal code and the town: Stripe's Terminal Location, which Tap to Pay needs, is made from it. quina-musical's notes give 2025's venue (a tent on Plaça Esteva i Cruañas, Begur) but nothing confirmed for 2026.
5. **The venue map:** `node apps/api/scripts/quina-venue.ts --event quina-2026` ([above](#the-venue-map-the-user)), then «Assaig» copies it, and the table QRs printed from it.
6. **VAT and stock**, and the Quina's start time (still the 20:00 placeholder on 17 Dec; quina's plan says 18:00). The prices are the organizers' of 30 Nov; the cards' come from quina's cloud.
7. **Members:** invite them, and make each event's managers. The director is done: on 30 Nov she was written into D1 as a member (`barrakudes`, **not** an admin) and as a manager of both events, with audit entries by `system`, because no admin session was at hand. Her first Google sign-in finds that record. One leftover: each event's room still holds the `managerIds` it was configured with, so «Persones» lists no manager until the next `event.configure`; the first event edit (the venue address, the start times) brings it in line. Her PIN she sets herself, in her profile (the photo at the top right).
8. **The phones' update server and push:** done 5 Dec (`comandes-updates`, its `PUBLISH_TOKEN`, `APNS_PRIVATE_KEY`, `FCM_SERVICE_ACCOUNT`). Left: the GitHub environments (`! scripts/github-secrets.sh`, secrets.md › The phones' release secrets). Expo Push is gone (mobile.md › Done on 5 Dec).
9. **PAYCOMET** (from 5 Dec, ADR 0015): Sabadell's production terminal, then its notification URL `https://comandes.barrakudesbegur.org/v1/paycomet/notifications` and the other panel settings (infra.md › PAYCOMET), the four secrets (secrets.md › PAYCOMET), and a live 1 € payment and refund with each provider by 20 Dec (rehearsal.md).
10. **Redsys** (from 9 Dec, ADR 0017): Sabadell's live «TPV Virtual Redsys», its admin-module settings and the velocity checks lifted (infra.md › Redsys), then its three secrets (secrets.md › Redsys), following docs/plan-redsys.md › Go-live checklist › D.

Each `secret put` and each deploy is a new version: none of it while an event is open (deploy.md › The guard).
