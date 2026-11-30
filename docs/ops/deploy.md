# Deploying

How comandes gets to Cloudflare, how to undo a deploy, and the CI checks around it. Written by W11 on 30 Nov 2026. The phone builds are in [mobile.md](mobile.md); the secrets in [secrets.md](secrets.md); the resources in [infra.md](infra.md).

## What goes where

| What | Worker | Hostname | Config | Command |
|---|---|---|---|---|
| The API (`/v1`), the customer app, the ready board | `comandes-staging` · `comandes` | `comandes-staging.barrakudesbegur.org` · `comandes.barrakudesbegur.org` | `apps/api/wrangler.jsonc` | `npm run deploy:staging` · `npm run deploy:production` |
| The member app's web build | `comandes-equip-staging` · `comandes-equip` | `equip-comandes-staging.barrakudesbegur.org` · `equip-comandes.barrakudesbegur.org` | `apps/member-web/wrangler.jsonc` | `npm run deploy:member-web:staging` · `npm run deploy:member-web:production` |
| The Zero Trust list Worker | `comandes-access-sync` | none (service binding only) | `apps/access-sync/` (W3, not written yet) | see [Before the first deploy](#before-the-first-deploy) |

All of them run `scripts/deploy.ts`. Run them from the repo root, logged in with `npx wrangler login` (wrangler's OAuth). The same script runs in GitHub Actions with an API token ([From GitHub Actions](#from-github-actions)).

Use the root scripts, not `npm run deploy:* -w @comandes/api`: the API workspace's own scripts skip the migrations and the guard.

## What each command does

**`npm run deploy:staging`** and **`npm run deploy:production`** (the API):
1. Production only: refuses if the working tree has uncommitted changes, so every version names a commit. `node scripts/deploy.ts api production --allow-dirty` skips that check.
2. Production only: [the guard](#the-guard-no-deploys-while-an-event-is-open).
3. Builds the customer app (`npm run build -w @comandes/customer`, with its size budget).
4. Applies the D1 migrations remotely (`wrangler d1 migrations apply DB --remote --env …`). On a laptop, wrangler lists them and asks first; D1 takes a backup before applying.
5. `wrangler deploy --env … --tag <commit> --message "<commit>: <subject>"`. The tag shows in `wrangler deployments list`.

**`npm run deploy:member-web:staging`** and **`…:production`** (the member web build):
1. The same two production checks.
2. `expo export --platform web --clear` into `apps/member-web/dist`, with `EXPO_PUBLIC_API_ORIGIN` set to that environment's API.
3. Writes `dist/_headers` (below) and `dist/.assetsignore`.
4. `wrangler deploy --config apps/member-web/wrangler.jsonc --env …`, tagged the same way.

**Others:**
- `npm run deploy:guard`: only the guard, against production. `node scripts/deploy.ts guard staging` for staging.
- `npm run deploy:dry-run`: builds both, then `wrangler deploy --dry-run` for both Workers, with production's config. No guard, no migrations, no upload, no credentials. CI runs it.
- `node scripts/deploy.ts all <env>`: both, the API first.

Order on a release day: the API first (it may add what the web build calls), then the member web build. EAS updates for the phones come last (mobile.md), and [never while an event is open](#phone-updates-never-while-an-event-is-open).

## Before the first deploy

- **Workers Paid is required, now.** On Workers Free, the account's Durable Object quota (100k SQLite rows written a day) is shared with quina, and it ran out at 06:50 UTC on 30 Nov. From then until 00:00 UTC every `EventRoom` write fails: no orders, no payments. Staging tests can't rely on Free either. Dashboard › Compute › Workers plans › Paid (infra.md › Needs the user).
- **Secrets:** set them first (secrets.md). The deploy doesn't check them (`secrets.required` is only at the top level), but the API switches an integration off while its secrets are missing.
- **Production needs `comandes-access-sync` first.** `env.production` has a service binding to it (`ACCESS_SYNC`, entrypoint `AccessSync`), and a binding to a Worker that doesn't exist fails the deploy. Once W3 has written `apps/access-sync`, deploy it before the API: `npx wrangler deploy --env production --cwd apps/access-sync`, then set its secrets (secrets.md › The Zero Trust list Worker). Staging has no binding until that Worker exists.
- **Custom domains:** none of the four hostnames has a DNS record (infra.md), so the first deploy of each Worker creates the record and the certificate. The certificate can take a few minutes.
- **The Stripe webhook endpoints** can only be created once the Worker answers (secrets.md › `STRIPE_WEBHOOK_SECRET`).

After a deploy:
```sh
curl -fsS https://comandes-staging.barrakudesbegur.org/v1/health
curl -sI https://equip-comandes-staging.barrakudesbegur.org/auth | grep -iE 'content-security|strict-transport|x-frame'
npx wrangler deployments list --env staging --cwd apps/api
```

## The guard: no deploys while an event is open

A deploy (or a rollback, or a `secret put`) makes a new version. Durable Objects then adopt the new code:
- by default within 5 minutes (deferred), or once they hibernate;
- hibernated WebSockets survive the swap, but an `EventRoom` that's busy all night won't hibernate, so it's reset when the delay runs out;
- for those minutes, the new Worker can talk to an `EventRoom` still running the old code.

The member web build has the same problem: a member's open page asks for route chunks that the new version no longer has. So production deploys of both refuse while any event is open.

**How it checks.** It runs, through wrangler:
```sh
npx wrangler d1 execute DB --remote --env production --json --command "SELECT slug, name FROM events WHERE status = 'open'" --cwd apps/api
```
These are the same rows `GET /v1/events?status=open` returns: the API reads the D1 mirror of each event's status. Before the first migration there's no `events` table, so it passes. Anything else it can't read (wrangler fails, odd JSON) makes it refuse.

**Why this and not the API.** Two other options were considered:
- `GET /v1/events?status=open` with an admin token from the env: member access tokens last 1 h (`apps/api/src/auth/sessions.ts`), so there's no token to keep in CI, and pasting one into a workflow input would show it in a public repo's run;
- a field on the public `GET /v1/health`: it needs a contract change and tells everyone when an event is open.

Reading D1 with wrangler needs nothing but the credentials the deploy already has, works on a laptop and in Actions, and fails closed.

**Emergencies.** If a fix can't wait until the event closes:
1. Prefer a [rollback](#rolling-back) to the last good version. It has the same effect on the `EventRoom`, but it's known code.
2. Otherwise, name the open events' slugs (comma-separated, in slug order), and expect the bar view and phones to reconnect:
   ```sh
   COMANDES_DEPLOY_DURING_EVENT=<slug> npm run deploy:production
   ```
   The guard prints the slugs it found. Tell the bar and the managers first: the apps ride out the reconnect (ADR 0007), but for a few minutes some actions may fail and be retried.

## Phone updates: never while an event is open

**Hard rule: no EAS update goes to the `production` channel while an event is open.** That includes a one-line fix, a text change and `eas update:rollback`, which publishes too. The only exception is the emergency below.

**Why.** The app never swaps code under a member's finger. It applies a downloaded update at the next cold start, or after 8 s without a touch on the event picker (`apps/member/src/platform/updates.ts`). So during an event an update lands at random:
- each phone switches whenever it happens to restart;
- for the rest of the night, members run two versions side by side;
- a bad update hits at the worst moment, and the only fix is another update.

**How it's enforced.** Publish to production only with:
```sh
npm run update:production -- --message "<what changed>"
```
- It runs the deploys' guard first (`node scripts/deploy.ts guard production`) and refuses while any event is open, or when it can't tell.
- Never call `npm run eas -- update --channel production` directly.
- `npm run update:preview -- --message "…"` publishes to the staging builds, with no guard.

**Emergency.** As for deploys, a manager agrees first. Then:
```sh
COMANDES_DEPLOY_DURING_EVENT=<slug> npm run update:production -- --message "<what changed>"
```
Tell the members to close the app fully and reopen it. Until each one does, they keep running the old version.

## Rolling back

A rollback points traffic back at an earlier version. It doesn't rebuild anything, and it takes effect in seconds.

```sh
npx wrangler deployments list --env production --cwd apps/api           # which version is live, with tags
npx wrangler versions list --env production --cwd apps/api              # the last versions, newest first
npx wrangler rollback --env production --cwd apps/api                   # back to the version before; it asks
npx wrangler rollback <version-id> --env production --cwd apps/api --message "<why>"

# The member web build
npx wrangler rollback --config apps/member-web/wrangler.jsonc --env production
```

Know before you roll back:
- **Migrations stay.** A rollback doesn't touch D1. The old code meets the new schema, which is why migrations only ever add (expand first; remove in a later release, once no live version reads the old shape).
- **To undo a migration,** restore D1 to a moment before it, with Time Travel (the last 30 days). It throws away every write since then, so never while an event is open:
  ```sh
  npx wrangler d1 time-travel info DB --env production --cwd apps/api --timestamp 2026-12-20T10:00:00Z
  npx wrangler d1 time-travel restore DB --env production --cwd apps/api --timestamp 2026-12-20T10:00:00Z
  ```
- **Durable Object class changes block it.** Cloudflare refuses a rollback across a change to a Durable Object class (a `migrations` entry in `wrangler.jsonc`). Deploy a fix instead.
- **Secrets:** each version carries its own secrets. If they changed since the target version, wrangler says so and asks again.
- **Only the last 100 versions** can be rolled back to.
- **Static assets roll back with their version.** An open page may still ask for the newer version's files; a reload fixes it.
- **The rule still holds:** a rollback is a new deployment for the `EventRoom`. During an event, roll back only to escape something worse.

## Gradual deployments

`npx wrangler versions upload --env staging --cwd apps/api`, then `npx wrangler versions deploy <new>@10% <old>@90% --env staging --cwd apps/api`, then 100%. With Durable Objects, each object runs one version, so one event is always all on one version: a percentage splits events, not requests. comandes runs one event at a time, so gradual deployments add nothing on the night. They're fine for staging experiments. `wrangler deploy` is the normal path, and it's the one that applies Durable Object class changes.

## The member web build

`apps/member-web/wrangler.jsonc` is an assets-only Worker: no script, `not_found_handling: single-page-application` (so `/auth?code=…` after sign-in loads the app), on its own hostname so member sessions never share an origin with customer pages.

`scripts/deploy.ts` writes `dist/_headers` for the environment it deploys:
- **CSP:** `default-src 'self'`; scripts only from the site; styles also inline (react-native-web and expo-font insert `<style>` elements); images also from the API origin (illustrations), `data:`/`blob:`, and `https://*.googleusercontent.com` (members' Google profile photos); `connect-src` only the site and that environment's API (`https://…` and `wss://…`); no objects, no `<base>`, no forms, no frames; `frame-ancestors 'none'`; `upgrade-insecure-requests`.
- **HSTS** for two years, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, a `Permissions-Policy` that turns off the camera, microphone, location, payment and device APIs, and `X-Robots-Tag: noindex`.
- **Long caching** for `/_expo/static/*` and `/assets/*` (their names carry a hash).
- **No `Cross-Origin-Opener-Policy`:** sign-in opens Access in a popup, and COOP would cut the popup off from the page that opened it.

Checked on 30 Nov in Chrome against an export of the app: it renders with no CSP report except one `script-src 'eval'` from Zod's own feature probe (`new Function("")` in a `try`). Zod then works without it. `z.config({ jitless: true })` in the member app would silence the report.

## From GitHub Actions

`.github/workflows/deploy.yml` runs the same script, by hand only: Actions › Deploy › Run workflow, then pick the environment and the target (`all`, `api` or `member-web`). Or:
```sh
gh workflow run deploy.yml -f environment=staging -f target=all
gh run watch
```
It installs, runs `node scripts/deploy.ts <target> <environment>` (so production gets the guard), then checks `/v1/health`. Production runs only from `main`.

**One-time setup (the user):**
1. **The API token.** Dashboard › Manage Account › Account API Tokens › Create Token › Custom token:
   - Name: `comandes GitHub deploy`.
   - Permissions:
     - Account › Workers Scripts › Edit (the Workers, their versions and Durable Objects);
     - Account › D1 › Edit (migrations, and the guard's read);
     - Account › Account Settings › Read;
     - Zone › Workers Routes › Edit;
     - Zone › DNS › Edit, only if this token will make a Worker's first deploy (creating a custom domain). Deploy each Worker once from a laptop, and you can leave it out.
   - Account resources: Include › Barrakudes. Zone resources: Include › Specific zone › `barrakudesbegur.org`.
   - Client IP filtering: none (GitHub's runners have no fixed addresses). TTL: until 31 Mar 2027, then renew.
   - If a deploy fails with an authentication error naming another permission (R2, say), add that one here.
2. **The repo secrets** (copy each value, then run the line; it clears the clipboard):
   ```sh
   ! pbpaste | gh secret set CLOUDFLARE_API_TOKEN && pbcopy < /dev/null
   ! npx wrangler whoami   # copy the account id from its table
   ! pbpaste | gh secret set CLOUDFLARE_ACCOUNT_ID && pbcopy < /dev/null
   ```
   The account id is a secret only to keep it out of the public repo (CLAUDE.md).
3. **The environments.** Settings › Environments:
   - `production`: Required reviewers (yourself), and Deployment branches › Selected branches › `main`;
   - `staging`: no rules.

   The workflow creates them without rules if they don't exist, so do this before the first run.

## CI

`.github/workflows/ci.yml`, on every pull request and every push to `main`:
- **Check:** `npm run check`, and `openapi.json` is up to date.
- **Bundles:** `npm run deploy:dry-run`, so the customer build (with its size budget), the member web export and both Workers' configs are verified exactly as a deploy builds them.
- **Contract (pull requests only):** oasdiff compares `packages/contract/openapi.json` with the copy at the merge base of the pull request and `main`.
  - It writes the breaking changes (errors and warnings) to the job summary, as annotations, and as one comment on the pull request, which it updates on every push.
  - **Until 14 Dec it only comments.** From then on, error-level changes fail the check. The switch is one line in `ci.yml`: `OASDIFF_ENFORCE_FROM: '2026-12-14'`. Move the date if the freeze moves, or set a past date to enforce now.
  - oasdiff 1.41.0 is downloaded from its GitHub release and checked against its SHA-256. To update it, change `OASDIFF_VERSION` and `OASDIFF_SHA256` (from the release's `checksums.txt`).
  - Pull requests from forks get a read-only token, so they get the summary and annotations but no comment.
- npm's cache (`~/.npm`, keyed on `package-lock.json`) is restored by `actions/setup-node` in every job.

Check the workflows locally with `actionlint` (Homebrew), which also runs shellcheck on the scripts.
