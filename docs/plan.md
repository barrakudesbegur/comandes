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
