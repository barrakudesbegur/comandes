# Secrets

Every secret the API Worker needs, how to make each one, and the command that sets it. The list is `secrets.required` in `apps/api/wrangler.jsonc` (30 Nov 2026). Once `apps/api/.dev.vars.example` exists, keep the two in step.

No value is ever written here or anywhere in git. Resource ids and URLs are in [infra.md](infra.md).

## How to set them

- Two Workers, one per environment: `--env staging` (`comandes-staging`, Stripe test mode) and `--env production` (`comandes`, Stripe live mode). Each needs every secret, with its own value unless the entry says otherwise.
- Run the commands from the repo root. `--cwd apps/api` points wrangler at the API's config.
- **The first deploy fails until every required secret is set**, because `secrets.required` makes `wrangler deploy` check them. Set them all first. If the Worker doesn't exist yet, the first `secret put` asks whether to create it: answer yes. Or the lead deploys with `--secrets-file` from a temporary file outside the repo.
- Some values won't exist for the first staging deploy (the Google key, the drive, the template, the Expo token, the Zero Trust token). Until then the lead sets the word `disabled`, and the API treats `disabled` as that integration switched off (W3 owns that check).
- **In Claude Code's `!` mode, wrangler can't ask for the value.** Copy the value to the clipboard, then run the `pbpaste |` command shown, which also clears the clipboard. In a normal terminal you can drop `pbpaste |` and paste at wrangler's prompt instead.
- **Each `secret put` deploys a new version of the Worker**, which drops the hibernated sockets just like a deploy. Never change a secret while an event is open.
- Check what's set: `npx wrangler secret list --env production --cwd apps/api` (names only).
- Locally, the same names go in the gitignored `apps/api/.dev.vars`, with test-mode values.

## Summary

| Secret | What | Who sets it |
|---|---|---|
| `SESSION_SIGNING_KEY` | signs comandes' own access tokens | **lead** (generated) |
| `ACCESS_TEAM_DOMAIN` | the Access team URL | **lead** (known value) |
| `ACCESS_OIDC_ISSUER` | the Access app's issuer | **lead** (known value) |
| `ACCESS_OIDC_CLIENT_ID` | the Access app's client id | **lead** (known value) |
| `ZERO_TRUST_API_TOKEN` | edits the `comandes-external` list | **user** |
| `ZERO_TRUST_ACCOUNT_ID` | the Cloudflare account id, for the list API | **lead** |
| `ZERO_TRUST_LIST_ID` | the `comandes-external` list | **lead** (known value) |
| `STRIPE_SECRET_KEY` | a restricted key | **user** (both modes: Stripe asks for two-factor) |
| `STRIPE_PUBLISHABLE_KEY` | handed to clients in `GET /events/{id}` | **lead** |
| `STRIPE_WEBHOOK_SECRET` | verifies Stripe's webhooks | **lead** on staging, **user** on production |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Web Push for the customer app | **lead** (generated) |
| `VAPID_SUBJECT` | the contact in Web Push requests | **lead** |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | the `comandes-sheets` key, JSON | **user** creates it; then either can set it |
| `GOOGLE_SHARED_DRIVE_ID` | where the report copies go | **lead**, once the user names the drive |
| `GOOGLE_SHEETS_TEMPLATE_ID` | the report template | **lead**, once the template exists (W11) |
| `EXPO_ACCESS_TOKEN` | Expo Push with enhanced security | **user** |

## Each secret

### `SESSION_SIGNING_KEY`
- **What:** the key that signs comandes' own member access tokens. 32 random bytes, base64. Different per environment. Changing it logs every member out, so keep the production one stable.
- **Lead sets it:**
  ```sh
  ! openssl rand -base64 32 | tr -d '\n' | npx wrangler secret put SESSION_SIGNING_KEY --env staging --cwd apps/api
  ! openssl rand -base64 32 | tr -d '\n' | npx wrangler secret put SESSION_SIGNING_KEY --env production --cwd apps/api
  ```
  If W1's code expects another format (a JWK, say), generate that instead and note it here.

### `ACCESS_TEAM_DOMAIN`
- **What:** `https://barrakudesbegur.cloudflareaccess.com`. The same in both environments. Not really secret.
- **Lead sets it:**
  ```sh
  ! printf %s https://barrakudesbegur.cloudflareaccess.com | npx wrangler secret put ACCESS_TEAM_DOMAIN --env staging --cwd apps/api
  ! printf %s https://barrakudesbegur.cloudflareaccess.com | npx wrangler secret put ACCESS_TEAM_DOMAIN --env production --cwd apps/api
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
- **No client secret is set.** comandes is a public client with PKCE ("Allow PKCE without Client Secret" is on). Access did make a secret; nobody copied it (infra.md › Needs the user).

### `ZERO_TRUST_API_TOKEN`
- **What:** a Cloudflare API token that lets the Worker add and remove addresses in `comandes-external` (`PATCH /accounts/{account_id}/gateway/lists/{list_id}` with `append` and `remove`).
- **It can't be limited to one list.** That endpoint accepts only **Zero Trust Write**, and the same permission can edit Access applications. Keep it as narrow as Cloudflare allows:
  1. Prefer an **account-owned** token, so it doesn't depend on one person's login: Dashboard › Manage Account › Account API Tokens › Create Token › Custom token. (A user token from My Profile › API Tokens works the same way.)
  2. Name: `comandes production: Zero Trust list` (and a second one, `comandes staging: …`, if staging gets its own; see below).
  3. Permissions: **Account › Zero Trust › Edit**. Nothing else.
  4. Account resources: **Include › Barrakudes** only.
  5. Client IP filtering: none. Workers don't call out from fixed addresses.
  6. TTL: an end date after the season, for example 31 Mar 2027, then renew.
  7. Create, and copy the token. Cloudflare shows it once.
- **User sets it:**
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put ZERO_TRUST_API_TOKEN --env production --cwd apps/api && pbcopy < /dev/null
  ```
- **Staging:** staging shares the list with production (infra.md › Open points). Until that's decided, the lead sets `disabled` on staging, so staging never edits the real list:
  ```sh
  ! printf %s disabled | npx wrangler secret put ZERO_TRUST_API_TOKEN --env staging --cwd apps/api
  ```
- **An option with no token at all:** an Access **External Evaluation** rule. At each login, Access asks a comandes endpoint whether this email may log in, and comandes answers from its own members table. No list and no token, but it needs code in W1 and a signing key pair. It's worth weighing if the token's breadth matters.

### `ZERO_TRUST_ACCOUNT_ID`
- **What:** the Cloudflare account id, which the list API needs in its path. The same in both environments. Kept as a secret only so it stays out of the public repo.
- **Lead sets it:** `npx wrangler whoami` shows it. Copy it, then:
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put ZERO_TRUST_ACCOUNT_ID --env staging --cwd apps/api
  ! pbpaste | tr -d '\n' | npx wrangler secret put ZERO_TRUST_ACCOUNT_ID --env production --cwd apps/api && pbcopy < /dev/null
  ```

### `ZERO_TRUST_LIST_ID`
- **What:** the id of `comandes-external`.
- **Lead sets it:**
  ```sh
  ! printf %s a19172ac-fea3-46f2-a561-9e96501fe82e | npx wrangler secret put ZERO_TRUST_LIST_ID --env staging --cwd apps/api
  ! printf %s a19172ac-fea3-46f2-a561-9e96501fe82e | npx wrangler secret put ZERO_TRUST_LIST_ID --env production --cwd apps/api
  ```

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

### `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`
- **What:** comandes' Web Push key pair for the customer app. The public key is base64url (87 characters); the private key is a JWK JSON string, the format `@pushforge/builder` wants for `privateJWK`. A different pair per environment. **Keep production's stable:** a new pair makes every customer's existing push subscription stop working.
- **Lead sets them** (the keys go from a temporary file straight into wrangler; the file is deleted). Pin the generator to the version in `apps/api`'s `package.json` if it differs from 2.0.5:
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
- **What:** the JSON key of `comandes-sheets@comandes-reports.iam.gserviceaccount.com`, the whole file as one secret. The Worker signs a JWT with it for the Sheets and Drive scopes. One key per environment, so either can be revoked on its own.
- **User creates the keys** (gcloud is logged in with the account that owns the project). The file goes into wrangler and is deleted at once:
  ```sh
  ! F=$(mktemp) && gcloud iam service-accounts keys create "$F" --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --project=comandes-reports && npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY --env staging --cwd apps/api < "$F"; rm -f "$F"
  ! F=$(mktemp) && gcloud iam service-accounts keys create "$F" --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --project=comandes-reports && npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY --env production --cwd apps/api < "$F"; rm -f "$F"
  ```
  The lead can't do this for the user: creating a key hands out a credential of the user's Google project.
- See the keys: `gcloud iam service-accounts keys list --iam-account=comandes-sheets@comandes-reports.iam.gserviceaccount.com --managed-by=user`. Revoke one: `gcloud iam service-accounts keys delete <key id> --iam-account=…`.
- The key works only after the service account is a member of the shared drive (infra.md › Needs the user › 6).

### `GOOGLE_SHARED_DRIVE_ID`
- **What:** the id of the organization's shared drive where each event's report copy goes. The last part of the drive's URL. Staging can use the same drive (its copies are named after staging's events) or a separate one.
- **Lead sets it** once the user has named the drive and added the service account:
  ```sh
  ! printf %s <drive id> | npx wrangler secret put GOOGLE_SHARED_DRIVE_ID --env staging --cwd apps/api
  ! printf %s <drive id> | npx wrangler secret put GOOGLE_SHARED_DRIVE_ID --env production --cwd apps/api
  ```

### `GOOGLE_SHEETS_TEMPLATE_ID`
- **What:** the id of the template spreadsheet (from its URL, `/spreadsheets/d/<id>/`). It must be in the shared drive, or shared with the service account.
- **Lead sets it** once W11 has made the template:
  ```sh
  ! printf %s <spreadsheet id> | npx wrangler secret put GOOGLE_SHEETS_TEMPLATE_ID --env staging --cwd apps/api
  ! printf %s <spreadsheet id> | npx wrangler secret put GOOGLE_SHEETS_TEMPLATE_ID --env production --cwd apps/api
  ```

### `EXPO_ACCESS_TOKEN`
- **What:** an Expo access token, sent as `Authorization: Bearer …` to Expo's push API. Expo requires it once **Enhanced Security for Push Notifications** is on in the project's settings on expo.dev, which is recommended: without it, anyone who learns a member's push token can send them pushes.
- **User creates it:** expo.dev › the Barrakudes account (or organization) › Settings › Access tokens › create a **robot** token with only the access it needs, named `comandes push`. Copy it once. One token can serve both environments.
- **User sets it:**
  ```sh
  ! pbpaste | tr -d '\n' | npx wrangler secret put EXPO_ACCESS_TOKEN --env staging --cwd apps/api
  ! pbpaste | tr -d '\n' | npx wrangler secret put EXPO_ACCESS_TOKEN --env production --cwd apps/api && pbcopy < /dev/null
  ```

## Rotating

Never while an event is open: each `secret put` deploys a new version.

- Stripe: create the new restricted key, set it (it applies at once, with no separate deploy), then expire the old key in the Dashboard.
- Stripe webhook: Dashboard › the endpoint › Roll secret (Stripe accepts both for up to 24 h), then set the new one.
- Cloudflare token: roll it in the Dashboard, then set it.
- Google: create a new key, set it, then delete the old key with gcloud.
- `SESSION_SIGNING_KEY` and the VAPID pair: see their entries; rotating them has visible effects.
