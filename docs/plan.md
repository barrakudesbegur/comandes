# comandes: the implementation plan

How the spec (`docs/spec/`) gets built for the Quina Musical on 27 Dec 2026. Work runs in parallel workstreams, each owned by one agent with its own paths, in waves ordered by what they depend on.

## Workstreams

| # | Workstream | Owns | Depends on | Effort |
|---|---|---|---|---|
| W0a | **Scaffold:** workspaces, strict TS, lint, tests, CI, shared theme tokens, `scripts/dep.sh` | root, configs, app skeletons | – | foundational |
| W0b | **Core model:** `packages/domain` (rules) + `packages/contract` (Zod 4 + oRPC, `openapi.json`) | `packages/domain`, `packages/contract` | – | foundational |
| W0c | **Infra:** D1, R2, Access app, Zero Trust list, Stripe checks, Google service account, `docs/ops/` | `docs/ops/` | – | |
| W1 | **API platform:** Worker routing, auth (Access login → sessions; `cpk_`/`csk_`/`ct_`; stream tickets), D1 schema and migrations, `EventRoom` (SQLite schema, `seq` log, hibernated WebSockets, SSE, alarms, idempotency, rate limits), problem+json, CORS, contract wiring | `apps/api` (core) | W0a, W0b | foundational |
| W2 | **API features:** menu and stock, orders and tickets, order numbers, handover, payments (cash, give-away, custom amount, split, refunds), cash boxes, venue map and assignments, metrics, closing the event | `apps/api/src/features` | W1 | |
| W3 | **Integrations:** Stripe (Terminal locations per event, connection tokens, `card_present` and online PaymentIntents, webhooks, matching Stripe's own app by note), webhook outbox (Standard Webhooks), Expo Push, Web Push, Google Sheets + CSV + R2 archive, Zero Trust invites | `apps/api/src/integrations` | W1 | |
| W4 | **Client:** typed fetch client, SSE with reconnect and catch-up by `seq`, member WebSocket client, npm package setup | `packages/client` | W0b | |
| W5 | **Member app shell:** architecture, theme and fonts, components (Sticker, Card, Button, Sheet, Keypad, Toast, Banner, tab bar B), motion and haptics primitives, data layer (TanStack Query, persisted optimistic mutations, WebSocket → cache), sign-in (Access PKCE), event picker, PIN, offline banner, Catalan strings, phone/tablet layouts | `apps/member` (core) | W0a, W0b | foundational |
| W6 | **Member: selling.** Nova (menu grid, search, product sheet, custom amount, cart, checkout, table picker); charge sheet (Tap to Pay behind a runtime switch, cash with change, Datàfon, pay QR, give-away, split payments) | `apps/member/src/features/selling` | W5, W4 | |
| W7 | **Member: orders and delivery.** Comandes (list, filters, detail, actions), Per portar (grouping, "M'ho emporto", map highlight), handover with "Demana el DNI", Jo (cash box, "Fet al teu nom", PIN, theme override, notifications), push registration | `apps/member/src/features/orders` | W5, W4 | |
| W8 | **Bar view:** tablet layout, masonry queue, line strike, "Llest" + "Desfer", sounds, all-day counts, ready shelf, Venda, acting member, shared-device enrolment, PIN-pad approvals, the "Comandes de clients" switch | `apps/member/src/features/bar` | W5, W4 | |
| W9 | **Manager and admin:** menu management, stations, venue map builder, assigned tables, people and invites, cash boxes, unmatched card payments, blocking customers, "Tancar l'esdeveniment", admin (members, catalog, illustrations, events, API clients, audit log), metrics | `apps/member/src/features/manage` | W5, W4 | |
| W10 | **Customer app and ready board:** table QR, home, menu, product sheet, cart, checkout (Express Checkout + Payment Element, deferred intent), my order live, sound + wake lock, Web Push, pay page, legal pages, ready board | `apps/customer` | W0a, W4 | |
| W11 | **Ops:** deploys (API + customer, member web, EAS profiles, TestFlight, Play internal, OTA updates), seed of the Quina menu and venue, the Sheets template, the night's runbook and plan B | `docs/ops`, deploy config | W1–W10 | |
| W12 | **QA:** Playwright end-to-end (customer and member web), a load test (300 customers, 20 members), security review, accessibility audit | `e2e/`, `load/` | W2–W10 | |

The quina side (the player's ordering screens, table links, quina cloud's webhooks and Web Push, card-entry pricing) is built by the quina-musical session, against `packages/contract`.

## Waves

1. **Now:** W0a, W0b, W0c.
2. **After the scaffold:** W1, W5, W10 (shell and static parts). W4 starts once the contract's quina subset is ready, and the contract draft goes to quina at the same moment.
3. **After the full contract and W1's skeleton:** W2, W3, W6, W7, W8, W9.
4. **After that:** W11, W12, and end-to-end tests with quina on staging.

## Milestones (a proposal)

| When | Done when |
|---|---|
| Tue 1 Dec | Foundation green, and the contract draft sent to quina |
| Fri 4 Dec | Staging (`comandes-staging.barrakudesbegur.org`, Stripe test mode) runs end to end: a customer order, payment by card, the bar view, ready, handover |
| Tue 8 Dec | Every member feature on staging. TestFlight and Play internal builds installed |
| Mon 14 Dec | API frozen; oasdiff blocks breaking changes from then on |
| Thu 17 Dec | quina's end-to-end tests on staging. Apple Pay and Google Pay tested on real phones |
| Sun 20 Dec | Production deployed. Menu, venue map, members and stations loaded |
| Tue 22 Dec | Rehearsal ("Assaig" event, live mode, small refunded payments) |
| Sun 27 Dec | The Quina Musical. No deploys while the event is open |

## Definition of done (every workstream)

- `npm run check` is green: typecheck, lint with zero warnings, and tests.
- The UI follows the mockups, with light and dark, optimistic updates, animations, haptics and short Catalan texts (CLAUDE.md › Standards).
- Its decisions are logged below.

## Decisions log

Agents add one line per decision the spec didn't settle: the date, the workstream, the decision and why.

- 2026-11-30 · lead · The member app's web build lives at `equip-comandes.barrakudesbegur.org` and staging at `equip-comandes-staging.barrakudesbegur.org`. A single-level subdomain keeps Cloudflare's Universal SSL.
- 2026-11-30 · lead · The customer app is served as static assets by the API Worker on `comandes.barrakudesbegur.org` (and `comandes-staging.…`), with `/v1/*` running the Worker.
- 2026-11-30 · lead · The quina player uses quina's own design system, with comandes' sticker illustrations and token icons.
- 2026-11-30 · lead · quina vendors `packages/client` with a sync script pinned to a commit until it's published on npm.
- 2026-11-30 · lead · **Update:** staging was deployed on 30 Nov. By 06:50 UTC, quina's development had already used up the day's Durable Object quota, so every write to an event room on staging fails until 00:00 UTC. Workers Paid is needed now, not just for the rehearsal. It's the user's billing decision. Until then, development uses local `wrangler dev`.
- 2026-11-30 · lead · Build on Workers Free and switch to Workers Paid before the 22 Dec rehearsal. Workers Free's Durable Object quota (100k SQLite rows written a day) is shared by the whole account, and quina's GameRoom alone used it up on 30 Nov. So `EventRoom` keeps its writes small: no presence rows, batched log and outbox rows, idempotency rows that expire. W12's load test measures how many rows a 400-order night writes.
- 2026-11-30 · lead · The Access token endpoint has no CORS, so every platform sends `{ code, codeVerifier, redirectUri }` to `POST /v1/auth/session`. The Worker does the exchange: it doesn't follow redirects, and treats a 302 as failure.
- 2026-11-30 · lead · A Cloudflare token can't be limited to one Zero Trust list, because editing a list needs "Zero Trust Edit", which also edits every Access app. So the main Worker never holds that token. A tiny separate Worker, `comandes-access-sync`, holds it, is reachable only through a service binding, and offers only "add or remove this email in `comandes-external`".
- 2026-11-30 · lead · Member sessions:
  - opaque tokens (`mat_` access, `rtk_` refresh), looked up by hash so they can be revoked instantly;
  - the web build uses an httpOnly `__Secure-comandes-session` cookie on the API host, plus a `Comandes-CSRF: 1` header;
  - shared devices use the same sessions.
- 2026-11-30 · lead · Stream tickets last 60 s and can be reused until then, so EventSource can reconnect on its own. They're bound to the subject, the event and the stream (`event` | `customerOrders` | `live`).
- 2026-11-30 · lead · The member WebSocket is `/v1/events/{id}/live?ticket=…&lastEventId=…`.
  - It opens with `snapshot` or `resumed`.
  - Each delta carries `seq` and `prevSeq`.
  - A text ping/pong is answered by auto-response, without waking the Durable Object.
- 2026-11-30 · lead · `Idempotency-Key` is honoured on every unsafe method, and the stored response is replayed. `Retry-After` is sent on 429, on 503, and on 409 `idempotencyKeyInUse`.
- 2026-11-30 · lead · A customer can cancel their own order while it's awaitingPayment or placed. Their phone payments are refunded automatically. If the order also has a payment taken at the bar, the cancel is refused with 409 `cancel-needs-bar`.
- 2026-11-30 · W0b · The domain defines every enum, pattern and type guard, and the contract builds Zod from them, so parsed values carry the domain's branded types.
- 2026-11-30 · W0b · Responses never contain `null`. Only PATCH bodies use `null`, to clear a field.
- 2026-11-30 · W0b · Delivery is `{kind:'delivery', destination:{kind:'table'|'place'}}`.
- 2026-11-30 · W0b · "Sold out" carries a `cause` (`stock` or `manual`). A cancelled order restores only stock that was counted.
- 2026-11-30 · W0b · Refunds are by line or by amount, newest payment first. When two payments race past what's due, the excess is refunded automatically.
- 2026-11-30 · W0b · `csk_` scopes name catalog products, not menu entries, so a key keeps working at the next event.
- 2026-11-30 · W0b · `If-Match` is required on cancel, reject, removing or giving away a line, refunds, and the venue map.
- 2026-11-30 · lead · Same-origin requests from our customer app need no `Comandes-Client`; they map to a built-in "customer-web" client.
- 2026-11-30 · lead · quina's cloud subscribes to these webhooks: `order.placed`, `order.ready`, `order.taken`, `order.handed_over`, `order.cancelled`, `order.payment_updated`, `menu.entry_updated`, at `https://quina.barrakudesbegur.org/hooks/comandes`.
- 2026-11-30 · W0a · TypeScript 6.0.3, not 7: typescript-eslint 8.74 accepts `<6.1` and svelte-check 4.7 `^5 || ^6`, and TS 7.1 (the one with an API) isn't stable. Move to 7.1 when typescript-eslint supports it (its tsgo backend, issue #10940).
- 2026-11-30 · W0a · ESLint 10 with typescript-eslint `strictTypeChecked` + `stylisticTypeChecked`, not oxlint: oxlint's type-aware mode needs TS 7, and the React Compiler, Svelte and TanStack Query rules are ESLint plugins. `@eslint-react` replaces `eslint-plugin-react` (no ESLint 10); `eslint-plugin-react-hooks` 7 carries the React Compiler rules; `eslint-plugin-expo`'s env and box-shadow checks are `no-restricted-syntax` selectors (the plugin is typed for ESLint 9). Prettier formats (Biome's Svelte support is partial).
- 2026-11-30 · W0a · oRPC 1.17 (the stable line; v2 is beta.53). `@cloudflare/vitest-plugin` (the renamed vitest-pool-workers) runs the API tests in workerd with vitest 5.
- 2026-11-30 · W0a · The theme tokens' single source is `packages/theme` (TypeScript). The customer app gets them as CSS variables through `virtual:comandes-theme.css`; `design/theme/tokens.css` stays the designer's copy, and a parity test fails if the two drift.
- 2026-11-30 · W0a · The member app styles with plain `StyleSheet` plus a theme context (`makeStyles`, `useTheme` in `apps/member/src/theme`), not Unistyles 3: no native module or Babel plugin, the same on web, and the React Compiler memoizes it. Fonts are `@expo-google-fonts` faces, one family per weight (`fontFamily('display', 800)`).
- 2026-11-30 · W0a · The member app's web build is a single-page app (`web.output: "single"`). Bundle id and package: `org.barrakudesbegur.comandes`.
- 2026-11-30 · W0a · `skipLibCheck` is on: workerd's runtime types, @types/node and React Native's types conflict inside their own `.d.ts` files. Our code is still checked in full.
- 2026-11-30 · W0a · `secrets.required` is only at the top level of `apps/api/wrangler.jsonc`, so `wrangler types` is deterministic and deploys don't check secrets yet. Secrets are therefore optional in `Env`: the API parses its env with Zod.
- 2026-11-30 · W0a · npm 12 blocks install scripts unless `allowScripts` (root package.json) approves them: esbuild, workerd and fsevents are approved, Stripe Terminal's cleanup script is denied. A new dependency whose script is needed must be approved there.
- 2026-11-30 · W4 · `@comandes/client` encodes requests with oRPC's `OpenAPILink` but owns the rest. It sets the headers, runs the retries, refreshes sessions and checks every response against the contract. Error responses are read in its fetch, before oRPC sees them: oRPC 1.17 reads `application/problem+json` as a Blob.
- 2026-11-30 · W4 · Retries: 3, with backoff from 400 ms to 8 s and equal jitter. They cover network errors, timeouts (20 s per attempt), 429, 502, 503, 504 and `idempotencyKeyInUse`. `Retry-After` is honoured up to 30 s; a longer one fails the call at once. Every POST, PUT, PATCH and DELETE gets an `Idempotency-Key`, and each retry sends the same one. A member's 401 refreshes the session once, for every request waiting on it, and retries.
- 2026-11-30 · W4 · SSE streams use fetch streaming everywhere, so the auth headers go with the request and the client sees the pings. A connection with no bytes for 45 s counts as dead. React Native needs `expo/fetch`, which is the global fetch from Expo SDK 56. `transport: 'eventSource'`, with a stream ticket, is the fallback for platforms where only EventSource streams.
- 2026-11-30 · W4 · Publishing: `npm run build -w @comandes/client` (tsdown) writes `packages/client/dist` as a package of its own. It's ESM plus `.d.ts`, with the contract and the domain inlined and zod and oRPC as its dependencies. Publish with `npm publish packages/client/dist`, since npm ignores `publishConfig.exports`. `scripts/vendor-client.sh` copies `dist/` into quina-musical, with the commit in the header. In the repo, the workspaces keep importing `src/`.
- 2026-11-30 · W10 · The customer app is a hand-rolled Svelte 5 SPA (no SvelteKit): a small history router with View Transitions (`data-nav` gives the direction), runes stores per concern (event, customer, cart), and `src/lib/api/` as its only door to the API. It calls `fetch` checked against @comandes/contract's Zod schemas rather than oRPC's link, to stay inside the 120 KB first-load budget (92.7 KB gzipped today); `@comandes/client` replaces the insides later.
- 2026-11-30 · W10 · Streams use fetch-based SSE (headers, `Last-Event-ID`, 1→30 s jittered backoff, a 45 s watchdog, an instant retry on `online` and on becoming visible), the same as W4's client, so the customer token goes in `Authorization` and no stream ticket is needed.
- 2026-11-30 · W10 · Paying now uses two Stripe Elements groups in the deferred-intent flow: one for the Express Checkout Element and one for the Payment Element, so a wallet payment never waits on an empty card form's `elements.submit()`. The order is placed inside the confirm handler, with one `Idempotency-Key` per version of the order; a declined card retries on the same order and PaymentIntent, and a changed cart cancels the old awaitingPayment order first. Stripe.js loads only on checkout, from `@stripe/stripe-js/pure`.
- 2026-11-30 · W10 · The service worker is hand-written (`apps/customer/sw/sw.ts`, about 3 KB), not vite-plugin-pwa: it only shows Web Push, opens the order on tap, and keeps the app shell (network-first pages, cache-first hashed assets, never `/v1`). Workbox would weigh more than the app. Web Push payload, for W3: `{ title, body, url, tag? }`, with `url` a path of this origin (the order page) and `tag` the order id.
- 2026-11-30 · W10 · iPhone Home Screen apps have their own storage, apart from Safari's, so "Avisa'm" on iOS first shows how to add the app, and puts the customer token in the URL fragment (`#ct=…`, never sent to a server) only after that tap. The Home Screen app adopts it on its first open and clears it from the address. The manifest has no `start_url`, so the app opens the page it was added from. To test on a real iPhone before 17 Dec.
- 2026-11-30 · W10 · Orders paid at handover that can't be sent wait in a persisted outbox with their idempotency key and go out when the connection returns, even after a reload (ADR 0007). Orders paid now can't wait, because paying needs the network anyway.
- 2026-11-30 · W10 · The customer token lives in localStorage plus a cookie copy whose path is the event's (`/quina-2026`), so the cookie never reaches `/v1`.
- 2026-11-30 · W10 · Fonts are the Latin and Latin Extended subsets of @fontsource-variable, declared by the app (Fontsource's CSS also lists Cyrillic and Vietnamese), with the two Latin files preloaded.
- 2026-11-30 · W10 · `vite --mode mock` runs the app on an msw mock of the contract with the Quina menu from the mockups: the same domain rules price orders, timers play the bar, and a crowd keeps the ready board moving. `window.__mock` drives it by hand. Stripe is replaced there by a pretend payer (`pk_test_mock`), which never ships in a real build. Playwright e2e (apps/customer/e2e) runs against it on Chrome.
- 2026-11-30 · W10 · Card tones: `Category.tone`, and an entry with alcohol in a `drink` category takes `beer` (butter), as in the mockups. Without a tone, the app guesses from the category's name.
- 2026-11-30 · W5 · Member app storage is react-native-mmkv 4 (Nitro): synchronous, so the theme override and the persisted query cache are there on the first frame, and localStorage on the web. expo-sqlite's kv-store was the alternative, but its web build needs COOP/COEP headers. Session tokens stay in expo-secure-store; the web build keeps none (httpOnly cookie).
- 2026-11-30 · W5 · Member data layer: `@comandes/client` behind `apps/member/src/api/client.ts` (the client's own retries off; TanStack Query retries and pauses offline). Every change is a `defineMutation` registered as mutation defaults at startup (`src/features/mutations.ts`), with its Idempotency-Key in the persisted variables, so a paused mutation resumes after a restart with the same key. Mutations run in one scope (`comandes`) so a queued order and its payment replay in order.
- 2026-11-30 · W5 · The member socket's resume cursor is a query in the persisted cache, not a separate key, so after a restart it always matches the data it describes.
- 2026-11-30 · W5 · Illustrations and token icons render with expo-image (one cached bitmap view each; react-native-svg components would be a view per path, too heavy for the bar view). `scripts/sync-assets.ts` copies them from design/ and generates `src/art/*.ts`; a catalog URL naming a starter file uses the bundled copy. The sticker shadow is a CSS `drop-shadow` on the web and a tinted, blurred copy of the drawing on native.
- 2026-11-30 · W5 · The member app's sheets are drawn by the app (Modal + Reanimated + Gesture Handler, snap points, drag to close), the same on every platform; routes that want the native sheet can use Expo Router's `formSheet`.
- 2026-11-30 · W5 · Tab bar order follows the mockups: Comandes, Per portar, the raised «+» (Nova, where an event opens), Jo, Més. The phone layout stays 560 px wide, centred, on tablets and laptops; the tablet layout (bar view) needs a window 900 px wide with a 600 px short side.
- 2026-11-30 · W5 · `app.config.ts` replaces app.json. `TAP_TO_PAY=1` adds Stripe Terminal's plugin, the proximity-reader entitlement and the NFC text; the location and Bluetooth texts are always set, because the SDK is linked into every build. iOS deployment target 16.4 (Tap to Pay PIN), Android minSdk 26 (Stripe Terminal).
- 2026-11-30 · W1 · No ORM for D1 or the EventRoom: plain SQL with a Zod schema for every row read (`apps/api/src/db/sql.ts`, `src/room/sql.ts`). Drizzle and Kysely type queries but don't check storage reads at runtime, which CLAUDE.md asks for, and the room needs exact control of its rows written.
- 2026-11-30 · W1 · Member sessions are opaque tokens (`mat_` access, 1 h; `rtk_` refresh, 30 days, rotated on each use), stored as HMAC-SHA256 with `SESSION_PEPPER` and looked up on every request, so ending one is instant. A refresh token reused within 60 s of its rotation is a retry after a lost response and rotates again; after that it's treated as copied and ends the session. `SESSION_SIGNING_KEY` became `SESSION_PEPPER` (no tokens are signed); it keys every token hash (sessions, devices, csk_, ct_, tickets, approvals), so it must stay stable.
- 2026-11-30 · W1 · The member web build gets `__Secure-comandes-session` (Path=/v1) and `__Secure-comandes-refresh` (Path=/v1/auth), httpOnly, Secure, SameSite=Strict, on the API host. The server picks the cookie transport when the Origin is a member web origin. A cookie counts only with that Origin, and every unsafe cookie request needs `Comandes-CSRF: 1`. The WebSocket upgrade relies on the Origin check (it can't send headers).
- 2026-11-30 · W1 · PINs are HMAC-SHA256(PIN_PEPPER, `pin:memberId:PIN`), not a slow hash: Workers Free gives 10 ms of CPU, and with 10⁴ PINs no hash resists an offline search anyway. The pepper is a Worker secret (a copy of D1 alone can't be searched), and online guessing is throttled: waits of 2, 5 and 15 s after the 2nd, 3rd and 4th wrong PIN, a lock at the 5th until the member signs in on their own phone, and every failure audited.
- 2026-11-30 · W1 · A shared device's session belongs to the device (`sessions.member_id` empty); its account is the manager who enrolled it, and each action names the acting member (`Comandes-Acting-Member`, audited as `selected`). Enrolling ends the manager's own session on that device. Closing the event expires its shared devices and ends invitations for that event alone.
- 2026-11-30 · W1 · Managers of each event live in D1, not in the room, so the Worker authorizes D1 work in one place. The room gets `isManager` with each call and runs the domain's `authorize()` against its own status, which it owns (D1 mirrors it for listing).
- 2026-11-30 · W1 · EventRoom rows written: aggregates are one row with a JSON `doc`; text-keyed tables are WITHOUT ROWID with no secondary indexes (each index costs a row per write); a command writes one log row however many entries it makes (`seq`..`last_seq`); the webhook outbox is the log plus one cursor row per endpoint; alarms keep no rows (due times come from stored state); nothing about connections is stored. Measured: a pause or resume is 2 rows, opening 3, an idempotent replay 0. test/budget.test.ts holds these.
- 2026-11-30 · W1 · Idempotency-Key is honoured on every unsafe request and scoped to the operation and the caller (device, customer token, client key, or the IP when none). Room commands keep their records in the room, in the same transaction as their writes; the Worker's own work keeps them in D1 (`idempotency_keys`). Both last 24 h.
- 2026-11-30 · W1 · SSE streams are held by the room (its streaming response passes through the Worker untouched, at no Worker CPU), not by the Worker over a socket to the room: Workers Free's 10 ms of CPU per request would end a long stream. A room with SSE listeners stays awake, which is fine during an event; member sockets hibernate.
- 2026-11-30 · W1 · Local workerd doesn't implement Durable Object jurisdictions, so `roomFor` uses `jurisdiction('eu')` everywhere except `ENVIRONMENT=local` (dev and tests).
- 2026-11-30 · W1 · Rate limits: per IP 3000/min on every request (a flood ceiling: carrier NAT), 30/min on sign-in and refresh, 120/min per customer token, 600/min per secret key, and bindings for W2's order limits (5/min per customer, 300/min per IP, 120 new customers/min per IP). Namespace ids 70xx local, 71xx staging, 72xx production.
- 2026-11-30 · W1 · The seed (`npm run seed:local` / `seed:staging -w @comandes/api`) runs inside the Worker at `POST /v1/internal/seed`, behind a `SEED_TOKEN` that production never gets, with a fake organization («Barrakudes (prova)», NIF G00000000). It writes quina's ids and keys to `.secrets/quina-<env>.json`.
- 2026-11-30 · W0b · An `overpaid` refund returns the extra money without lowering what the order owes. Other refunds of an amount still lower it.
- 2026-11-30 · W11 · Deploys run `scripts/deploy.ts` through the root `npm run deploy:*`, on a laptop with wrangler's OAuth or from Actions (`deploy.yml`, manual only). The API: guard, customer build, remote D1 migrations, then `wrangler deploy --tag <commit>`. A rollback never undoes a migration, so migrations only add until no live version reads the old shape.
- 2026-11-30 · W11 · The production guard reads the open events from D1 through wrangler (the rows `GET /v1/events?status=open` returns), not the API with an admin token (member tokens last 1 h, so CI has none to keep) nor a public health field (a contract change that tells everyone when an event is open). It fails closed, also guards the member web build (a deploy drops the old route chunks), and `COMANDES_DEPLOY_DURING_EVENT=<slugs>` overrides it in an emergency.
- 2026-11-30 · W11 · The member web build is the assets-only Worker `comandes-equip` (`-staging`), `apps/member-web/wrangler.jsonc`. The deploy script writes its `_headers` per environment: a CSP that allows only that API's origin, HSTS, `frame-ancestors 'none'`, and no COOP, which would break the sign-in popup.
- 2026-11-30 · W11 · oasdiff compares `openapi.json` with the merge base of the pull request and main. It comments until `OASDIFF_ENFORCE_FROM` (14 Dec) in `ci.yml`, then error-level changes fail.
- 2026-11-30 · W11 · EAS profiles: `development`, `preview` (staging; iOS `org.barrakudesbegur.comandes.preview` on the personal account through TestFlight, Android APK), `production` (Play internal testing; iOS on the organization account) and `production-personal` (production's API in the personal account's `.preview` app, for the night if the organization account isn't ready). Runtime version policy `fingerprint`: variables that change the native config live only in the EAS environments, and the fingerprint skips the variant's names and ids (docs/ops/mobile.md lists what `apps/member` still needs).
- 2026-11-30 · W2b · A catalog product is on an event's menu at most once (`conflict` otherwise), so a `csk_` scope's product names one entry. Approval targets: the productId when adding an entry; the entryId, stationId or memberId when changing one; none for the venue map.
- 2026-11-30 · W2b · Venue map: a room without one answers an empty 400 × 250 map at version 1. A table id that's removed is retired and can't come back as another table at that event, so a printed QR never points to the wrong table.
- 2026-11-30 · W2b · Metrics and the report are computed from W2a's in-memory orders, with no counter rows. An order counts as a sale once placed (placed, ready, handed over). Units leave out removed lines and count give-aways apart. Income is succeeded payments minus succeeded refunds, by method. The report is `final` once the event is closed and every box that held cash (float, payments or refunds) is counted.
- 2026-11-30 · W2b · The closing's background task deletes the customers' push subscriptions 24 h after `closedAt`. The rest of the close is synchronous (W2a's leftover orders in `beforeClose`) or in D1 (W1) and W3's sheet/archive alarm.
- 2026-11-30 · W0b · Venue map units are screen-like: y points down, and 1 unit draws as 1 px at zoom 1. Tables are placed by their centre, areas by their top-left corner, and landmarks by their point. `landmarkIcon()` picks a landmark's icon.
- 2026-11-30 · W2a · An order's payments and refunds are embedded in its row (`orders.doc`), so a payment writes one row, not two; the `payments` and `refunds` tables stay empty. The event's orders are kept in memory (`room.memo`) for numbering, the ready board, cash totals and the alarm.
- 2026-11-30 · W2a · Stripe refunds and PaymentIntent cancels go through an outbox (the `payments` alarm slot): the refund is recorded `pending` inside the command's transaction, then sent to Stripe right after the commit with our `ref_` id as the idempotency key, retried with backoff and marked failed after the last try. A rollback never leaves an unrecorded Stripe refund. Intents are created in `prepare`, keyed by the `pay_` id minted there.
- 2026-11-30 · W2a · Decisions (refunds, overpayments, balances) count a pending Stripe refund as already returned, so two refunds in a row never return the same money twice. Views show refunds as they are.
- 2026-11-30 · W2a · Every change to an order, its payments included, bumps its `version` once per command, so a refund's `If-Match` also catches a payment made meanwhile. `order.payment_updated` fires when the payment state, what's paid or `refunded` changes, but not for a cancellation that moved no money.
- 2026-11-30 · W2a · Cash refunds come out of the refunding device's box (the station's on a shared device, the member's own on a personal one); automatic ones out of the box the cash went into. A member's box is written on their first cash.
- 2026-11-30 · W2a · A payment in Stripe's Terminal app matches the open (placed or ready) order whose number is the first whole number in its note, if that order still owes at least the amount; otherwise it waits as unmatched. A refund made in Stripe's dashboard is recorded as an amount off the order, reason `other`.
- 2026-11-30 · W2a · An order paid now whose total is 0 is placed at once; one under Stripe's 0,50 € minimum is refused with `amountTooLow`. A pay QR's link is `/{slug}/pagar/{payToken}` and lasts 15 minutes.
- 2026-11-30 · W8 · The bar view's masonry is drawn by the app (measured cards, absolutely placed, Reanimated layout transitions), not FlashList's masonry. A new ticket goes into the shortest column, and a ticket keeps its column afterwards: when an older one is marked «Llest», the cards under it slide up in their own column instead of the whole queue reshuffling, so the ticket a member is reading never jumps. A «Desfer» puts a ticket back in its old column. A station's queue is tens of tickets, so it isn't virtualized.
- 2026-11-30 · W8 · The bar's ticket changes («Llest», «Desfer», «Recollida») are optimistic through intents rather than cache patches. While a change is pending, paused offline, or restored after a restart, the queue lays it over the open orders. A failure then drops the intent and has no snapshot to restore, so it can never wipe tickets the socket delivered in between.
- 2026-11-30 · W8 · Each change from a shared device keeps its acting member in its persisted input and sends it as `Comandes-Acting-Member`. A «Llest» queued offline by Laia is still Laia's when it's sent, even if Pau picked his name in between.
- 2026-11-30 · W8 · «Recollida» on the shelf is sent 5 s after the tap, so the toast's «Desfer» can still stop it: the API has no undo for a handover. «Llest» is sent at once (the ready board and pushes depend on it), and its «Desfer» is `undoTicketReady`.
- 2026-11-30 · W8 · Struck-through lines are this device's own preparing help. They're kept in its storage per station and forgotten once the ticket leaves the queue; they aren't in the contract.
- 2026-11-30 · W3 · Stripe goes through a small typed fetch client (`integrations/stripe/client.ts`) instead of stripe-node, which would ship its whole SDK in the Worker and doesn't validate responses. The client does form encoding, pins the API version (`2026-11-18.endive`, the installed `stripe` package's), passes the Idempotency-Key through and checks responses with Zod. stripe-node stays in the tests, as the reference for webhook signatures and the version.
- 2026-11-30 · W3 · PaymentIntents:
  - online ones are EUR, with automatic payment methods, `automatic_async` capture and no `setup_future_usage`; Tap to Pay ones are `card_present` with `automatic` capture;
  - every one carries `comandes_event_id`, `comandes_order_id`, `comandes_payment_id` (refunds `comandes_refund_id`). An intent without them, such as quina's on the same account, is never ours.
- 2026-11-30 · W3 · A payment taken in Stripe's Terminal app finds its event by its charge's `card_present.location`, which is the event's Location (D1 `events.stripe_location_id`).
- 2026-11-30 · W3 · The Stripe webhook answers 200 once the room has the event, or the event isn't ours. It answers 500, so Stripe retries for 3 days, when the room or Stripe can't be reached or W2a's command isn't registered.
- 2026-11-30 · W3 · The outbox state is one room meta row: each webhook endpoint's cursor and back-off, plus the push cursor.
  - A run writes it at most once, and only when something went out. A hibernatable room is evicted 10 s after its last request, so cursors kept only in memory would resend often.
  - A run waits 500 ms after a change, so a burst of commands is one run and one row.
- 2026-11-30 · W3 · Webhook failures:
  - an endpoint that's down (network, timeout, 5xx, 408, 425, 429) backs off as a whole, holding its next message, so an outage writes no row per message;
  - a message refused with another 4xx is retried on its own in `webhook_retries`;
  - a message older than 24 h is given up.

  `webhook-id` is made from the event, the `seq` and the endpoint, so it's the same on every attempt. «Send test» isn't retried.
- 2026-11-30 · W3 · The «recent deliveries» log is D1 `webhook_deliveries`: one row per attempt, written in one batch per run, kept 7 days, pruned hourly per endpoint by primary-key range.
- 2026-11-30 · W3 · Web Push is RFC 8291 `aes128gcm` with VAPID (RFC 8292), on WebCrypto and jose, and matches the RFC's example byte for byte. `@pushforge/builder` 2.0.5 encrypts only with the older `aesgcm`, which Apple's push service refuses. The VAPID secrets keep pushforge's formats, so its CLI still makes them.
- 2026-11-30 · W3 · Member pushes:
  - `order.placed` goes to the shared devices of the order's stations, but not to the device that placed it, and not for orders on the spot;
  - `order.ready` for a delivery goes to the members assigned to its table, or else to «the floor»: personal devices used in the last 12 h by members who can work at the event;
  - `order.taken` goes to the same members, minus the taker, as a silent push;
  - stock down to 5 or sold out goes to the event's managers, read from W2a's `stockAudit` on the entry.

  An entry older than 2 minutes pushes nothing.
- 2026-11-30 · W3 · Expo Push works without `EXPO_ACCESS_TOKEN`, which is sent when set (Enhanced Security). Receipts are checked 15 minutes later from memory; a room evicted meanwhile skips that clean-up of dead tokens.
- 2026-11-30 · W3 · Sheets:
  - the template copy, or a blank spreadsheet while there's no template, is made at an open event's first sync;
  - the data tabs are listed in docs/ops/sheets-template.md, written as RAW values: euros as numbers, times as Europe/Madrid text;
  - one sync runs at a time per room.

  At close, the R2 archive (`report.json`, `report.csv`, `log.jsonl`) goes out even without Google. Archive and sheet are redone a minute after any later change.
- 2026-11-30 · W3 · The per-line CSV uses semicolons, decimal commas, CRLF and a UTF-8 BOM, so Excel and LibreOffice in a Catalan locale open it with a double click. A cell starting with `=`, `+`, `-` or `@` gets an apostrophe.
- 2026-11-30 · W3 · The Terminal Location is made the first time a member asks for the terminal or a connection token. It comes from the venue address (street, Spanish postal code, town, optional province), with an idempotency key made from the event and the address. Both need only `roster.read`, so Tap to Pay can be tried while the event is a draft.
- 2026-11-30 · W3 · comandes-access-sync is reached only through the `ACCESS_SYNC` binding to its `AccessSync` entrypoint (`add`, `remove`). A missing value or `disabled` switches it off. Adding an address that's already there, or removing one that isn't, counts as done.
- 2026-11-30 · lead · An on-the-spot order from a phone waits for the stations that prepare its lines. This follows the approved mockups: «Ara · Ho espera en Pau».
  - Lines with no station, or prepared by the placing device's own station, are done at once.
  - The order is handed over by itself when its last ticket is ready, and the member gets the ready push.
  - Nothing new for the member to choose, and no contract field or status. domain.md › Handover per kind has the rule.
- 2026-11-30 · lead · A station has `prepares` (true by default). The tickets of a station that doesn't prepare start ready for every handover kind, and its lines never make an on-the-spot order wait. The Quina's bingo cards use one: a «Cartrons» station that doesn't prepare.
