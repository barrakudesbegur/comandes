# Off Expo's cloud: the plan

Approved by the user on 5 Dec 2026 (ADR 0016). The user asked for the definitive plan, with nothing put off for lack of time. The research behind it: `docs/research/2026-12-05-leaving-expo-services.md` and `docs/research/2026-12-05-expo/`.

The only dates set by something other than our work:
- **store reviews**: Play can take days, and Apple warns that 18–25 Dec is slow;
- **members installing a new build**;
- **the 22 Dec rehearsal and the 27 Dec Quina**, which keep a fallback switched on.

## The end state

From Expo we keep only open-source code that runs on our machines and in the app:
- the SDK, Expo Router and the native modules;
- the `expo-updates` and `expo-notifications` client libraries;
- `@expo/fingerprint`, and the Expo CLI for `prebuild` and `export`.

We use none of Expo's services, and there's no Expo login anywhere in the release path.

| What | Today (Expo's cloud) | Ours |
|---|---|---|
| Builds | EAS Build | `prebuild`, then `xcodebuild` and Gradle, from one script on the Mac and in GitHub Actions |
| Store uploads | EAS Submit | `xcrun altool` and the App Store Connect API; the Play Developer API |
| Automation | EAS Workflows (`.eas/workflows`) | GitHub Actions: prova on every push; production on a `v*` tag, with a reviewer |
| Build settings | EAS environments | Committed per-variant files; secrets in `.secrets/` and GitHub environments |
| Signing keys | Stored on Expo | `.secrets/`, the user's password manager, GitHub environments |
| Build numbers | Expo's counter | Minutes since 1 Jan 2026 UTC: no state, rises on any machine |
| "Is there a build for this fingerprint?" | EAS's build list | A git tag per build: `native/<channel>/<platform>/<fingerprint>` |
| Updates | EAS Update (`u.expo.dev`), unsigned on the free plan | `apps/updates`: a Worker and an R2 bucket per environment, speaking Expo's open protocol. **Signed** updates, bsdiff patches, and a log of each phone's version |
| Push | Expo Push (`exp.host`) | The API sends to Apple (APNs) and Google (FCM) itself, from the room's alarm |

**Cost: €0 a month.**
- GitHub's standard runners are free on a public repo, the Mac one included.
- The update Worker, R2 and D1 fit in Cloudflare's free allowances.
- Apple and Google charge nothing for push.

## What the app gains

- **Hotfixes reach every phone within minutes, with nobody restarting** (the user's rule):
  - a phone checks our server every 60 s while it's open;
  - it applies the new version at a safe moment: idle for 20 s, nothing unsent, not mid-payment or mid-typing, at most once a minute;
  - a banner offers «Actualitza» straight away;
  - straight after a cold start, if nobody has touched the app yet, it applies at once. One reopen is then always enough.
- **Smaller downloads on the venue's network.** Each update ships as a bsdiff patch against what the phone runs: kilobytes, not megabytes. The app already supports patches, and falls back to the full file by itself.
- **Signed updates.** A phone runs only code signed with our key, which lives on the laptop. Today, anyone who controls the Expo account can ship code to members' phones.
- **We can see who has what.** The update Worker records each phone's build and version, so we know when every phone has a hotfix.
- **Stale «a punt» notices clear themselves.** The app clears them when an order is taken or handed over. The silent push that was meant to do it, and never could, goes away.

## Decisions

1. **Credentials.**
   - Download Expo's Android upload keystores (prova and production) and the iOS distribution certificate's `.p12` through Expo's API, with the existing login, the way `eas credentials` does. They're written straight into `.secrets/` and never printed. If that fails, the user runs `npm run eas -- credentials` in their own terminal.
   - Download the App Store profiles from Apple with the App Store Connect API key we hold.
   - Play proves the keystore: an upload signed with a wrong key is refused.
   - Keep the upload keys we have: resetting one at Google takes about 48 h.
2. **Update servers, one per environment:**
   - `comandes-updates-staging.barrakudesbegur.org` serves prova builds;
   - `comandes-updates.barrakudesbegur.org` serves production builds.

   The URL tells them apart, so no channel header is needed. Each is a separate Worker (`apps/updates`, like `apps/access-sync`): an API deploy or rollback never touches the hotfix path.
3. **Update signing.** One key pair per environment: `rsa-v1_5-sha256`, certificates valid 10 years, key ids `preview-2026` and `production-2026`.
   - The certificates are committed in `apps/member/certs/`.
   - The production private key stays on the laptop only, in `.secrets/updates/`, backed up in the user's password manager. Production updates are published from the laptop only, after the open-event guard.
   - The preview key is also a GitHub secret, so prova updates publish on every push.
4. **Only preview and production builds take updates.** Development builds get no `updates` config, as now.
5. **The switch build removes every Expo project link from the native config:** `owner`, `extra.eas` and the `u.expo.dev` URL. The Expo project id stays in one JavaScript constant, used only by the Expo Push standby until the cut.
6. **A transition, until the cut on 28 Dec:**
   - `npm run update:<channel>` publishes each update to our server and to EAS. EAS serves the phones still on today's builds.
   - `app.config.ts` keeps a `LEGACY_EAS=1` branch that reproduces today's config exactly, so `eas update` still computes the runtimes the installed builds have: Android `73f0a584…` and iOS `6db7a362…`, plus preview's two.
   - Native config changes nothing else until the cut, or those runtimes would drift.
7. **Push sender: `PUSH_SENDER=direct|expo`**, a var on the API.
   - The app registers its own device token alongside the Expo token. This ships as a JavaScript update, so it reaches the installed builds too.
   - With `direct`, a device with its own token gets Apple or Google directly. A device with only an Expo token still goes through Expo.
   - `expo` is the kill switch until the cut.
   - The payloads copy Expo's format, so the app's tap routing doesn't change.
8. **Phones on today's builds** see a banner, «Instal·la la versió nova de l'app», linking to TestFlight or Play. They detect it from their update URL. After the cut they get no updates until they install.
9. **The ad hoc iPhone build retires.** TestFlight's public link now works: build 5 is `BETA_APPROVED`, checked 5 Dec. The organizer installs from the link.
10. **Patches** are made on the laptop at publish time, with Homebrew's `bsdiff` (classic BSDIFF40, the format the app's `bspatch` reads):
    - from each build's embedded bundle, extracted from the uploaded binary;
    - from the last five updates of that runtime.

    `/usr/bin/bspatch` checks each patch before upload.
11. **No percentage rollouts.** We don't use them today. Rollback republishes the previous update, and `rollBackToEmbedded` is a signed directive.
12. **The Expo account stays, dormant.** After the cut it holds no keys, no variables and no link to GitHub. Deleting it is the user's choice.

## The update Worker's API

Phones use the first two endpoints. The scripts use the rest, with `Authorization: Bearer <PUBLISH_TOKEN>`. The Worker checks every write: an asset's SHA-256, an update's signature against the environment's certificate, and that every asset it names exists. So a leaked publish token can't ship code, and the Worker holds no signing key.

| Endpoint | What |
|---|---|
| `GET /manifest` | Expo's protocol v1 (headers checked with zod). The newest update for the phone's platform and runtime, as stored (multipart, `expo-signature` on the part). A signed `rollBackToEmbedded` directive. Or `204` when the phone already runs the newest. Logs the phone in D1 |
| `GET` / `HEAD /assets/:hash` | Immutable, content-addressed. With `A-IM: bsdiff` and a known `Expo-Current-Update-ID`, a stored patch: `226`, `im: bsdiff`, `expo-base-update-id` |
| `PUT /admin/assets/:hash` | Upload an asset (its content type in the header) |
| `PUT /admin/updates/:platform/:runtime/:id` | Store a signed update record |
| `PUT /admin/embedded/:platform/:runtime/:id` | Record a build's embedded update (its launch asset), the base for patches |
| `PUT /admin/patches/:from/:to` | Upload a BSDIFF40 patch between two launch assets |
| `PUT` / `GET /admin/pointers/:platform/:runtime` | What phones on that runtime get: an update id, or a signed `rollBackToEmbedded` directive. Written last |
| `GET /admin/updates/:platform/:runtime` | The recent records, for patches and rollback |
| `GET /admin/clients` | Who runs what: platform, runtime, current update, last seen, recent failures |

R2 holds `assets/`, `updates/`, `embedded/`, `launch/<updateId>` (an update's launch asset), `patches/` and `pointers/`. D1 holds the phones' log (`EAS-Client-ID` is a random per-install id, not personal data).

## Workstreams

The lead does X0 first, then X1–X6 run as parallel agents, each in its own paths. Agents don't commit, they install only with `scripts/dep.sh`, and they run `npm run check -w` for their workspace. The lead reviews, integrates and commits.

| # | What | Owns |
|---|---|---|
| X0 | Lead: ADR 0016; the decisions log; the `PushTokenInput` contract change, with the openapi diff for quina (member-only, not in quina's subset); the D1 migration; update signing keys; downloading the credentials; the variant files (from today's EAS environment values) | `docs/adr`, `docs/plan.md`, `packages/contract`, `apps/api/migrations`, `apps/member/certs`, `apps/member/variants`, `.secrets/` |
| X1 | The update Worker. `GET /manifest` (multipart, stored signature, `noUpdateAvailable`, `rollBackToEmbedded`). `GET /assets/:hash`, immutable, answering 226 with a patch when the phone asks for one. A D1 log per phone (`EAS-Client-ID`, platform, runtime, current and embedded update, recent failures). Zod on every header. Workers-pool tests for protocol conformance: multipart, signatures, patches, directives | `apps/updates` |
| X2 | Release scripts, in TypeScript, used by the laptop and CI. `member-build` (prebuild, fingerprint override, build number, manual signing, archive or bundle, checks of the embedded runtime, entitlements and FCM, embedded bundle to R2, tag). `member-upload` (altool with JSON parsing; TestFlight group and review submission; Play edits with `mapping.txt`). `member-update` (export, runtime per platform, manifests, signing and checking, patches, upload in order with the pointer last, a phone-like smoke test, then the legacy EAS publish). `rollback`, `rollback-to-embedded`, `status` (who runs what). The root `update:*` scripts point at them | `scripts/member/`, root `package.json` scripts |
| X3 | API push: `apns.ts` (ES256 token reused for 50 minutes and kept in room storage; host by environment; every outcome mapped), `fcm.ts` (OAuth token cached), the outbox sending per device at most 6 at a time, `recipients` and `devices` for native rows, env (zod), the planner without the silent `order.taken`. A staging-only probe of APNs from the alarm. Tests with `fetchMock` | `apps/api` |
| X4 | Member app. `app.config.ts`: per-environment update URL and certificate, the legacy branch, Expo links removed. `push.ts`: both tokens, the token listener. `updates.ts` and `update-rules.ts`: the 60 s check, the safe-moment rule with holds (payments, a focused field), the cold-start apply, the «Actualitza» banner, the old-build banner. Clearing stale notices. Tests for every rule | `apps/member` |
| X5 | GitHub Actions. `member-prova.yml` (on push: fingerprint, then a build or a signed update, the legacy EAS publish until the cut). `member-release.yml` (on a `v*` tag or by hand, environment with a reviewer, open-event guard, build and upload when the fingerprint is new). Delete `.eas/workflows/` | `.github/workflows` |
| X6 | Docs. `mobile.md` rewritten around our pipeline; `deploy.md` (emergency update: under 2 minutes, no restarts); `runbook.md` (push down → `PUSH_SENDER=expo`; update server down → phones keep running, `wrangler rollback`); `rehearsal.md` (timed hotfix drill); `secrets.md` (every new secret, and who sets it); `infra.md` (the Worker, R2, D1, domains) | `docs/ops`, `docs/spec` where touched |

**The lead, after the agents:** `/code-review`, `npm run check`, then the steps below.

## Steps, gates and fallbacks

Each gate must pass before the next step. Each fallback keeps the event safe.

| # | Step | Gate | If it fails |
|---|---|---|---|
| 1 | APNs probe from the staging room's alarm | `403 MissingProviderToken` with an `apns-id` | iPhones stay on Expo Push; Android goes direct. Then try Cloudflare Containers |
| 2 | The legacy branch's fingerprints | Equal the four installed runtimes | Publish to EAS from a worktree at today's commit with the JS changes cherry-picked |
| 3 | Deploy both update Workers, then the API to staging (`PUSH_SENDER=direct` once the user has set the secrets) | Conformance tests green; a phone-like smoke test passes against staging | — |
| 4 | Prova builds from our pipeline: iOS to TestFlight internal, Android to Play internal | Play and Apple accept them; the embedded runtime equals the fingerprint; `aps-environment` is production; FCM is configured | Phones stay on today's builds, which keep taking updates through EAS until the cut. (EAS's cloud can't build the new config as is: it needs `extra.eas.projectId`, which would move the fingerprint, and its build counter is far below our numbers.) |
| 5 | Simulator (development-signed, APNs sandbox) and Android emulator (Google Play image) | An update arrives and applies at a safe moment; a patch applies; a tampered manifest is refused; push arrives, routes on tap and clears when taken | Fix and repeat |
| 6 | Production builds: iOS to TestFlight's external group, Android to Play's production track. A JS update through both servers. Production API with `PUSH_SENDER=direct` | Store approval; the borrowed-iPhone session passes on production APNs and a TestFlight build | Phones stay on today's builds and EAS; Expo push stays on |
| 7 | Members install. The update Worker's log shows who has moved | Every active member's phone on the new build | Stragglers keep getting EAS updates until the cut, with a banner asking them to install |
| 8 | Rehearsal | Timed drill: a hotfix reaches every phone without restarts; push works; a `PUSH_SENDER` switch drill | Note it, fix it, and keep the fallback on for the 27th |
| 9 | **The cut**, the day after the Quina | — | — |

**The cut (Mon 28 Dec):**
- Delete the legacy branch and the EAS publish step.
- The app stops asking Expo for push tokens and turns off its automatic registration with Expo (a JavaScript update).
- Remove the API's Expo sender, `expo_push_tokens` (a migration) and `PushTokenInput.token`.
- Delete `eas.json` and the `npm run eas` script.
- On Expo: delete the credentials, environment variables and robot tokens, and unlink GitHub.
- Rotate the FCM key Expo holds, and replace the APNs key (the user, about 2 minutes in Apple's portal).

## Milestones

| When | Done when |
|---|---|
| Sat 5 Dec | Plan approved; X0 done; X1–X6 started |
| Sun 6 Dec | `npm run check` green. Gates 1–5 passed. Staging on direct push. Prova builds on TestFlight and Play internal |
| Mon 7 Dec | Production builds submitted; production API on direct push; the JS update out through both servers |
| By Fri 11 Dec | Store approvals. The borrowed-iPhone session. Members told to install (Play auto-updates; TestFlight link in the group chat) |
| Tue 15 Dec | Native freeze. Adoption checked; stragglers reminded |
| By 24 Dec | The hotfix and push drills, at home (rehearsal.md › 11, 12). No rehearsal on 22 Dec |
| Sun 27 Dec | The Quina: our pipeline, our updates and our push, with EAS and Expo Push as the fallback |
| Mon 28 Dec | The cut: no Expo services left |

## What the user does

1. **Approve this plan.** Approval also covers the agent downloading the signing keys from Expo into `.secrets/`.
2. **Set the Worker secrets** (`docs/ops/secrets.md` will list the exact commands, run with `!`): `APNS_PRIVATE_KEY` and `FCM_SERVICE_ACCOUNT` on the API, and each update Worker's `PUBLISH_TOKEN` (generated by the command), on staging and production.
3. **Set the GitHub environments and their secrets** with one script we write (`! scripts/github-secrets.sh`). It reads `.secrets/` and runs `gh`:
   - `member-prova`: the preview update key and staging's publish token, the prova keystore, the distribution certificate and profiles, the App Store Connect key, the Play key, `google-services.json`;
   - `member-release`: the same for production, minus the update key, with you as the required reviewer.
4. **Back up** to your password manager: the production update signing key, the Android keystores and the distribution `.p12`.
5. **One borrowed-iPhone session**, about 30 minutes, after step 6's builds: install from TestFlight, then receive a push and an update.
6. **Tell the members** to install the new build, with a short message we draft. Also ask the organizer to switch from the ad hoc build to the TestFlight link.
7. **At the cut**, about 5 minutes: replace the APNs key in Apple's portal; we handle the rest.
