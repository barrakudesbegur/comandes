# Over-the-air updates for the member app: stay on EAS Update, self-host, or both

Research for comandes, 5 Dec 2026. Nothing in the repo was changed.

**Method.** The deciding claims were checked against primary sources:
- the installed client, `node_modules/expo-updates` 58.0.23 (Swift, Kotlin and TypeScript);
- `@expo/fingerprint` 0.22.0 and `@expo/cli`'s export code, both installed;
- EAS's build-tools source on GitHub;
- Expo's docs and pricing page;
- the GitHub API on 5 Dec 2026, for stars, releases and open issues;
- the projects' own READMEs, licences and code.

Vendor marketing and third-party trackers are marked as such where they're used.

---

## 1. The recommendation in short

**A hybrid. Stay on EAS Update for the 22 Dec rehearsal and the 27 Dec event. Make the exit cheap now. Move to a small update Worker of our own on Cloudflare at the next native release, if the user still wants to leave.**

- **Now to 27 Dec: stay on EAS Update.**
  - It works today and costs nothing: a few dozen members against 1,000 MAU free.
  - Changing servers means a new build on every phone, because the update URL is baked into the binary. Those builds would land in the worst window:
    - Apple warns that reviews are slower from 18 to 25 Dec;
    - Play reviews can take up to 7 days (mobile.md);
    - EAS workflows have no CI/CD minutes until 1 Jan.
- **The real lever for "a hotfix reaches every phone fast" is the app, not the server** (§2). It can be fixed with a JavaScript-only update, shipped through EAS before 22 Dec and drilled at the rehearsal.
- **In January (optional, if the user still wants out of Expo's cloud): `apps/updates`.**
  - A Cloudflare Worker with R2 that speaks Expo's protocol to the **unchanged `expo-updates` client**.
  - Manifests are signed on the laptop at publish time, so the Worker never holds a key.
  - The switch rides on the next native release, which is needed anyway (the organization-account iPhone build with Tap to Pay, or the next SDK bump). It adds code signing at no cost.
  - During the transition, every update goes to both servers.
- **Not recommended:**
  - **Hot Updater, CodePush clones, Stallion:** each replaces the client.
  - **xprem:** it needs a Go server and Postgres, or Expo's API in its stateless mode.
  - **Runtime URL overrides:** Expo says not to use them in production, and while one is set the embedded fallback is off.

**Lock-in is low.**
- The app uses only protocol-generic `expo-updates` APIs (`checkForUpdateAsync`, `fetchUpdateAsync`, `useUpdates`, `reloadAsync`).
- The fingerprint is computed locally (`@expo/fingerprint`).
- We have no EAS code-signing keys to migrate.
- Leaving later costs the same as leaving now: one native release plus a Worker of about 2–4 days.
- What would deepen lock-in:
  - buying EAS code signing (Production plan, $199/month);
  - building logic on EAS Insights or channel-to-branch mapping;
  - keeping build-relevant variables only in EAS environments (§4.4).

---

## 2. What actually decides how fast a hotfix reaches the phones

**The server choice doesn't change hotfix latency. The client's check and apply rules do.** Today (`app.config.ts`, `src/platform/updates.ts`, `update-rules.ts`):
- `checkAutomatically: 'ON_LOAD'` with `fallbackToCacheTimeout: 0`:
  - a cold start launches the cached bundle at once;
  - it downloads a newer one in the background;
  - the new one applies **at the next cold start**.
- Back in the foreground, the app checks at most every 15 minutes.
- A downloaded update applies in place only on the event picker, after 8 s idle with nothing unsent.
- During an event, the picker skips straight to the open event (stated in `updates.ts`).

**Consequence for deploy.md's emergency step.** deploy.md says: "Tell the members to close the app fully and reopen it." In practice:
1. The first reopen launches the old bundle and downloads the fix.
2. The fix only runs after a **second** full restart.

Members will believe they have the fix after one restart.

**JavaScript-only fixes.** These ship through EAS Update before 22 Dec and work the same with any server later:
1. **Apply right after a cold start.** If the background download finishes while the member hasn't touched anything yet (the first few seconds after launch) and nothing is unsent, call `reloadAsync()` at once. One restart is then enough.
2. **Push a check from the API (optional).** `update:production` calls an admin endpoint after publishing. The API broadcasts on the event streams the app already listens to. The app then runs `checkForUpdateAsync` and `fetchUpdateAsync`, and applies the update at a safe moment, or offers «Reinicia per actualitzar».
   - EAS has no webhook for updates (only `BUILD` and `SUBMIT`), so the publish script must make the call.
   - With our own Worker, the server could do it itself.
3. **Drill it at the rehearsal on 22 Dec.** Publish a harmless update through the emergency path, and time how long until every phone runs it.

**The fallback that needs no update server at all:** the member web build (equip-comandes…, on Cloudflare) updates on deploy. A member can use it on any phone if the native path is stuck.

Changing `fallbackToCacheTimeout` (for example, wait 3 s at launch) would also help. But it's native config, so it changes the fingerprint and needs new builds: not before the event.

---

## 3. The `expo-updates` protocol (question 1)

**Spec:** https://docs.expo.dev/technical-specs/expo-updates-1/ (protocol version 1; version 0 is legacy). Expo's custom-server docs: "The remote service must implement the Expo Updates protocol" (https://docs.expo.dev/distribution/custom-updates-server/).

**Requests.** Taken from `FileDownloader.swift` in 58.0.23:

| Header | Value |
|---|---|
| `Expo-Protocol-Version` | `1` |
| `Expo-Platform` | `ios` or `android` |
| `Expo-Runtime-Version` | the fingerprint |
| `Accept` | `multipart/mixed,application/expo+json,application/json` |
| `Expo-API-Version` | `1` |
| `Expo-Updates-Environment` | `BARE` |
| `EAS-Client-ID` | a stable per-install UUID, useful for deterministic rollouts |
| `Expo-JSON-Error` | `true` |
| `Expo-Current-Update-ID` | the update now running |
| `Expo-Embedded-Update-ID` | the update inside the binary |
| `Expo-Recent-Failed-Update-IDs` | updates that crashed recently: free crash telemetry |
| `Expo-Extra-Params` | set by the app |
| stored `expo-server-defined-headers` | sent back as stored |
| `expo-expect-signature` | only when code signing is configured |
| `updates.requestHeaders` | whatever the build declares |

- **`expo-channel-name` is not in the spec.** It's an EAS convention.
- **EAS Build injects `expo-channel-name` only when `updates.url`'s host is `u.expo.dev`** (verified in `packages/build-tools/src/utils/expoUpdates.ts`, `isEASUpdateConfigured`). A custom server must get the channel another way: from `updates.requestHeaders` in the app config, or from the URL path.

**Responses.**
- **Format:** `multipart/mixed` with the optional parts `manifest`, `extensions` (`assetRequestHeaders`) and `directive`. A single JSON manifest is also allowed, but it can't carry directives.
- **Response headers:** `expo-protocol-version: 1`, `expo-sfv-version: 0`, and `cache-control: private, max-age=0`. The spec warns that a longer cache serves stale updates.
- **Manifest:** `id` (a UUID), `createdAt` (ISO 8601), `runtimeVersion`, `launchAsset`, `assets[]` (each with `key`, `contentType`, `url`, and optionally `hash` and `fileExtension`), `metadata`, and `extra`.
  - `hash` is the **base64url SHA-256** of the file, and the client verifies every asset against it.
  - Asset URLs must never change content, so assets can be cached forever (`immutable`).
- **Directives** (both handled in `UpdateResponse.swift` and `RemoteUpdate.kt`):
  - `noUpdateAvailable`;
  - `rollBackToEmbedded`, with `parameters.commitTime`.
- **Ordering:** the client loads a new update only if its `createdAt` is newer than the running one (`LoaderSelectionPolicyFilterAware.swift`). So **a rollback has to republish** the old update under a new id and a new `createdAt`, as `eas update:rollback` does. Replaying an old signed manifest can't downgrade a phone.
- **`extra.expoClient`** must hold the app's public config. Our app reads `Constants.expoConfig.extra.tapToPay`, `.version` and `.extra.eas.projectId` (push tokens), and in an update those come from the manifest.

**Code signing.**
- **Configuration:** `updates.codeSigningCertificate` (the path to a PEM X.509 certificate) and `codeSigningMetadata: { keyid, alg: 'rsa-v1_5-sha256' }`. RSA-PKCS1v1.5 with SHA-256 is the only algorithm.
- **Exchange:** the client sends `expo-expect-signature`. The server puts `expo-signature: sig="…", keyid="…"` on the manifest or directive **part**. The client verifies before downloading any asset.
  - The asset hashes are inside the signed manifest, so assets are covered too.
  - Tools: `npx expo-updates codesigning:generate` and `codesigning:configure`.
- **Certificate chains:** the client can accept a chain sent in a `certificate_chain` part (`EXUpdatesCodeSigningIncludeManifestResponseCertificateChain`). The app config has no key for it, so it would need a small config plugin. For us: use one long-lived certificate (for example 10 years) and rotate it with a native release.
  - **Gotcha:** the fingerprint hashes the config (the path and `keyid`), not the certificate file. **Change `keyid` when rotating**, or the runtime version won't change.

**Bundle diffs (bsdiff).** Newer clients (bsdiff has been on by default since SDK 55) ask for a patch with `A-IM` only for the launch asset. They apply one only if the response says it is one. A server that ignores `A-IM` stays conformant and serves the full bundle (verified in `FileDownloader.swift`).

**Can any conformant server serve an unmodified client?**
- **Yes.** The client is server-agnostic: the URL, headers and certificate all come from the native config.
- Independent servers (xprem, Tide, Expo's example) run stock `expo-updates`.
- **What a non-EAS server gives up:** EAS Insights, the dashboard, Expo's bsdiff generation (unless it builds its own), and EAS Build setting the channel header.

---

## 4. Fit with our stack (question 3)

### 4.1 Is there a ready Cloudflare implementation?

| Project | Stack | State on 5 Dec 2026 | Verdict |
|---|---|---|---|
| **Tide** (HashimTheArab/tide) | Workers + one R2 or S3 bucket, no database. Signs at publish (key file or AWS KMS). Rollouts, rollback, roll back to embedded, bsdiff | Created 19 Nov 2026. v0.3.1 on 4 Dec 2026. 1★, 4 open issues. MIT, pre-1.0 | The closest to what we'd build. Too young to depend on for December. A good **reference**; re-evaluate in January |
| cloudflare-expo-updates-server (isaiahbjork) | Workers + R2 | 10★, last push Jun 2026, **no licence** (all rights reserved) | Can't reuse the code |
| expo-updates-cloudflare-workers (khalisafkari) | Workers | 2★, MIT, last push Jan 2026 | Not maintained |
| Hot Updater's `@hot-updater/cloudflare` | Worker + D1 + R2 | Mature (below) | **Not the Expo protocol.** It needs Hot Updater's own client |

### 4.2 Proposed design (for January, if we go ahead)

**Where.** A separate Worker, `apps/updates`, on `updates.barrakudesbegur.org`, not inside `apps/api`:
- an API deploy or `wrangler rollback` then never touches the hotfix path;
- an update-server bug never touches orders.

It needs one R2 bucket (EU jurisdiction, like the others). It needs no D1 and no KV: KV is eventually consistent for about 60 s, while R2 reads through a binding are strongly consistent (https://developers.cloudflare.com/r2/reference/consistency/).

**R2 layout.**
- `assets/<sha256-base64url>`: immutable and content-addressed, shared across updates. Its content type is stored in `httpMetadata`. Served with `cache-control: public, max-age=31536000, immutable`.
- `updates/<channel>/<platform>/<runtime>/<updateId>.json`:
  ```
  { manifest: "<the exact JSON string>", signature: "sig=…, keyid=…",
    createdAt, message, commit }
  ```
- `pointers/<channel>/<platform>/<runtime>.json`, which holds one of:
  - `{ kind: 'update', updateId, rollout?: { updateId, percent, fallbackUpdateId } }`
  - `{ kind: 'rollBackToEmbedded', directive, signature }`

  Publishing writes this file last, as one atomic PUT.

**`GET /v1/manifest`.**
1. Check the headers with Zod: `expo-protocol-version` must be `1`, `expo-platform` must be `ios` or `android`, `expo-runtime-version` must be present, and `expo-channel-name` must be `preview` or `production`. Otherwise return 400.
2. Read the pointer.
   - With a rollout: pick by `hash(EAS-Client-ID + updateId) mod 100 < percent`.
   - If the chosen id equals `Expo-Current-Update-ID`, or nothing is published yet, return a signed `noUpdateAvailable`.
3. Return the stored manifest string byte for byte in a `manifest` part, with `expo-signature` on the part, plus `extensions: {"assetRequestHeaders":{}}`. Set the three required response headers.
4. Log `Expo-Recent-Failed-Update-IDs` (to logs or Analytics Engine) as a crash signal.

**`GET /v1/assets/:hash`.** Stream the R2 object with its content type and the immutable cache header. An R2 custom domain would also work: its relaxed cache consistency doesn't matter for content-addressed keys.

**The Worker holds no key.** Every manifest and directive is signed on the laptop at publish time. Workers' WebCrypto does support RSASSA-PKCS1-v1_5 and SHA-256 (https://developers.cloudflare.com/workers/runtime-apis/web-crypto/), if server-side signing were ever needed.

### 4.3 Publishing: what comes after `npx expo export` (a script, for example `scripts/updates.ts`)

1. **Guard.** Run the same open-event guard as `update:production` (`scripts/deploy.ts guard production`).
2. **Environment.** Load the channel's build variables: `APP_VARIANT`, `TAP_TO_PAY_*` and `EXPO_PUBLIC_API_ORIGIN` (§4.4).
3. **Export.** In `apps/member`, run `npx expo export --platform ios --platform android --output-dir <tmp>`.
   - It writes `metadata.json` (`version: 0`, `bundler: 'metro'`, and `fileMetadata.<platform>.bundle` with `assets[{ path, ext }]`), the Hermes `.hbc` bundles and the assets (checked in `@expo/cli`'s `exportApp.js` and `createMetadataJson.js`).
4. **Runtime version.** For each platform, run `npx expo-updates runtimeversion:resolve --platform ios|android`.
   - It's the same `fingerprint` policy and `fingerprint.config.cjs` that the builds use (`@expo/fingerprint`), so it **keeps the fingerprint runtime version unchanged**.
   - `npx expo-updates fingerprint:generate` gives the sources for a diff.
   - Refuse to publish to a runtime no build has. Today that's checked with `eas build:list --json`; later, the release step writes a `builds/<runtime>` marker.
5. **Public config.** Run `npx expo config --type public --json` and put the result in `extra.expoClient`.
6. **Manifests.** For each platform:
   - hash every file (SHA-256, then base64url);
   - build the manifest: a new UUID, `createdAt` set to now, `runtimeVersion`, `launchAsset` (`application/javascript`), `assets` with their content types and `fileExtension`, and `metadata: {}`;
   - serialize it once and sign it with `node:crypto` (RSA-SHA256);
   - check the signature against the certificate locally.
7. **Upload.** Upload the missing assets (HEAD, then PUT), then the update record, then the pointer, last.
   - Use a bucket-scoped R2 S3 token, or `wrangler r2 object put --jurisdiction eu` as the repo already does for illustrations.
8. **Smoke test.** Request the manifest the way a phone does, parse the multipart, verify the signature, and verify every asset's hash. Stop loudly on any mismatch.
9. **Optional:** ask the API to tell open apps to check now (§2).

**The other commands:**
- `rollback`: republish the previous update with a new id, a new `createdAt` and a new signature;
- `rollback-to-embedded`: a signed directive with `commitTime`;
- `rollout <percent>`;
- `list`.

**Tests:** vitest in the Workers pool for the Worker and the multipart and signature conformance. Then one end-to-end pass on a release build, in the iOS Simulator and an Android emulator, covering:
- download and apply;
- `noUpdateAvailable`;
- error recovery;
- `rollBackToEmbedded`.

### 4.4 Gotchas specific to comandes

- **The channel header.** EAS Build stops injecting `expo-channel-name` for a non-EAS URL (§3). Set `updates.requestHeaders: { 'expo-channel-name': channel }` in `app.config.ts`, with the channel taken from `APP_VARIANT`.
  - That header is part of the hashed config, so preview and production fingerprints will then differ. The publish script must set `APP_VARIANT` exactly as `eas.json` does.
  - The alternative is to put the channel in the URL path and add the `ExpoConfigEASProject` skip, which drops `updates.url`, `owner` and `extra.eas` from the hash.
- **`updates.url` is in the fingerprint today** (`fingerprint.config.cjs` doesn't skip `ExpoConfigEASProject`). So the switch build gets a new runtime version: EAS keeps serving old builds and our server serves new ones, and they never cross.
- **EAS environments.** `eas update --environment` pulls the EAS environment variables for us today. Without it, the script needs the same values:
  - either `eas env:pull` (still Expo);
  - or move the non-secret build switches (`TAP_TO_PAY_*`, `EXPO_PUBLIC_API_ORIGIN`) into the repo.
- **Push tokens.** `src/platform/push.ts` needs `extra.eas.projectId` for Expo Push, so keep it in the config. EAS Build, EAS Submit and Expo Push are separate Expo-cloud dependencies, outside this question.

---

## 5. Options compared (question 2)

Stars, open issues and releases are from the GitHub API on 5 Dec 2026. GitHub's open-issue counts include pull requests.

| Option | Client in the app | Hosting | Maturity / maintenance | Licence | Publishing | Rollouts / rollbacks | Code signing | Change in our app | Fit |
|---|---|---|---|---|---|---|---|---|---|
| **EAS Update (stay)** | stock `expo-updates` | Expo's cloud | First-party. Some incidents in 2026 per third-party trackers: 7 h of reduced availability on 22 May, 11 min on 13 Aug, a rollout cache issue on 23 Sep | Proprietary service | `eas update` (the laptop works without CI minutes) | `--rollout-percentage`, `update:rollback`, `republish`, `roll-back-to-embedded`, channel rollouts | **Production or Enterprise plan only** ($199/month and up) | None | **Best until 27 Dec** |
| **Our own Worker** (§4.2) | stock `expo-updates` | Workers + R2 (ours) | Ours to maintain. The protocol has been v1 since 2023; newer client features (bsdiff) are opt-in | Ours | Script around `expo export` | We build them (republish, roll back to embedded, % by `EAS-Client-ID`) | Free, signed at publish | New builds: `url`, certificate, channel header | **Best long-term**, if leaving |
| Expo's `custom-expo-updates-server` | stock | Next.js, filesystem | 540★, last push 5 Nov 2025, no releases, 5 open. README: "not guaranteed to be complete, stable, or performant"; feature PRs "will likely be closed" | MIT | `expo export` + copy | A `rollback` marker file; `noUpdateAvailable` | Example with RSA-SHA256 | New builds | Reference code only |
| **xprem** (formerly expo-open-ota) | stock | Go binary, Docker or Helm + bucket (R2 supported). **Postgres** for multi-app, diffs and rollouts; the stateless mode needs `EXPO_APP_ID` + `EXPO_ACCESS_TOKEN` (`config/apps.go`) | 746★, v3.2.8 on 23 Nov 2026, monthly releases, 12 open. Claims production since early 2025, over 1 M MAU | MIT core + commercial `ee/` (automatic rollbacks, Expo Observe support and per-channel API keys are commercial) | `eoas publish` | Progressive rollouts, rollback, A/B | Yes; the **server holds the key** | New builds | Mature, but adds a server and a database outside Workers |
| **Tide** | stock | Workers or a container + one bucket | 2 weeks old, 1★ | MIT | `tide export` / `tide publish` | Staged rollouts, rollback, roll back to embedded | Signed at publish (file or KMS) | New builds | Reference; re-check in January |
| Xavia OTA | stock | Next.js + Postgres + blob storage | 462★, 2.0.4 on 27 Sep 2025, last push Dec 2025 | MIT | Script | Rollbacks | Yes | New builds | Stale; server + database |
| self-hosted-expo-updates-server (umbertoghio) | stock | Bun + Feathers + **MongoDB** | 323★, push Oct 2026, no releases | MIT | Script | Rollback, release gating, bsdiff | Self-signed certificate helper | New builds | Server + Mongo: no |
| **Hot Updater** (gronxb) | **its own** (`@hot-updater/react-native` + Expo config plugin). **The CLI refuses to run while `expo-updates` is installed** (`conflictDetection.ts`) | Plugins for **Cloudflare (Worker + D1 + R2)**, Supabase, AWS, Firebase and others | 1,865★, v1.1.25 on 2 Dec 2026, about 7 open issues, very active | MIT (LICENSE file) | `hot-updater deploy` | Rollout cohorts, **automatic crash rollback** | RSA-SHA256, local PEM or KMS | Remove `expo-updates`, rewrite `updates.ts`, use **its own fingerprint** (not `@expo/fingerprint`), new builds. Its migration guide (PR #1751): "an EAS Update certificate can't be imported" | The best non-Expo client on Cloudflare, but a client swap that closes the easy way back to EAS |
| Revopush | own CodePush-compatible SDK + `@revopush/expo-code-push-plugin` (SDK 52+) | Their cloud | SDK repo: 52★, 1.5.0 on 2 Nov 2025 | — | `revopush` CLI | Yes | — | Client swap | Another cloud: no |
| Bitrise CodePush | `react-native-code-push` SDK | Their cloud. GA March 2026 | — | — | CLI | % rollouts, one-click rollback | Included | Client swap | Another cloud: no |
| Stallion | own SDK + Expo plugin | Their cloud; on-premise at custom prices. Free tier 10k MAU, "updates pause" at the limit | SDK: 239★, v2.5.0 on 3 Dec 2026 | MIT SDK | CLI | Phased rollouts, crash rollback | Claimed | Client swap | Another cloud: no |
| Codemagic Patch | own SDK + Expo plugin | Self-hosted Fastify + Docker + S3 + CDN, or their cloud | Created June 2026, 154★ | **Codemagic-FSL-1.1-Apache-2.0** (source-available; free up to 1 M MAU) | `cmpatch` | Yes | — | Client swap | Server outside Workers: no |
| Microsoft CodePush server / App Center | `react-native-code-push` | — | App Center retired 31 Mar 2025. `microsoft/code-push-server` and the RN SDK **archived** (May 2025). The CodePushNext fork is at v10.4.4 | MIT | — | — | — | Client swap | No |
| react-native-ota-hot-update | own client | DIY: a zip and JSON on any server, or a git repo | 694★, 2.4.7 on 28 Aug 2026, 21 open | MIT | DIY | Basic rollback | None documented | Client swap | No |
| Pushy (react-native-update) | own SDK | Their cloud (China) | 1,984★, v10.63.0 on 4 Nov 2026 | Custom | CLI | Yes | — | Client swap | No |
| Capgo | — | — | Capacitor, Cordova and Electron only. Its own site: Capgo "does not update Expo apps" | — | — | — | — | — | No |

---

## 6. Migrating installed apps (question 4)

**A build can't safely carry both servers.**
- `Updates.setUpdateURLAndRequestHeadersOverride()` (SDK 52+) exists in 58.0.23, but:
  - it needs `updates.disableAntiBrickingMeasures: true`, a native setting, so it needs a build anyway;
  - Expo's docs say "Do not enable this in your production builds";
  - the URL override takes effect only after a full restart;
  - **while an override is set, `hasEmbeddedUpdate` is forced to false** on both platforms (`UpdatesConfig.swift` `getHasEmbeddedUpdate`; `UpdatesConfiguration.kt`). There is then no embedded fallback, and a bad update can brick the app until it's reinstalled.
- `setUpdateRequestHeadersOverride()` (SDK 54+) changes only headers that the build declared, which is fine for switching channels. It can't change the server.
- There is no runtime override for the signing certificate.
- **So: switching servers means new builds**, on TestFlight and Play.

**Also considered:**
- **"Own the URL now, proxy to EAS":** new builds point at our domain, and the Worker forwards to `u.expo.dev`, adding `expo-channel-name`. A later backend switch then needs no builds.
  - It's unverified; EAS may not support being proxied.
  - It still needs new builds today.
  - It rules out code signing while EAS is the backend, because EAS's free plan can't sign.
  - Not worth doing before the event.

**The safest order (after 27 Dec):**
1. Build and test `apps/updates`, with a development or preview release build on the Simulator and an emulator.
2. **Shadow-publish:** every JavaScript change goes to EAS (for the installed builds) **and** to our server. The runtime versions differ (the URL is in the fingerprint), so nothing crosses.
3. Prova first: new preview builds with the new URL, certificate and channel header. Testers install them and get a few updates.
4. Production: piggyback on the next native release. Members install it from TestFlight or Play.
5. Keep publishing to EAS until our server's logs (`EAS-Client-ID`, `Expo-Runtime-Version`) show every member on the new build, then stop.
6. At least a week before any event, every phone runs the new build, and a drill passes.

**If our server fails during an event:**
- With `checkAutomatically: 'ON_LOAD'` and `fallbackToCacheTimeout: 0` (keep both), **a server outage never blocks a launch**:
  - the app starts on what it has;
  - the background check fails quietly (`updates.ts` catches it).
- Server-side recovery takes seconds: `wrangler rollback` on the updates Worker, or rewriting the pointer.
- **A bad update.** `expo-updates`' error recovery marks an update failed if it crashes before the first render (or within 10 s of it) on its first launch. It then rolls back to the last update that launched successfully (https://docs.expo.dev/eas-update/error-recovery/). Beyond that:
  - republish the previous update, or send `rollBackToEmbedded`;
  - every build keeps its embedded bundle as the last resort, as long as no URL override is in use.
- **Last resort:** the member web build.

**Timing against 22 and 27 Dec:**

| When | What |
|---|---|
| Now to about 19 Dec | **No server switch.** The JavaScript-only reach fixes in §2 go out through EAS Update to prova, then production (before any event opens) |
| 22 Dec | Rehearsal: drill an emergency update and time its reach |
| 27 Dec | EAS Update. The emergency path is as in deploy.md. With fix 1 from §2 shipped, one restart applies the update; without it, members must restart twice, and deploy.md should say so |
| From 1 Jan | CI minutes reset. Build `apps/updates` (about 2–4 days of work), test on prova builds |
| Next native release | Production switch with code signing, published to both servers until every phone has moved |

---

## 7. Security (question 5)

- **Signing keys.**
  - Generate with `npx expo-updates codesigning:generate --certificate-validity-duration-years 10 …`.
  - The private key lives only on the publishing laptop: gitignored under `.secrets/`, or in the Keychain or a password manager, like the repo's other local secrets. Never in R2 or the Worker.
  - Back it up. **If it's lost, no update reaches existing builds** until a new native release.
  - Rotate by changing `keyid` (which changes the fingerprint) in a native release.
  - Expired certificates are refused, so pick a long validity.
- **The publish path.**
  - Best: **no publish endpoint at all.** The laptop uploads straight to R2 with a bucket-scoped token, or with `wrangler` under the user's sign-in. The Worker only reads.
  - If CI ever needs to publish: put an endpoint behind a Cloudflare Access service token (the repo already uses Access, ADR 0005), and have it **verify the signature against the certificate before accepting**.
- **Integrity.**
  - HTTPS.
  - The signed manifest carries the SHA-256 of every asset, and the client verifies each one.
  - Content-addressed, immutable asset keys.
  - Commit-time ordering stops downgrades through replayed manifests.
  - Even a compromised bucket can't push code past the signature.
- **Compared with EAS today.** On the free plan, EAS Update has **no code signing**. Whoever holds the Expo account, or an access token, can ship code to members' phones. Until any switch: 2FA on the Expo account, few people with access, and no long-lived access tokens lying around.

---

## 8. Cost and effort (question 6)

| | EAS Update, free plan | Our own Worker |
|---|---|---|
| Money | €0. 1,000 MAU, 100 GiB and 20 GiB storage included; "Free plan accounts cannot incur overage charges." We have a few dozen members | About €0. A handful of Worker requests a day; a few MB per update in R2 (free tier 10 GB-month); R2 egress is free |
| Code signing | Only from Production, $199/month | Free |
| Build effort | None | About 2–4 days of agent work: the Worker (about 300–400 lines), the publish and rollback script (about 300–400 lines), Workers-pool tests, one device session (an estimate) |
| Calendar cost | None | One native release, with store review and members reinstalling: the real constraint |
| Running effort | Expo maintains it | We follow Expo SDK changes. Protocol v1 has been stable since 2023, and new client features are opt-in |
| Vendors on the hotfix path | Expo **and** Cloudflare (the API) | Cloudflare only, which the API needs anyway |
| Dashboard / insights | Expo's | Logs only, unless we build more |

**Verdict.**
- For December: EAS Update is clearly better. No work, no builds, no new risk.
- After the event: self-hosting is cheap to build and nearly free to run. It also gives free code signing and one vendor fewer on the hotfix path.
- Leaving is worth doing at the next native release if the user wants out of Expo's cloud. Nothing traps us meanwhile.

---

## 9. Sources

**Expo (primary)**
- Protocol spec: https://docs.expo.dev/technical-specs/expo-updates-1/
- Custom updates server: https://docs.expo.dev/distribution/custom-updates-server/
- Runtime overrides: https://docs.expo.dev/eas-update/override/
- Code signing (the plan requirement): https://docs.expo.dev/eas-update/code-signing/
- Error recovery: https://docs.expo.dev/eas-update/error-recovery/
- Rollouts: https://docs.expo.dev/eas-update/rollouts/
- Webhooks (BUILD and SUBMIT only): https://docs.expo.dev/eas/webhooks/
- Pricing: https://expo.dev/pricing · plans: https://docs.expo.dev/billing/plans/
- Example server: https://github.com/expo/custom-expo-updates-server · certificate tools: https://github.com/expo/code-signing-certificates
- EAS Build's channel injection: https://github.com/expo/eas-cli/blob/main/packages/build-tools/src/utils/expoUpdates.ts
- The installed client, read locally:
  - `node_modules/expo-updates/ios/EXUpdates/AppLoader/FileDownloader.swift`
  - `…/UpdatesConfig.swift`, `…/EnabledAppController.swift`
  - `…/SelectionPolicy/LoaderSelectionPolicyFilterAware.swift`
  - `…/CodeSigning/CertificateChain.swift`
  - `node_modules/expo-updates/android/src/main/java/expo/modules/updates/UpdatesConfiguration.kt`
  - `node_modules/expo-updates/src/Updates.ts`, `CHANGELOG.md`
  - `node_modules/@expo/fingerprint/build/sourcer/Expo.js`
  - `node_modules/@expo/cli/build/src/export/createMetadataJson.js`

**Self-hosted servers**
- xprem: https://github.com/mercuretechnologies/xprem
  - CONTRIBUTING.md (the open-core list)
  - `config/apps.go` (the stateless mode's Expo token)
  - docs: https://mercure-technologies.gitbook.io/xprem
- Tide: https://github.com/HashimTheArab/tide
- cloudflare-expo-updates-server: https://github.com/isaiahbjork/cloudflare-expo-updates-server
- expo-updates-cloudflare-workers: https://github.com/khalisafkari/expo-updates-cloudflare-workers
- Xavia OTA: https://github.com/xavia-io/xavia-ota
- self-hosted-expo-updates-server: https://github.com/umbertoghio/self-hosted-expo-updates-server
- Levels.fyi's write-up: https://www.levels.fyi/blog/over-the-air-updates.html

**Other clients and services**
- Hot Updater: https://github.com/gronxb/hot-updater
  - Cloudflare guide: https://hot-updater.dev/docs/managed/cloudflare
  - the `expo-updates` conflict check: https://github.com/gronxb/hot-updater/blob/main/packages/hot-updater/src/utils/conflictDetection.ts
  - the migration guide PR: https://github.com/gronxb/hot-updater/pull/1751
- Revopush: https://revopush.org/revopush-vs-expo-updates · https://github.com/revopush/react-native-code-push
- Bitrise CodePush: https://bitrise.io/platform/codepush
- Stallion: https://stalliontech.io/pricing · https://github.com/stallion-tech/react-native-stallion
- Codemagic Patch: https://github.com/codemagic-ci-cd/codemagic-patch · https://blog.codemagic.io/announcing-codemagic-patch/
- Codemagic's survey (19 Aug 2026): https://blog.codemagic.io/react-native-ota-tools-in-2026/
- Microsoft: https://github.com/microsoft/code-push-server · https://github.com/microsoft/react-native-code-push · fork: https://github.com/CodePushNext/react-native-code-push
- react-native-ota-hot-update: https://github.com/vantuan88291/react-native-ota-hot-update
- Pushy: https://github.com/reactnativecn/react-native-update
- Capgo on Expo: https://capgo.app/blog/alternative-to-expo/

**Cloudflare**
- WebCrypto: https://developers.cloudflare.com/workers/runtime-apis/web-crypto/
- R2 consistency: https://developers.cloudflare.com/r2/reference/consistency/

**EAS incidents (third-party trackers of status.expo.dev)**
- https://isdown.app/status/expo/incidents/593692-eas-update-reduced-availability
- https://isdown.app/status/expo/incidents/637717-eas-update-degraded-availability
- https://isdown.app/status/expo/incidents/603431-eas-outage
