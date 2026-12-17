# Deploying

How Comandes gets to Cloudflare, how to undo a deploy, and the CI checks around it. Written by W11 on 30 Nov 2026. The phone builds are in [mobile.md](mobile.md); the secrets in [secrets.md](secrets.md); the resources in [infra.md](infra.md).

## What goes where

| What | Worker | Hostname | Config | Command |
|---|---|---|---|---|
| The API (`/v1`), the customer app, the ready board | `comandes-staging` · `comandes` | `comandes-staging.barrakudesbegur.org` · `comandes.barrakudesbegur.org` | `apps/api/wrangler.jsonc` | `npm run deploy:staging` · `npm run deploy:production` |
| The member app's web build | `comandes-equip-staging` · `comandes-equip` | `equip-comandes-staging.barrakudesbegur.org` · `equip-comandes.barrakudesbegur.org` | `apps/member-web/wrangler.jsonc` | `npm run deploy:member-web:staging` · `npm run deploy:member-web:production` |
| The Zero Trust list Worker | `comandes-access-sync` | none (service binding only) | `apps/access-sync/` (W3, not written yet) | see [Before the first deploy](#before-the-first-deploy) |
| The phones' update servers (ADR 0016) | `comandes-updates-staging` · `comandes-updates` | `comandes-updates-staging.barrakudesbegur.org` · `comandes-updates.barrakudesbegur.org` | `apps/updates/wrangler.jsonc` | `npm run deploy:staging -w @comandes/updates` · `npm run deploy:production -w @comandes/updates` |

The API and the member web build run `scripts/deploy.ts`. Run them from the repo root, logged in with `npx wrangler login` (wrangler's OAuth). The same script runs in GitHub Actions with an API token ([From GitHub Actions](#from-github-actions)).

**The update Workers** deploy with their own workspace scripts, which apply their D1 migration first (`wrangler d1 migrations apply DB --remote`), then `wrangler deploy --env …`. They have no guard and no Durable Object: a deploy or rollback there never touches an event's room, and phones just retry at their next check. Check one with `curl -s https://comandes-updates.barrakudesbegur.org/manifest`: a `400` with `badHeaders` means it answers (a phone sends the protocol's headers).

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

Order on a release day: the API first (it may add what the web build calls), then the member web build. Updates for the phones come last (mobile.md), and [never while an event is open](#phone-updates-never-while-an-event-is-open).

## Before the first deploy

- **Workers Paid is required, now.** On Workers Free, the account's Durable Object quota (100k SQLite rows written a day) is shared with quina, and it ran out at 06:50 UTC on 30 Nov. From then until 00:00 UTC every `EventRoom` write fails: no orders, no payments. Staging tests can't rely on Free either. Dashboard › Compute › Workers plans › Paid (infra.md › Needs the user).
- **Secrets:** set them first (secrets.md). The deploy doesn't check them (`secrets.required` is only at the top level), but the API switches an integration off while its secrets are missing.
- **Production needs `comandes-access-sync` first.** `env.production` has a service binding to it (`ACCESS_SYNC`, entrypoint `AccessSync`), and a binding to a Worker that doesn't exist fails the deploy. Once W3 has written `apps/access-sync`, deploy it before the API: `npx wrangler deploy --env production --cwd apps/access-sync`, then set its secrets (secrets.md › The Zero Trust list Worker). Staging has no binding until that Worker exists.
- **Custom domains:** none of the four hostnames has a DNS record (infra.md), so the first deploy of each Worker creates the record and the certificate. The certificate can take a few minutes.
- **The Stripe webhook endpoints** can only be created once the Worker answers (secrets.md › `STRIPE_WEBHOOK_SECRET`).
- **PAYCOMET's notification URL** goes in its panel, one per terminal, once the Worker with `/v1/paycomet/notifications` is deployed (infra.md › PAYCOMET). Then the four `PAYCOMET_*` secrets (secrets.md › PAYCOMET); until all four are set, PAYCOMET stays off and customers pay with Stripe.
- **Redsys** needs nothing in its admin module per URL (comandes sends the notification and return URLs with every payment), but the terminal's notification settings must be on (infra.md › Redsys) before its three secrets (secrets.md › Redsys). The deploy itself changes nothing until those secrets exist. **The third secret makes Redsys every event's default** in that environment, so it waits for docs/plan-redsys.md › Go-live checklist: quina's copy updated, the member app updated first (`update:production`), and no event open.

After a deploy:
```sh
curl -fsS https://comandes-staging.barrakudesbegur.org/v1/health
curl -sI https://equip-comandes-staging.barrakudesbegur.org/auth | grep -iE 'content-security|strict-transport|x-frame'
npx wrangler deployments list --env staging --cwd apps/api
```

**Open customer pages pick a deploy up by themselves.** The customer app compares its build with `/version.json` when its stream reconnects (a deploy resets the connections), when the page becomes visible, and every 5 minutes. It then reloads at a safe moment: never mid-payment, mid-typing or offline, keeping the URL and the cart. Expect open pages on the new build within about 30 s of a deploy, and 5 minutes at most. Drawings are content-addressed, so a new drawing reaches open menus as soon as its product is saved (runbook.md).

## The guard: no deploys while an event is open

A deploy (or a rollback, or a `secret put`) makes a new version. Durable Objects then adopt the new code:
- by default within 5 minutes (deferred), or once they hibernate;
- hibernated WebSockets survive the swap, but an `EventRoom` that's busy all night won't hibernate, so it's reset when the delay runs out;
- for those minutes, the new Worker can talk to an `EventRoom` still running the old code.

The member web build has the same problem: a member's open page asks for route chunks that the new version no longer has. So production deploys of both refuse while any event is open.

**After a member web deploy, wait about five minutes before using it or telling anyone.** Cloudflare answers with the old and the new build in turns while it spreads, and a page that mixes them stays blank (the console says `AsyncRequireError: Loading module … failed`). Seen on staging on 17 Dec, for five minutes and more after the deploy. Check that every script a page names answers 200, a few times in a row. A browser still blank after that needs a reload without the cache (Cmd+Shift+R).

**How it checks.** It runs, through wrangler:
```sh
npx wrangler d1 execute DB --remote --env production --json --command "SELECT slug, name FROM events WHERE status = 'open'" --cwd apps/api
```
These are the same rows `GET /v1/events?status=open` returns: the API reads the D1 mirror of each event's status. Before the first migration there's no `events` table, so it passes. Anything else it can't read (wrangler fails, odd JSON) makes it refuse.

**Why this and not the API.** Two other options were considered:
- `GET /v1/events?status=open` with an admin token from the env: member access tokens last 1 h (`apps/api/src/auth/sessions.ts`), so there's no token to keep in CI, and pasting one into a workflow input would show it in a public repo's run;
- a field on the public `GET /v1/health`: it needs a contract change and tells everyone when an event is open.

Reading D1 with wrangler needs nothing but the credentials the deploy already has, works on a laptop and in Actions, and fails closed.

**The phones' release workflow is the exception** (30 Nov, the lead's call). `GET /v1/health` also answers `openEvents`, the count of open events (only the count, nothing else about them). `.github/workflows/member-release.yml` refuses when it's above 0 or unreadable, so its environment needs no Cloudflare credentials. It was made for EAS Workflows, which ran on Expo's servers. Deploys and `npm run update:production` keep the D1 check above.

**Emergencies.** If a fix can't wait until the event closes:
1. Prefer a [rollback](#rolling-back) to the last good version. It has the same effect on the `EventRoom`, but it's known code.
2. Otherwise, name the open events' slugs (comma-separated, in slug order), and expect the bar view and phones to reconnect:
   ```sh
   COMANDES_DEPLOY_DURING_EVENT=<slug> npm run deploy:production
   ```
   The guard prints the slugs it found. Tell the bar and the managers first: the apps ride out the reconnect (ADR 0007), but for a few minutes some actions may fail and be retried.

## Phone updates: never while an event is open

**Hard rule: no update goes to the production phones while an event is open.** That includes a one-line fix and a text change. The only exception is the emergency below.

**Why.** An open phone now takes an update within a minute or two, at a safe moment: never mid-payment, mid-typing or with something unsent (mobile.md › [How a phone takes an update](mobile.md#how-a-phone-takes-an-update)). That's what makes the emergency path fast. But during an event:
- for a minute or two, members run two versions side by side, and the bar tablets reload;
- a bad update reaches every open phone within minutes, at the worst moment, and the fix is another update.

**How it's enforced.** Publish to production only with:
```sh
npm run update:production -- --message "<what changed>"
```
- It runs the deploys' guard first (`node scripts/deploy.ts guard production`) and refuses while any event is open, or when it can't tell.
- It refuses uncommitted changes, so every update names a commit.
- It runs on the laptop only: the production update signing key never leaves it.
- The release workflow (`.github/workflows/member-release.yml`, on a `v*` tag or by hand; mobile.md › [Releases](mobile.md#releases)) builds only and never publishes updates. It runs the guard too, through `openEvents` on `GET /v1/health`, before it builds anything.
- `npm run update:preview -- --message "…"` publishes to the staging builds, with no guard. `member-prova` does it on every push to main.

**Emergency.** As for deploys, a manager agrees first. Then, from a clean tree with the fix committed:
```sh
COMANDES_DEPLOY_DURING_EVENT=<slug> npm run update:production -- --message "<what changed>"
```
How it reaches the phones, with nobody restarting:
- **Phones on the new builds, open:** each checks within 60 s, downloads a small patch, and applies it at the next safe moment, 20 s without a touch. About **1–2 minutes**. Meanwhile the banner says «Hi ha una versió nova»; a member can tap «Actualitza» to take it at once. It still waits for unsent changes and for open sheets, dialogs or a payment.
- **In the background or locked:** once the member brings the app back and leaves it untouched for 20 s.
- **Closed:** right after the next cold start, before the first touch.
- **Phones on an old build** (made on EAS) don't get it: they get no updates since 5 Dec, and must install the new build.
- **Who has it:** `node scripts/member/update.ts status --channel production` lists the phones on each update. It lags by up to a minute.

If the native path is stuck, the member web build updates on deploy and works on any phone.

**A bad update.** Undo it with a rollback, which reaches the phones the same way, in about 1–2 minutes. One platform per command:
```sh
node scripts/member/update.ts rollback --channel production --platform <ios|android>               # the update before the current one
node scripts/member/update.ts rollback --channel production --platform <ios|android> --to <update id>   # a given one (update.ts list shows them)
node scripts/member/update.ts rollback-to-embedded --channel production --platform <ios|android>   # back to the build's own bundle
```
- They don't run the guard: they're how a bad update is undone, at an event too. Use them only for that.
- `status` flags an update that crashes at launch with `!!!`: expo-updates already went back to the previous one on those phones. Roll back anyway, so no phone takes it again.

## Rolling back

A rollback points traffic back at an earlier version. It doesn't rebuild anything, and it takes effect in seconds.

```sh
npx wrangler deployments list --env production --cwd apps/api           # which version is live, with tags
npx wrangler versions list --env production --cwd apps/api              # the last versions, newest first
npx wrangler rollback --env production --cwd apps/api                   # back to the version before; it asks
npx wrangler rollback <version-id> --env production --cwd apps/api --message "<why>"

# The member web build
npx wrangler rollback --config apps/member-web/wrangler.jsonc --env production

# The phones' update server: its code only. The updates themselves (R2) and its D1 stay
npx wrangler deployments list --env production --cwd apps/updates
npx wrangler rollback --env production --cwd apps/updates
```

A rollback of the update Worker is allowed while an event is open: it has no Durable Object, and phones keep running what they have until it answers again. A bad *update* is undone with `update.ts rollback` instead ([above](#phone-updates-never-while-an-event-is-open)).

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

`npx wrangler versions upload --env staging --cwd apps/api`, then `npx wrangler versions deploy <new>@10% <old>@90% --env staging --cwd apps/api`, then 100%. With Durable Objects, each object runs one version, so one event is always all on one version: a percentage splits events, not requests. Comandes runs one event at a time, so gradual deployments add nothing on the night. They're fine for staging experiments. `wrangler deploy` is the normal path, and it's the one that applies Durable Object class changes.

## The member web build

`apps/member-web/wrangler.jsonc` is a static-assets Worker with `not_found_handling: single-page-application` (so `/auth?code=…` after sign-in loads the app), on its own hostname so member sessions never share an origin with customer pages. Its small script (`apps/api/src/member-web.ts`) runs only for the hashed paths: see [Hashed assets](#hashed-assets-a-missing-file-is-a-404).

`scripts/deploy.ts` writes `dist/_headers` for the environment it deploys:
- **CSP:** `default-src 'self'`; scripts only from the site; styles also inline (react-native-web and expo-font insert `<style>` elements); images also from the API origin (illustrations), `data:`/`blob:`, and `https://*.googleusercontent.com` (members' Google profile photos); `connect-src` only the site and that environment's API (`https://…` and `wss://…`); no objects, no `<base>`, no forms, no frames; `frame-ancestors 'none'`; `upgrade-insecure-requests`.
- **HSTS** for two years, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, a `Permissions-Policy` that turns off the camera, microphone, location, payment and device APIs, and `X-Robots-Tag: noindex`.
- **Long caching** for `/_expo/static/*` and `/assets/*` (their names carry a hash).
- **No `Cross-Origin-Opener-Policy`:** sign-in opens Access in a popup, and COOP would cut the popup off from the page that opened it.

Checked on 30 Nov in Chrome against an export of the app: it renders with no CSP report except one `script-src 'eval'` from Zod's own feature probe (`new Function("")` in a `try`). Zod then works without it. `z.config({ jitless: true })` in the member app would silence the report.

## Hashed assets: a missing file is a 404

**The bug (production, 30 Nov).** With `not_found_handling: single-page-application`, any path with no file gets `index.html` with 200, and `_headers` gives it the requested path's headers. So a bundle name that wasn't there, `/assets/index-abc.js` or `/_expo/static/js/web/entry-abc.js`, came back as HTML marked `Cache-Control: public, max-age=31536000, immutable`. That happens during every deploy: a page from the new version asks an edge still on the old one for the new bundle, or the other way round. The browser, and the customer app's service worker (cache-first for `/assets/`), then kept HTML under a JS name for a year, and the app stayed blank.

**The fix.** Both Workers run their script first for the hashed paths (`assets.run_worker_first`): `/assets/*` on the API Worker, `/_expo/static/*` and `/assets/*` on the member web one. The script (`apps/api/src/http/assets.ts`) asks `env.ASSETS` for the file:
- a file comes back unchanged, with the `_headers` (immutable) the binding already applied;
- an HTML answer is the SPA fallback (a hashed file is never HTML), so it answers **404 with `Cache-Control: no-store`**;
- a 304 is checked again without validators, so a browser holding the bad copy can't have it confirmed.

`/v1/*` is unchanged; every other path is still plain static assets, with no Worker invocation. Tests: `apps/api/test/assets.test.ts`.

**Recovering browsers that kept the bad copy.** Server-side purges can't reach a browser cache or a service worker, so the files had to get new names. The customer app builds with hex hashes since this fix (`apps/customer/vite.config.ts`, `hashCharacters`), which renamed every file once; the member web build's entry and common chunks changed name with the same deploy. The zone's cache was purged by prefix too (dashboard › Caching › Configuration › Custom Purge › Prefix, the six prefixes below), though Workers static assets aren't cached by URL there.

**Check after a deploy** (both environments):
```sh
for host in comandes comandes-staging; do
  curl -sI https://$host.barrakudesbegur.org/assets/nope.js | grep -iE '^(HTTP|cache-control)'   # 404, no-store
done
for host in equip-comandes equip-comandes-staging; do
  curl -sI https://$host.barrakudesbegur.org/_expo/static/js/web/nope.js | grep -iE '^(HTTP|cache-control)'   # 404, no-store
done
# A real file: 200 and immutable. Take a name from the page.
curl -sI "https://comandes.barrakudesbegur.org$(curl -s https://comandes.barrakudesbegur.org/ | grep -oE '/assets/index-[^"]+\.js')" | grep -iE '^(HTTP|cache-control)'
```
Purged prefixes: `comandes.barrakudesbegur.org/assets`, `comandes-staging.barrakudesbegur.org/assets`, and `/_expo/static` and `/assets` on `equip-comandes` and `equip-comandes-staging`.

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

The phones' workflows, `member-prova.yml` and `member-release.yml`, are in mobile.md › [Releases](mobile.md#releases).

Check the workflows locally with `actionlint` (Homebrew), which also runs shellcheck on the scripts.
