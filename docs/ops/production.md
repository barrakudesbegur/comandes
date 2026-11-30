# Production

What's live on production, what's set, and what the user still has to do before the rehearsal (22 Dec) and the Quina Musical (27 Dec). Written on 30 Nov 2026, the day of the first production deploy. How to deploy is in [deploy.md](deploy.md), the secrets in [secrets.md](secrets.md), the resources in [infra.md](infra.md).

No secret, account id, NIF or person's name is written here.

## What's live

| What | Worker | Where | Version on 30 Nov |
|---|---|---|---|
| The API (`/v1`), the customer app, the ready board | `comandes` | `https://comandes.barrakudesbegur.org` | tag `981adcd6e640-dirty` |
| The member app's web build | `comandes-equip` | `https://equip-comandes.barrakudesbegur.org` | tag `981adcd6e640-dirty` |
| The Zero Trust list Worker | `comandes-access-sync` | none (only the API's `ACCESS_SYNC` binding) | first deploy |

- **The tag ends in `-dirty`:** both run commit `981adcd` exactly, deployed with `--allow-dirty` because the tree also held other agents' uncommitted files that don't ship (a test, docs). The first deploy, at `e639098` plus then-uncommitted `apps/api` work, was replaced by it.
- **D1** `comandes-production`: migrations 0001 to 0004 applied. **R2** `comandes-production-files`: the illustrations go in when the data is loaded (below).
- **Vars:** `TAP_TO_PAY_PLATFORMS` is empty: Tap to Pay is off until Apple and Stripe approve.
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
| `EXPO_ACCESS_TOKEN` | `disabled`: Expo Push works without it until Enhanced Security is on |
| `SEED_TOKEN` | **not set, ever.** Production can't be seeded |

**`comandes-access-sync`:** `ZERO_TRUST_LIST_ID` and `ZERO_TRUST_ACCOUNT_ID` are set. `ZERO_TRUST_API_TOKEN` isn't, so every call is a logged no-op: inviting an external member doesn't add them to Access's list yet.

## The first admin

The API never makes an admin by itself: an `@barrakudesbegur.org` address becomes a member at its first sign-in, but not an admin, and only an admin can make another. So the first one is made once, in D1, by the loader below (`--make-first-admin`). Its one statement promotes the member who just signed in, only if they're an `@barrakudesbegur.org` member and nobody is an admin yet. After that, admins are made in the app (Administració › Membres).

## Loading the data (the user, once)

Not done on 30 Nov: Chrome's profile here has no `@barrakudesbegur.org` Google account, and signing in needs one. Everything else is ready. From the repo root, on the laptop where wrangler is logged in:

```sh
node apps/api/scripts/production-data.ts --make-first-admin
```

1. Port 8081 must be free (stop Expo's dev server first): the script listens on `http://localhost:8081/auth`, a redirect the Access app allows.
2. It prints a link. Open it in the browser where your `@barrakudesbegur.org` Google account is signed in, and pick «Google · Compte personal Barrakudes». The page then says «Fet. Ja pots tancar la pestanya.»
3. It loads, through the admin API with your session (ended at the end):
   - **the organization** from `.secrets/organization-production.json` (gitignored, mode 600, already there): the legal name the user gave, the NIF, and the address and contact email from barrakudesbegur.org's own page. The NIF is in that file only, never in git;
   - **the illustrations and icons** from `design/`;
   - **the catalog:** `src/seed/quina.ts`'s six categories (tones and icons) and nineteen products (variants, options, the gin-tònica combination), at the mockups' prices;
   - **two draft events:** «Assaig» (`assaig-2026`, 22 Dec) and «Quina Musical» (`quina-2026`, 27 Dec), both starting at 20:00 Begur time as a placeholder, each with the stations «Barra» (prepares) and «Cartrons» (doesn't), the fourteen menu entries (the two cards at «Cartrons»), and quina's table link `https://quina.barrakudesbegur.org/26/t/{tableId}`. No venue address and no venue map;
   - **quina's API client** (`cpk_`, a `csk_` scoped to «Cartró normal» and «Cartró especial», the `cpr_` proof key) and its **webhook endpoint** `https://quina.barrakudesbegur.org/hooks/comandes` with the seven event types. They go to `.secrets/quina-production.json` (mode 600), in the same shape as `quina-staging.json`, and never to the screen.
4. It can run again: what exists (by name, slug or URL) is kept, edits included, and only what's missing is added. A rerun keeps the file's keys; `--rotate-quina-secrets` makes a new proof key and signing secret.

Tested on 30 Nov against a local Worker (`--origin http://localhost:<port> --dev-login <email>`, local only), twice: everything loaded, and the second run changed nothing and made no new secret.

Then hand `.secrets/quina-production.json` to the quina session, as for staging.

## What the user still has to do

1. **Load the data** (above).
2. **Stripe, live mode** (secrets.md and infra.md):
   - the restricted key `comandes-production` → `STRIPE_SECRET_KEY`, and the live publishable key → `STRIPE_PUBLISHABLE_KEY`;
   - the live webhook endpoint `https://comandes.barrakudesbegur.org/v1/stripe/webhook` with the six events → `STRIPE_WEBHOOK_SECRET`;
   - the live Payment Method Configuration → `STRIPE_PAYMENT_METHOD_CONFIGURATION` (secrets.md has the Stripe CLI command). Without it, customers can't pay from their phones; Tap to Pay doesn't need it.
3. **The Zero Trust token** on `comandes-access-sync` (secrets.md › `ZERO_TRUST_API_TOKEN`). Until then, external members can't sign in; `@barrakudesbegur.org` members can.
4. **The venue address** of both events (Administració › Esdeveniments › «Adreça del recinte»), with a street, a postal code and the town: Stripe's Terminal Location, which Tap to Pay needs, is made from it. quina-musical's notes give 2025's venue (a tent on Plaça Esteva i Cruañas, Begur) but nothing confirmed for 2026.
5. **The venue map** in the map builder, for «Quina Musical» (then «Assaig» can copy it), and the table QRs printed from it.
6. **Real prices, VAT and stock**, and the start times (20:00 is a placeholder). The cards' prices come from quina's cloud.
7. **Members:** invite them, and make each event's managers.
8. **Optional:** `EXPO_ACCESS_TOKEN`, once Enhanced Security is on in the Expo project.

Each `secret put` and each deploy is a new version: none of it while an event is open (deploy.md › The guard).
