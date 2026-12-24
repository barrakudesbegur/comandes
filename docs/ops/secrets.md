# Secrets

Every secret Comandes' Workers need, how to make each one, and the command that sets it. For the API Worker, the list is `secrets.required` in `apps/api/wrangler.jsonc`, and `apps/api/.dev.vars.example` has the same names (checked 30 Nov 2026): keep the three in step. The Zero Trust token lives in a Worker of its own, [`comandes-access-sync`](#the-zero-trust-list-worker-comandes-access-sync). The phones' update servers have one secret, [`PUBLISH_TOKEN`](#publish_token-the-update-workers), and the phones' builds and updates have their own set, in `.secrets/` and two GitHub environments ([below](#the-phones-release-secrets-github-environments)).

No value is ever written here or anywhere in git. Resource ids and URLs are in [infra.md](infra.md).

## How to set them

- The API is two Workers, one per environment: `--env staging` (`comandes-staging`, Stripe test mode) and `--env production` (`comandes`, Stripe live mode). Each needs every API secret, with its own value unless the entry says otherwise.
- The Zero Trust token and its two ids go only to `comandes-access-sync` ([below](#the-zero-trust-list-worker-comandes-access-sync)), never to the API Workers.
- Run the commands from the repo root. `--cwd apps/api` points wrangler at the API's config.
- **Deploys don't check secrets:** `secrets.required` is only at the top level of `wrangler.jsonc`. The API parses its env with Zod (`src/env.ts`): `SESSION_PEPPER` and `PIN_PEPPER` must be there, and any other secret that's missing or `disabled` switches its integration off. If the Worker doesn't exist yet, the first `secret put` asks whether to create it: answer yes, or deploy first.
- Some values don't exist yet (the Stripe keys). Until then the lead sets the word `disabled`.
- **In Claude Code's `!` mode, wrangler can't ask for the value.** Copy the value to the clipboard, then run the `pbpaste |` command shown, which also clears the clipboard. In a normal terminal you can drop `pbpaste |` and paste at wrangler's prompt instead.
- **Each `secret put` deploys a new version of the Worker**, with the same effect on the `EventRoom` as a deploy (deploy.md › The guard). Never change a secret while an event is open. The update Workers are the exception: they have no `EventRoom`.
- Check what's set: `npx wrangler secret list --env production --cwd apps/api` (names only).
- Locally, the same names go in the gitignored `apps/api/.dev.vars`, with test-mode values. `PAYCOMET_API_TOKEN=fake` on a dev Worker on localhost uses the API's local fake PAYCOMET page instead of a terminal, and `REDSYS_SECRET_KEY=fake` the local fake Redsys page.

## Summary

**The API Workers** (`comandes-staging`, `comandes`). The last column is what staging had on 30 Nov; production has nothing yet.

| Secret | What | Who sets it | Staging, 30 Nov |
|---|---|---|---|
| `SESSION_PEPPER` | keys the hashes of every opaque token (sessions, devices, keys, customer tokens, tickets) | **lead** (generated) | set |
| `PIN_PEPPER` | keys the PIN hashes | **lead** (generated) | set |
| `ACCESS_OIDC_ISSUER` | the Access app's issuer | **lead** (known value) | set |
| `ACCESS_OIDC_CLIENT_ID` | the Access app's client id | **lead** (known value) | set |
| `STRIPE_SECRET_KEY` | a restricted key | **user** (both modes: Stripe asks for two-factor) | `disabled` |
| `STRIPE_PUBLISHABLE_KEY` | handed to clients in `GET /events/{id}` | **lead** | `disabled` |
| `STRIPE_WEBHOOK_SECRET` | verifies Stripe's webhooks | **lead** on staging, **user** on production | `disabled` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Web Push for the customer app | **lead** (generated) | set |
| `VAPID_SUBJECT` | the contact in Web Push requests | **lead** | set |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | the `comandes-sheets` key, JSON (in `.secrets/google-sheets-key.json`) | **lead** (the key exists) | set |
| `GOOGLE_SHARED_DRIVE_ID` | where the report copies go: `0ALn5Zkat2uZEUk9PVA` | **lead** | set |
| `GOOGLE_SHEETS_TEMPLATE_ID` | the report template: `1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg` | **lead** | set |
| `APNS_PRIVATE_KEY` | the APNs key (the `.p8`, Key ID `VDYG8U4D2F`): member push straight to Apple (ADR 0016) | **user**, with `scripts/worker-secrets-phones.sh` | set 5 Dec, both environments |
| `FCM_SERVICE_ACCOUNT` | the FCM v1 service account's JSON key: member push straight to Google | **user**, with the same script | set 5 Dec, both environments |
| `SEED_TOKEN` | lets `npm run seed:staging` load the test data | **lead** (generated). **Staging only, never production** | set |
| `REVIEW_SIGN_IN_PASSWORD` | the review account's password, for Apple's and Google's reviewers (ADR 0009) | **user** (generated, then typed into App Store Connect). Production only | not set |
| `PAYCOMET_API_TOKEN` | PAYCOMET's REST API key (ADR 0015) | **user** (PAYCOMET's panel) | not set: dropped |
| `PAYCOMET_TERMINAL` | the terminal's number: sandbox on staging, production on production | **user** | not set: dropped |
| `PAYCOMET_ACCOUNT_CODE` | the PAYCOMET account's customer code, part of every notification's hash | **user** | not set: dropped |
| `PAYCOMET_PASSWORD` | the terminal's password, which checks the notifications (`md5(password)` in the hash) | **user** | not set: dropped |
| `REDSYS_MERCHANT_CODE` | Redsys's merchant code (FUC, 9 digits) (ADR 0017) | **user** (Sabadell's email; the test terminal's is the live one's, in `.secrets/redsys-merchant-code-production`) | staging: Sabadell's test terminal (11 Dec); production: not set |
| `REDSYS_TERMINAL` | the Redsys terminal's number (usually `1`) | **user** | staging: `1`, set 10 Dec, the same for Sabadell's test terminal; production: not set |
| `REDSYS_SECRET_KEY` | the terminal's 3DES key, «SHA-256» in Canales (32 Base64 characters): signs `HMAC_SHA256_V1` and the query service, and `HMAC_SHA512_V2` too unless the next one is set | **user** (Redsys's admin module › «Ver clave de firma», or Sabadell) | staging: Redsys's published test key, set 10 Dec, which is also Sabadell's test terminal's; production: not set |
| `REDSYS_SECRET_KEY_SHA512` | a live terminal's own «SHA-512» key, which signs `HMAC_SHA512_V2` (the form, REST, Bizum's requests, V2 notifications): 16 characters or more (V2 takes the first 16), no spaces. Test terminals have one key for both: leave it out, or give it the same published key | **user** (Canales › «Ver clave de firma» › «SHA-512») | production: the live terminal's 16-character key, set 14 Dec; staging: Redsys's published test key, as `REDSYS_SECRET_KEY` |

The main Worker doesn't read any `ZERO_TRUST_*`: those belong to `comandes-access-sync`.

`STRIPE_PAYMENT_METHOD_CONFIGURATION` is a Worker secret (not sensitive, but kept out of the public repo): production's still has to be created ([below](#stripe_payment_method_configuration-a-var-not-a-secret)).

`PAYCOMET_LIVEMODE` is a var in `apps/api/wrangler.jsonc`, not a secret: `false` on staging (the sandbox terminal), `true` on production. Clients get it as `paycomet.livemode`.

`REDSYS_LIVEMODE` (`false` on staging: Redsys's test hosts, sis-t; `true` on production) and `REDSYS_SIGNATURE_VERSION` (`HMAC_SHA512_V2`, or `HMAC_SHA256_V1` if a terminal refuses V2) are vars in `apps/api/wrangler.jsonc` too. Clients get the first as `redsys.livemode`.

`REDSYS_LOW_VALUE_EXEMPTION` is a var there too: `on` on staging, `off` on production until Sabadell confirms it switched the low-value exemption (`LWV`) on for the live terminal. A payment with a kept card logs what the terminal may ask for («Redsys’s exemptions for this terminal»).

`REDSYS_CARD_FORM` is a var there too: `on` everywhere, in production since 24 Dec, when the bank listed `https://comandes.barrakudesbegur.org` and `https://quina.barrakudesbegur.org` in the live terminal's «Dominios inSite permitidos» (ADR 0021). A new address for either app needs the bank to list it first. `off` and a deploy bring back Redsys's page. Clients get it as `redsys.cardForm`.

`APNS_TEAM_ID` (`QWUV9H4A3G`) and `APNS_KEY_ID` (`VDYG8U4D2F`) are vars in `apps/api/wrangler.jsonc` too: Apple's ids aren't secret.

**The update Workers** (`comandes-updates-staging`, `comandes-updates`):

| Secret | What | Who sets it | 5 Dec |
|---|---|---|---|
| `PUBLISH_TOKEN` | the release scripts' bearer for `/admin/*`: uploads, records, pointers, the phones' log | **user**, with `scripts/worker-secrets-phones.sh` | set on both |

**The phones' builds and updates** read their keys from `.secrets/` on the laptop, and from the GitHub environments `member-prova` and `member-release` in Actions, set by the user with `scripts/github-secrets.sh` ([below](#the-phones-release-secrets-github-environments)).

**The Zero Trust list Worker** (`comandes-access-sync` for production; `comandes-access-sync-staging` gets none, so it stays off):

| Secret | What | Who sets it |
|---|---|---|
| `ZERO_TRUST_API_TOKEN` | edits the `comandes-external` list | **user** |
| `ZERO_TRUST_ACCOUNT_ID` | the Cloudflare account id, for the list API | **lead** |
| `ZERO_TRUST_LIST_ID` | the `comandes-external` list | **lead** (known value) |

Nothing reads `ACCESS_TEAM_DOMAIN`: no Worker needs it. If it was set on any Worker, delete it ([below](#check-and-clean-up-the-api-workers)).

## Each secret

### `SESSION_PEPPER` and `PIN_PEPPER`
- **What:** two HMAC keys, 48 random bytes each, base64. `SESSION_PEPPER` keys the stored hashes of every opaque token (member sessions, devices, secret keys, customer and pay tokens, stream tickets, approvals); `PIN_PEPPER` keys the PIN hashes. Different per environment.
- **Keep production's stable:** changing `SESSION_PEPPER` ends every session and invalidates every key and token it hashed; changing `PIN_PEPPER` invalidates every PIN.
- `SESSION_PEPPER` also seals what the API must read back in clear (`src/auth/sealed.ts`, AES-GCM under a key derived from it): the API clients' proof keys (`cpr_`), the webhook signing secrets (`whsec_`), and stored idempotent answers that carry a secret. After a change, every client's `proof` and every webhook secret must be rotated in the admin.
- **Lead sets them:**
  ```sh
  ! openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put SESSION_PEPPER --env staging --cwd apps/api
  ! openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put PIN_PEPPER --env staging --cwd apps/api
  ! openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put SESSION_PEPPER --env production --cwd apps/api
  ! openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put PIN_PEPPER --env production --cwd apps/api
  ```
- `SESSION_SIGNING_KEY`, in this file's first version, is gone: `SESSION_PEPPER` replaced it. `ACCESS_TEAM_DOMAIN` isn't used by any Worker. If either was set on an API Worker, delete it there (`npx wrangler secret delete <NAME> --env <env> --cwd apps/api`).

### `SEED_TOKEN`
- **What:** the token (header `comandes-seed-token`) of `POST /v1/internal/seed`, which `npm run seed:staging -w @comandes/api` calls to load the test data, and of `POST /v1/internal/events/{id}/sheet/sync`, which writes an event's Google Sheet as the Worker (sheets-template.md › Checking it on staging). At least 32 characters; 48 random bytes, base64.
- **Staging only.** Never set it on production: the API ignores it there anyway (`src/env.ts`), and production must never be seedable.
- **Lead sets it:** the seed script reads it from `.secrets/seed-staging-token` (gitignored), so the same value goes to both places:
  ```sh
  ! mkdir -p .secrets && openssl rand -base64 48 | tr -d '\n' > .secrets/seed-staging-token && chmod 600 .secrets/seed-staging-token && npx wrangler secret put SEED_TOKEN --env staging --cwd apps/api < .secrets/seed-staging-token
  ```

### `ACCESS_OIDC_ISSUER`
- **What:** the issuer of the Access app `comandes`. The Worker loads `<issuer>/.well-known/openid-configuration` and the JWKS from it, and checks the ID token's `iss`. The same in both environments (one app).
- **Lead sets it:**
  ```sh
  ! printf %s https://barrakudesbegur.cloudflareaccess.com/cdn-cgi/access/sso/oidc/01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1 | npx wrangler secret put ACCESS_OIDC_ISSUER --env staging --cwd apps/api
  ! printf %s https://barrakudesbegur.cloudflareaccess.com/cdn-cgi/access/sso/oidc/01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1 | npx wrangler secret put ACCESS_OIDC_ISSUER --env production --cwd apps/api
  ```

### `ACCESS_OIDC_CLIENT_ID`
- **What:** the Access app's client id. The ID token's `aud`. The same in both environments.
- **Lead sets it:**
  ```sh
  ! printf %s 01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1 | npx wrangler secret put ACCESS_OIDC_CLIENT_ID --env staging --cwd apps/api
  ! printf %s 01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1 | npx wrangler secret put ACCESS_OIDC_CLIENT_ID --env production --cwd apps/api
  ```
- **No client secret is set.** Comandes is a public client with PKCE ("Allow PKCE without Client Secret" is on). Access did make a secret; nobody copied it (infra.md › Needs the user).

### `STRIPE_SECRET_KEY`
- **What:** a **restricted** key (`rk_live_…` on production, `rk_test_…` on staging), never the unrestricted `sk_` key.
- **User creates it**, once per mode. Dashboard › Developers › API keys › **Create restricted key** (in live mode for production; switch to the test mode/sandbox for staging) › "start from zero permissions".
  - Key name: `comandes-production` (live), `comandes-staging` (test).
  - Set these and leave every other resource on **None** (the names are the Dashboard's, checked 30 Nov):

    | Group | Resource | Permission | Why |
    |---|---|---|---|
    | Core | Payment Intents | Write | online and `card_present` payments |
    | Core | Charges and Refunds | Write | refunds, and reading a payment's charge |
    | Core | Events | Read | catching up on a missed webhook |
    | Core | Payment Method Domains | Read | checking the domains' Apple Pay and Google Pay status |
    | Terminal | Terminal Connection Tokens | Write | `POST /v1/terminal/connection-token` |
    | Terminal | Terminal Locations | Write | one Location per event |
    | Terminal | Terminal Readers | Read | the readers that Tap to Pay registers |
    | Webhook Endpoints | Webhook Endpoints, Event Destinations | Read | checking the webhook endpoint at startup |

  - Create key. Stripe asks for two-factor verification, shows the key once, and asks where you saved it (answer "Cloudflare Worker secret").
  - If a call fails with a permissions error, the error names the missing permission. Add it in the key's ⋯ › Edit key, and add it to this table.
- **User sets it:**
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put STRIPE_SECRET_KEY --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put STRIPE_SECRET_KEY --env production --cwd apps/api && pbcopy < /dev/null
  ```
- **Copy the key last**, after copying the command: `pbpaste` sends whatever the clipboard holds. On 30 Nov staging's secret became the text of this command, and every pay-now order failed at Stripe with a 401.
- **The Worker checks the shape** (`src/env.ts`): a value that isn't an `rk_`/`sk_` key, or whose mode differs from `STRIPE_PUBLISHABLE_KEY`'s, switches Stripe off (customer apps then offer only paying at handover) and logs `STRIPE_SECRET_KEY is not a Stripe secret key…` in Workers Logs, never the value. A malformed `STRIPE_WEBHOOK_SECRET` switches off only the webhooks. A key Stripe still refuses (revoked, missing permission) answers `paymentProviderUnavailable` (503), with the cause in the log.

### `STRIPE_PUBLISHABLE_KEY`
- **What:** the publishable key (`pk_test_…` on staging, `pk_live_…` on production). Clients get it from `GET /v1/events/{id}`. It's public by design, but it's a secret here because it contains the Stripe account id, which stays out of the repo.
- **Lead sets it:** Dashboard › Developers › API keys › Publishable key (test mode for staging, live mode for production). Copy it, then:
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put STRIPE_PUBLISHABLE_KEY --env staging --cwd apps/api
  ! pbpaste | tr -d '\n' | npx wrangler secret put STRIPE_PUBLISHABLE_KEY --env production --cwd apps/api
  ```

### `STRIPE_WEBHOOK_SECRET`
- **What:** the signing secret (`whsec_…`) of the webhook endpoint that sends Stripe's events to `/v1/stripe/webhook`. One endpoint per environment, each with its own secret. Create it only after that environment's Worker is deployed. If W1 puts the route elsewhere, change the URL.
- **The events** (W3 owns the final list): `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, `refund.failed`. Payments taken in Stripe's own Terminal app arrive as `payment_intent.succeeded` with the note in `metadata.x_terminal_standalone_note`.
- **API version:** create the endpoint with the API version that W3's pinned `stripe` package uses, so the events match its types. Below it's `<STRIPE_API_VERSION>`: take it from `node_modules/stripe` (its `apiVersion`).
- **Staging: the lead creates it** with the Stripe CLI in test mode. The secret goes straight into wrangler and is never printed:
  ```sh
  ! S=$(stripe post /v1/webhook_endpoints \
      -d url=https://comandes-staging.barrakudesbegur.org/v1/stripe/webhook \
      -d api_version=<STRIPE_API_VERSION> \
      -d description="comandes staging" \
      -d "enabled_events[]=payment_intent.succeeded" \
      -d "enabled_events[]=payment_intent.payment_failed" \
      -d "enabled_events[]=payment_intent.canceled" \
      -d "enabled_events[]=refund.created" \
      -d "enabled_events[]=refund.updated" \
      -d "enabled_events[]=refund.failed" \
      2>/dev/null | jq -er .secret) && printf %s "$S" | npx wrangler secret put STRIPE_WEBHOOK_SECRET --env staging --cwd apps/api
  ```
  If Stripe refuses the request, `jq -e` fails and nothing is set; run it without `| jq …` to see the error (no secret is in an error).
  Check: `stripe get /v1/webhook_endpoints` lists it, and `npx wrangler secret list --env staging --cwd apps/api` shows the name.
- **Production: the user creates it.** Dashboard (live mode) › Developers › Webhooks › Add destination › Your account › the API version above › the six events › Webhook endpoint › URL `https://comandes.barrakudesbegur.org/v1/stripe/webhook` › Create. Then reveal the **Signing secret**, copy it, and:
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production --cwd apps/api && pbcopy < /dev/null
  ```

### `STRIPE_PAYMENT_METHOD_CONFIGURATION` (a Worker secret)
- **What:** the Payment Method Configuration (`pmc_…`) of every online PaymentIntent, also handed to the customer apps for Elements: card, Apple Pay and Google Pay only. One per Stripe mode. It lives in `apps/api/wrangler.jsonc` › vars; an empty value turns card payments on the customer's phone off (Tap to Pay keeps working). Staging's is in [infra.md](infra.md) › Stripe.
- **Production: the lead or the user creates it** with the Stripe CLI in live mode. It reads the methods the account has from its default configuration and turns on only card, Apple Pay and Google Pay (Link and the rest off):
  ```sh
  ! stripe get --live /v1/payment_method_configurations 2>/dev/null \
    | jq -r '.data[] | select(.is_default) | to_entries[] | select(.value | type == "object" and has("display_preference")) | .key' \
    | awk '{ p = ($0 == "card" || $0 == "apple_pay" || $0 == "google_pay") ? "on" : "off"; printf "-d\n%s[display_preference][preference]=%s\n", $0, p }' \
    | tr '\n' '\0' \
    | xargs -0 stripe post --live /v1/payment_method_configurations -d "name=comandes (targeta, Apple Pay, Google Pay)" 2>/dev/null \
    | jq '{id, name, livemode, error: .error.message}'
  ```
  If Stripe refuses for permissions (the CLI's live key is restricted), add `--api-key` with a live key that can write Payment Method Configurations, or create it in the Dashboard (live mode) › Settings › Payment methods › Create configuration, with the same name and methods.
  Check: `stripe get --live /v1/payment_method_configurations/<pmc id> 2>/dev/null | jq -r 'to_entries[] | select(.value | type == "object" and .display_preference?.value == "on") | .key'` prints only `apple_pay`, `card`, `google_pay`.
- **Then** set it: `printf %s pmc_… | npx wrangler secret put STRIPE_PAYMENT_METHOD_CONFIGURATION --env production --cwd apps/api`.

### `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`
- **What:** Comandes' Web Push key pair for the customer app. The public key is base64url (87 characters); the private key is a JWK JSON string. A different pair per environment. **Keep production's stable:** a new pair makes every customer's existing push subscription stop working.
- **Lead sets them** (the keys go from a temporary file straight into wrangler; the file is deleted). The API signs and encrypts on its own (`src/integrations/push/web-push.ts`) and doesn't depend on `@pushforge/builder`; its CLI, pinned here, only makes the pair in the formats the API reads:
  ```sh
  ! F=$(mktemp) && npx --yes @pushforge/builder@2.0.5 vapid > "$F" && \
    awk '/^Public Key:/{getline; print; exit}' "$F" | tr -d '\n' | npx wrangler secret put VAPID_PUBLIC_KEY --env staging --cwd apps/api && \
    awk '/^Private Key \(JWK\):/{getline; print; exit}' "$F" | tr -d '\n' | npx wrangler secret put VAPID_PRIVATE_KEY --env staging --cwd apps/api; \
    rm -f "$F"
  ```
  Then the same with `--env production` (a fresh pair).
- The customer app needs the public key to subscribe. The API can hand it out (it isn't secret), so the app needs no build-time copy.

### `VAPID_SUBJECT`
- **What:** the contact sent with each push request. A `mailto:` or an `https:` URL. Use the site, not a person's email.
- **Lead sets it:**
  ```sh
  ! printf %s https://comandes-staging.barrakudesbegur.org | npx wrangler secret put VAPID_SUBJECT --env staging --cwd apps/api
  ! printf %s https://comandes.barrakudesbegur.org | npx wrangler secret put VAPID_SUBJECT --env production --cwd apps/api
  ```

### `GOOGLE_SERVICE_ACCOUNT_KEY`
- **What:** the JSON key of `comandes-sheets@comandes-reports.iam.gserviceaccount.com`, the whole file as one secret. The Worker signs a JWT with it for the Sheets and Drive scopes.
- **The key that exists** (made 30 Nov with gcloud, with the user's go-ahead): key id `4f83f68bad6a3d319e559d7bf4416aa2e088fa70`, in **`.secrets/google-sheets-key.json`** (gitignored, mode 600). It's set on staging, and `npm run sheets:template -w @comandes/api` reads it. **Keep the file:** production gets it too (below). Never print it or copy it anywhere else.
- **Staging (done 30 Nov)**, from the file:
  ```sh
  ! npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY --env staging --cwd apps/api < .secrets/google-sheets-key.json
  ```
- **Production**, when it's set up, from the same file:
  ```sh
  ! npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY --env production --cwd apps/api < .secrets/google-sheets-key.json
  ```
  One key for both means revoking it stops both. To keep them apart, give production a key of its own instead (the file goes into wrangler and is deleted at once):
  ```sh
  ! F=$(mktemp) && gcloud iam service-accounts keys create "$F" --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --project=comandes-reports && npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY --env production --cwd apps/api < "$F"; rm -f "$F"
  ```
- See the keys: `gcloud iam service-accounts keys list --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --managed-by=user`. Revoke one: `gcloud iam service-accounts keys delete <key id> --iam-account=…`.
- The key works only after the service account is a member of the shared drive (infra.md › Needs the user › 6).

### `GOOGLE_SHARED_DRIVE_ID`
- **What:** where each event's report copy goes: the copies are made with this id as their parent. The organization's shared drive is **`0ALn5Zkat2uZEUk9PVA`** (its root; `https://drive.google.com/drive/folders/0ALn5Zkat2uZEUk9PVA`), and `comandes-sheets` is a member of it. Not a secret, but kept with the others. A folder inside the drive would work too, if the copies should stop landing at the root. Staging and production use the same drive: the copies are named after their events («comandes · Quina Musical (prova)» is staging's).
- **Set on staging 30 Nov.** Production:
  ```sh
  ! printf %s 0ALn5Zkat2uZEUk9PVA | npx wrangler secret put GOOGLE_SHARED_DRIVE_ID --env staging --cwd apps/api
  ! printf %s 0ALn5Zkat2uZEUk9PVA | npx wrangler secret put GOOGLE_SHARED_DRIVE_ID --env production --cwd apps/api
  ```

### `GOOGLE_SHEETS_TEMPLATE_ID`
- **What:** the id of the template spreadsheet (from its URL, `/spreadsheets/d/<id>/`). It must be in the shared drive, or shared with the service account. The template is «comandes · plantilla d'informe», **`1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg`**, at the shared drive's root ([sheets-template.md](sheets-template.md) says how it's made). Not a secret. Both environments use it.
- **Set on staging 30 Nov.** Production:
  ```sh
  ! printf %s 1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg | npx wrangler secret put GOOGLE_SHEETS_TEMPLATE_ID --env staging --cwd apps/api
  ! printf %s 1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg | npx wrangler secret put GOOGLE_SHEETS_TEMPLATE_ID --env production --cwd apps/api
  ```
- Staging got the three Google secrets in one version, with `wrangler secret bulk` from stdin (the key read from its file, never printed). Production can do the same, or run the three `secret put` lines above.

### Gone since 5 Dec
- **`EXPO_ACCESS_TOKEN`:** Expo Push went at the cut (mobile.md › [Done on 5 Dec](mobile.md#done-on-5-dec-no-expo-service-left)), and the API no longer reads it. Both API Workers still hold it, as `disabled`. The lead deletes it, outside any event (each change is a new version; wrangler asks to confirm):
  ```sh
  npx wrangler secret delete EXPO_ACCESS_TOKEN --env staging --cwd apps/api
  npx wrangler secret delete EXPO_ACCESS_TOKEN --env production --cwd apps/api
  ```

### `APNS_PRIVATE_KEY`
- **What:** the APNs authentication key, the `.p8` file (a PKCS#8 PEM), Key ID `VDYG8U4D2F` on the personal team `QWUV9H4A3G`, «Sandbox & Production», team scoped. The API signs an ES256 provider token with it and sends members' pushes straight to Apple (ADR 0016, mobile.md › Push). One key serves every app of the team, so it's the same on staging and production. Its ids are the vars `APNS_KEY_ID` and `APNS_TEAM_ID`.
- **The file:** `.secrets/apns-AuthKey_VDYG8U4D2F.p8` (gitignored, 600). Apple lets you download a key only once, so keep this copy.
- **Missing, `disabled` or not a PKCS#8 PEM:** iPhones get no push, and Workers Logs say why, never the value.
- **User sets it** (with `FCM_SERVICE_ACCOUNT` and the update Workers' `PUBLISH_TOKEN`; it prints names only, and each value goes from its file straight to wrangler):
  ```sh
  ! scripts/worker-secrets-phones.sh
  ```
  **Set on 5 Dec**, on both environments. Alone:
  ```sh
  ! npx wrangler secret put APNS_PRIVATE_KEY --env staging --cwd apps/api < .secrets/apns-AuthKey_VDYG8U4D2F.p8
  ! npx wrangler secret put APNS_PRIVATE_KEY --env production --cwd apps/api < .secrets/apns-AuthKey_VDYG8U4D2F.p8
  ```
- **Replace it once**, because Expo holds a copy (mobile.md › [Done on 5 Dec](mobile.md#done-on-5-dec-no-expo-service-left)). The user, about 2 minutes, outside any event:
  1. developer.apple.com › Certificates, Identifiers & Profiles › Keys › **+** › name `comandes APNs 2`, tick **Apple Push Notifications service (APNs)** › Configure › «Sandbox & Production», team scoped › Continue › Register.
  2. **Download** the `.p8` (only once) into `.secrets/apns-AuthKey_<NEW KEY ID>.p8`, `chmod 600`, and note the Key ID.
  3. The lead: the new id in `APNS_KEY_ID` (every environment of `apps/api/wrangler.jsonc`) and in `scripts/worker-secrets-phones.sh`; then the two `secret put` lines above with the new file, and deploy both environments. Pushes may fail for the minute between the secret and the deploy.
  4. Check a push arrives on an iPhone, then revoke `VDYG8U4D2F` in the same Keys page.

### `FCM_SERVICE_ACCOUNT`
- **What:** the JSON key of `expo-fcm@comandes-play.iam.gserviceaccount.com`, the service account with only the Firebase Cloud Messaging API Admin role in the project `comandes-play`. The API trades it for an OAuth token and sends members' pushes straight to Google (FCM v1). The same on staging and production.
- **The file:** `.secrets/fcm-service-account.json` (gitignored, 600).
- **Missing, `disabled` or not a service account key:** Android phones get no push, and Workers Logs say why.
- **User sets it** with `! scripts/worker-secrets-phones.sh` (above). **Set on 5 Dec**, on both environments. Alone:
  ```sh
  ! npx wrangler secret put FCM_SERVICE_ACCOUNT --env staging --cwd apps/api < .secrets/fcm-service-account.json
  ! npx wrangler secret put FCM_SERVICE_ACCOUNT --env production --cwd apps/api < .secrets/fcm-service-account.json
  ```
- **Rotate it once,** because Expo holds a copy: mobile.md › 8 has the `gcloud` commands.

### `REVIEW_SIGN_IN_PASSWORD`
- **What:** the password of the review account `revisio@comandes.invalid`, which app store reviewers sign in with through «Accés de revisió» (ADR 0009, app-review.md). Missing or `disabled`: `POST /v1/auth/review-session` answers 404 and the app hides the link. At least 24 characters.
- **Production only.** Staging has no review account.
- **User sets it**, from the repo root. It's generated into the gitignored `.secrets/review-sign-in-production` and copied to the clipboard, to paste into App Store Connect › TestFlight › Test Information › Beta App Review Information › Password (and Play Console's sign-in details, if Google asks):
  ```sh
  ! mkdir -p .secrets && openssl rand -base64 30 | tr -d '\n/+=' > .secrets/review-sign-in-production && chmod 600 .secrets/review-sign-in-production && npx wrangler secret put REVIEW_SIGN_IN_PASSWORD --env production --cwd apps/api < .secrets/review-sign-in-production && pbcopy < .secrets/review-sign-in-production
  ```
- **Turn it off** (`! printf disabled | npx wrangler secret put REVIEW_SIGN_IN_PASSWORD --env production --cwd apps/api`) if the password leaks. Generating a new one means typing it into App Store Connect again.

### PAYCOMET: `PAYCOMET_API_TOKEN`, `PAYCOMET_TERMINAL`, `PAYCOMET_ACCOUNT_CODE`, `PAYCOMET_PASSWORD`
- **Don't set them: PAYCOMET is dropped** (17 Dec, ADR 0015). Without them it's off, and managers aren't offered it.
- **What:** PAYCOMET (Banco Sabadell's TPV Virtual) takes customers' payments on its own page while an event's online provider is PAYCOMET (ADR 0015, [infra.md](infra.md) › PAYCOMET). The API needs **all four**: while any of them is missing or `disabled`, PAYCOMET is off, managers can't choose it, and customers pay with Stripe.
- **One terminal per environment:** staging gets the **sandbox** terminal's four values, production the **production** terminal's. Never mix them: PAYCOMET notifies one URL per terminal, and the notification's hash is checked with that terminal's values.
- **The terminal number is a secret too.** It isn't sensitive, but it identifies the association's terminal, and the repo is public.
- **Where the user finds them,** in PAYCOMET's panel, logged in to that terminal's account (the menu names are from PAYCOMET's docs, and may have moved):
  - `PAYCOMET_API_TOKEN`: Mis productos › API Keys › a new key, for that terminal only, with the **Authorization**, **Refund** and **Query** permissions. PAYCOMET shows it once.
  - `PAYCOMET_TERMINAL`: the terminal's number (`TpvID` in notifications).
  - `PAYCOMET_ACCOUNT_CODE`: the customer code (`AccountCode` in notifications).
  - `PAYCOMET_PASSWORD`: the terminal's password.
- **User sets them.** For each line: copy the command, then copy the value, then run it. Until the fourth is set, PAYCOMET simply stays off, so the order doesn't matter. Each is a new version: never while an event is open.
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_API_TOKEN --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_TERMINAL --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_ACCOUNT_CODE --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_PASSWORD --env staging --cwd apps/api && pbcopy < /dev/null
  ```
  Production, with the production terminal's values, once its notification URL is set in the panel (infra.md › PAYCOMET):
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_API_TOKEN --env production --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_TERMINAL --env production --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_ACCOUNT_CODE --env production --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put PAYCOMET_PASSWORD --env production --cwd apps/api && pbcopy < /dev/null
  ```
- **Copy the value last,** as with Stripe's key: `pbpaste` sends whatever the clipboard holds.
- **Check:** `npx wrangler secret list --env staging --cwd apps/api` lists the four names. Then, in the member app, a manager's «Pagaments en línia» offers «Banc Sabadell» (PAYCOMET). If it doesn't, one of the four is missing or malformed: Workers Logs says which, never the value.
- **Turn it off** without touching the others: `! printf disabled | npx wrangler secret put PAYCOMET_API_TOKEN --env <env> --cwd apps/api`. An event still on PAYCOMET then pays with Stripe. On the night, switch the event to Stripe in the app instead (runbook.md › Pagaments en línia): no new version, and the payments in flight are still recorded.

### Redsys: `REDSYS_MERCHANT_CODE`, `REDSYS_TERMINAL`, `REDSYS_SECRET_KEY`
- **What:** Redsys (Banco Sabadell's «TPV Virtual Redsys») takes customers' payments on its own page (ADR 0017, [infra.md](infra.md) › Redsys). The API needs **all three**. While any is missing, `disabled` or malformed, Redsys is off: managers can't choose it, and events pay with Stripe.
- **Setting the third one turns Redsys on, and makes it the default:** every event in that environment without a provider of its own pays on Redsys's page at once, «Quina Musical» included on production. So set them only when docs/plan-redsys.md › Go-live checklist says so: quina's copy of the contract updated, the member app updated, and on production the bank's settings confirmed. Requests that name no provider (quina's player today) keep paying with Stripe.
- **One terminal per environment, and the right key for it.** Redsys's test hosts (sis-t, `REDSYS_LIVEMODE` `false`) take only a test key; the live hosts (production) only the live one. The API checks the key now and then (a query for an order that can't exist): a key Redsys refuses switches Redsys off in the log («Redsys refuses our key…»), and Stripe takes the payments.
- **The merchant code and terminal are secrets too.** They identify the association's terminal, and the repo is public.
- **Staging, before Sabadell's terminal:** Redsys's public test terminal, published by Redsys (pagosonline.redsys.es › Tarjetas y entornos de prueba). Nothing of the association's. The user runs:
  ```sh
  ! printf 999008881 | npx wrangler secret put REDSYS_MERCHANT_CODE --env staging --cwd apps/api
  ! printf 1 | npx wrangler secret put REDSYS_TERMINAL --env staging --cwd apps/api
  ! printf sq7HjrUOBfKmC576ILgskD5srU870gJ7 | npx wrangler secret put REDSYS_SECRET_KEY --env staging --cwd apps/api
  ```
- **Sabadell's terminals:** for each line, copy the command, then copy the value, then run it. Each is a new version: never while an event is open.
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_MERCHANT_CODE --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_TERMINAL --env staging --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_SECRET_KEY --env staging --cwd apps/api && pbcopy < /dev/null
  ```
  Production, with the live terminal's values, once its admin-module settings are done (infra.md › Redsys):
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_MERCHANT_CODE --env production --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_TERMINAL --env production --cwd apps/api && pbcopy < /dev/null
  ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_SECRET_KEY --env production --cwd apps/api && pbcopy < /dev/null
  ```
- **Check:** `npx wrangler secret list --env staging --cwd apps/api` lists the three names; the public event (`GET /v1/events/by-slug/{slug}`) shows `redsys: { livemode }`, and a manager's «Pagaments en línia» lists «Redsys» first. If not, one is missing or malformed, or the key was refused: Workers Logs says which, never the value.
- **Turn it off** without touching the others: `! printf disabled | npx wrangler secret put REDSYS_SECRET_KEY --env <env> --cwd apps/api`. Events then pay with Stripe. On the night, switch the event in the app instead (runbook.md › Pagaments en línia): no new version, and the payments in flight are still recorded.
- **Rotating the key:** Redsys's admin module shows it («Ver clave de firma»); if the bank issues a new one, set `REDSYS_SECRET_KEY` right after it changes. Tries started with the old key still verify only with the old one.
- **The live terminal's two keys (`REDSYS_SECRET_KEY_SHA512`).** Canales › «Ver clave de firma» on the live terminal shows two keys, «SHA-512» and «SHA-256» (and an «API KEY (Librerías de Integración)» comandes doesn't use). The «SHA-256» one is the 32-character 3DES key: it goes in `REDSYS_SECRET_KEY`, and signs `HMAC_SHA256_V1` and the query service. The «SHA-512» one is 16 characters, not 32 Base64 ones, so it has its own secret: with it set, `HMAC_SHA512_V2` signs with it, as it is (V2 takes a key's first 16 characters, as Redsys's «Firmar una operación» says). Without it, V2 signs with `REDSYS_SECRET_KEY`'s first 16, as on test terminals, where one published key serves both. The probe checks both keys: the query for the 3DES one, and for the SHA-512 one a V2-signed refund of 1 cent of an order number comandes can never make (`0000v2probe`, small letters): `SIS0042` (a bad signature) switches Redsys off while `REDSYS_SIGNATURE_VERSION` is V2, and is only logged under V1; `SIS0054` (no such order) is what a good key gets (checked on Sabadell's test terminal, 14 Dec). The user runs, with the «SHA-512» key copied (the command strips any spaces or line breaks the copy brings):
  ```sh
  ! pbpaste | tr -d '[:space:]' | npx wrangler secret put REDSYS_SECRET_KEY_SHA512 --env <env> --cwd apps/api && pbcopy < /dev/null
  ```
  **On production, set it before the change that puts `REDSYS_SIGNATURE_VERSION` back on `HMAC_SHA512_V2` deploys** (wrangler.jsonc, with REDSYS_SECRET_KEY_SHA512's support). Deployed without it, V2 signs with the wrong key: the probe gets `SIS0042`, Redsys is unavailable, and Stripe takes the payments until the secret is set. Never while an event is open: each is a new version.

## The update Workers

### `PUBLISH_TOKEN` (the update Workers)
- **What:** the bearer token the release scripts send to the update Worker's `/admin/*` (uploads, update records, pointers, `GET /admin/clients`). One per environment: `comandes-updates-staging` for prova, `comandes-updates` for production. At least 32 characters.
- **It can't ship code.** The Worker checks every write: an asset's SHA-256, each manifest's signature against the environment's certificate, that every asset an update names exists. The signing keys never reach the Worker. A leaked token can still fill R2 or point phones at an older signed update, so keep it secret all the same.
- **Missing, empty or too short:** every `/admin/*` call answers 503 `publishingDisabled` (logged), and phones are still served. It isn't in `secrets.required`, because wrangler would then refuse the Worker's first deploy, and it can only be set once the Worker exists.
- **The files:** `.secrets/updates/preview/publish-token` (staging) and `.secrets/updates/production/publish-token` (production), gitignored, 600. The scripts read them on the laptop. In GitHub Actions they're `UPDATES_PUBLISH_TOKEN` in `member-prova` and `member-release` ([below](#the-phones-release-secrets-github-environments)).
- **User sets it**, after each Worker's first deploy, with `! scripts/worker-secrets-phones.sh` ([`APNS_PRIVATE_KEY`](#apns_private_key)). **Set on 5 Dec**, on both. Alone:
  ```sh
  ! npx wrangler secret put PUBLISH_TOKEN --env staging --cwd apps/updates < .secrets/updates/preview/publish-token
  ! npx wrangler secret put PUBLISH_TOKEN --env production --cwd apps/updates < .secrets/updates/production/publish-token
  ```
- **Check:** `node scripts/member/update.ts status --channel production` answers (a wrong token gets 401 `unauthorized`).
- **Rotate it** (staging shown; production the same with `production`): a new token into the file, then the Worker, then GitHub. The update Worker has no Durable Object, so this is fine while an event is open, but not in the middle of a publish.
  ```sh
  ! openssl rand -base64 48 | tr -d '\n' > .secrets/updates/preview/publish-token && chmod 600 .secrets/updates/preview/publish-token
  ! npx wrangler secret put PUBLISH_TOKEN --env staging --cwd apps/updates < .secrets/updates/preview/publish-token
  ! scripts/github-secrets.sh
  ```

## The phones' release secrets (GitHub environments)

The member app's builds and updates (mobile.md › Releases, Credentials) read their secrets from files on the laptop, or from environment variables in GitHub Actions. Nothing goes to a Worker. Where each lives (never its value):

| What | On the laptop (gitignored) | GitHub secret |
|---|---|---|
| App Store Connect API key `3JV8WF5B4S` | `~/.appstoreconnect/private_keys/AuthKey_3JV8WF5B4S.p8`; the issuer id in `.secrets/asc-issuer-id` | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY` |
| iOS distribution certificate | `.secrets/ios/dist-cert-7FBB50C97F1A0B7AEB203E7EB098363E.p12`, its password in the `.json` beside it | `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD` |
| App Store profiles | `.secrets/ios/profiles/<bundle id>.app_store.mobileprovision` | `IOS_PROFILE_BASE64`: prova's in `member-prova`, `….personal`'s in `member-release` |
| Android upload keystores | `.secrets/android/<package>.jks`, the passwords and alias in the `.json` beside it | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`: `….preview`'s in `member-prova`, `org.barrakudesbegur.comandes`'s in `member-release` |
| Play service account | `.secrets/play-service-account.json` | `PLAY_SERVICE_ACCOUNT` |
| Firebase's `google-services.json` | `.secrets/google-services.json` | `GOOGLE_SERVICES_JSON_BASE64` |
| Update publish tokens | `.secrets/updates/<preview\|production>/publish-token` | `UPDATES_PUBLISH_TOKEN`: staging's in `member-prova`, production's in `member-release` |
| Update signing keys | `.secrets/updates/<preview\|production>/private-key.pem` (and `public-key.pem`) | `UPDATES_SIGNING_KEY`: **preview's only**, in `member-prova` |

- **The production update signing key never leaves the laptop.** It's backed up in the user's password manager, with both keystores and the `.p12`. If it's lost, the production builds take no more updates until new builds go out with a new key.
- **The two environments:**
  - `member-prova`: deployments from `main` only, no reviewer. Used by `member-prova.yml`.
  - `member-release`: deployments from `main` and `v*` tags, with the user as the required reviewer. Used by `member-release.yml`. No update signing key: the script deletes one if it was ever set there.
- **User sets them all**, with their own `gh` login (a repo admin), from the repo root:
  ```sh
  ! scripts/github-secrets.sh
  ```
  It checks every file first and changes nothing if one is missing. It creates or updates both environments and their rules, sets every secret from `.secrets/` and `~/.appstoreconnect/`, hands values to `gh` on standard input, and prints names only. **Not run yet on 5 Dec** (the repo had no environments), so `member-prova` and `member-release` can't build or publish until it is.
- **Rerun it** after changing or rotating any of these files: it overwrites.
- **Another Mac:** copy `.secrets/` and `~/.appstoreconnect/private_keys/` (mode 600).

## The Zero Trust list Worker (`comandes-access-sync`)

A Cloudflare token can't be limited to one Zero Trust list: the list endpoint needs **Zero Trust: Edit**, which also edits every Access application (docs/plan.md › Decisions log, 30 Nov). So the token never goes near the API Workers. It lives only in `comandes-access-sync`, a tiny Worker that:
- has no route, no custom domain and no `workers.dev` URL, so nothing on the internet reaches it;
- is called only through the production API's service binding `ACCESS_SYNC` (entrypoint `AccessSync`, in `apps/api/wrangler.jsonc`);
- offers only "add this email to `comandes-external`" and "remove it".

It's in `apps/access-sync`. **Staging never edits the real list:** staging's API binds `ACCESS_SYNC` to `comandes-access-sync-staging`, which has **no secrets**, so every call is a logged no-op («switched off») and invitations on staging don't reach Access. If staging needs real invitations one day, make a `comandes-external-staging` list (as a third Allow policy on the Access app) and give `comandes-access-sync-staging` its own token.

Deploy each Worker before the API environment that binds it (a binding to a missing Worker fails the deploy): `npm run deploy:staging -w @comandes/access-sync`, `npm run deploy:production -w @comandes/access-sync`. Set the secrets after the first deploy. The commands below name the Worker with `--name`, so they don't depend on its config.

### `ZERO_TRUST_API_TOKEN`
- **What:** a Cloudflare API token that lets `comandes-access-sync` add and remove addresses in `comandes-external` (`PATCH /accounts/{account_id}/gateway/lists/{list_id}` with `append` and `remove`).
- **It can't be limited to one list.** That endpoint accepts only **Zero Trust: Edit**. Keep it as narrow as Cloudflare allows:
  1. Prefer an **account-owned** token, so it doesn't depend on one person's login: Dashboard › Manage Account › Account API Tokens › Create Token › Custom token. (A user token from My Profile › API Tokens works the same way.)
  2. Name: `comandes-access-sync: Zero Trust list`.
  3. Permissions: **Account › Zero Trust › Edit**. Nothing else.
  4. Account resources: **Include › Barrakudes** only.
  5. Client IP filtering: none. Workers don't call out from fixed addresses.
  6. TTL: an end date after the season, for example 31 Mar 2027, then renew.
  7. Create, and copy the token. Cloudflare shows it once.
- **User sets it:**
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put ZERO_TRUST_API_TOKEN --name comandes-access-sync && pbcopy < /dev/null
  ```
- **An option with no token at all:** an Access **External Evaluation** rule. At each login, Access asks a Comandes endpoint whether this email may log in, and Comandes answers from its own members table. No list and no token, but it needs code in W1 and a signing key pair.

### `ZERO_TRUST_ACCOUNT_ID`
- **What:** the Cloudflare account id, which the list API needs in its path. Kept as a secret only so it stays out of the public repo.
- **Lead sets it:** `npx wrangler whoami` shows it. Copy it, then:
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put ZERO_TRUST_ACCOUNT_ID --name comandes-access-sync && pbcopy < /dev/null
  ```

### `ZERO_TRUST_LIST_ID`
- **What:** the id of `comandes-external`.
- **Lead sets it:**
  ```sh
  ! printf %s a19172ac-fea3-46f2-a561-9e96501fe82e | npx wrangler secret put ZERO_TRUST_LIST_ID --name comandes-access-sync
  ```

### Check, and clean up the API Workers
```sh
npx wrangler secret list --name comandes-access-sync          # the three ZERO_TRUST_* names
npx wrangler secret list --name comandes-access-sync-staging  # none
npx wrangler secret list --env production --cwd apps/api      # no ZERO_TRUST_* here
```
If an earlier version of this file was followed and `ZERO_TRUST_*` or `ACCESS_TEAM_DOMAIN` were put on an API Worker, delete them there, and `ACCESS_TEAM_DOMAIN` from `comandes-access-sync` too (`npx wrangler secret delete ACCESS_TEAM_DOMAIN --name comandes-access-sync`). Each delete is a new version, so not while an event is open:
```sh
npx wrangler secret delete ZERO_TRUST_API_TOKEN --env production --cwd apps/api
npx wrangler secret delete ZERO_TRUST_ACCOUNT_ID --env production --cwd apps/api
npx wrangler secret delete ZERO_TRUST_LIST_ID --env production --cwd apps/api
npx wrangler secret delete ACCESS_TEAM_DOMAIN --env production --cwd apps/api
```
and the same with `--env staging`. If the token itself was ever on an API Worker, roll it (Dashboard › the token › Roll) and set the new one on `comandes-access-sync` only.

## Rotating

Never while an event is open: each `secret put` deploys a new version.

- Stripe: create the new restricted key, set it (it applies at once, with no separate deploy), then expire the old key in the Dashboard.
- Stripe webhook: Dashboard › the endpoint › Roll secret (Stripe accepts both for up to 24 h), then set the new one.
- PAYCOMET: create a new API key in the panel, set `PAYCOMET_API_TOKEN`, then delete the old key. A new terminal password: set `PAYCOMET_PASSWORD` right after changing it in the panel. Until both match, notifications fail their hash check; the API's checks of pending payments still find them.
- Cloudflare token: roll it in the Dashboard, then set it on `comandes-access-sync` (`--name comandes-access-sync`).
- Google: create a new key, set it, then delete the old key with gcloud.
- `SESSION_PEPPER`, `PIN_PEPPER` and the VAPID pair: see their entries; rotating them has visible effects.
- APNs and FCM: once, outside any event, since Expo holds copies ([`APNS_PRIVATE_KEY`](#apns_private_key), [`FCM_SERVICE_ACCOUNT`](#fcm_service_account)).
- `PUBLISH_TOKEN`: [its entry](#publish_token-the-update-workers). It's the one secret that may change while an event is open.
- The phones' release files: replace the file, then rerun `! scripts/github-secrets.sh`. The update signing keys can't simply rotate: a new key needs a new key id and new builds on every phone (`apps/member/app.config.ts`).
