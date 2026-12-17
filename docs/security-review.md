# Security review

An adversarial review of comandes before the Quina Musical (27 Dec 2026), done on 30 Nov 2026.

**Scope**
- apps/api (all of `src`), apps/access-sync, packages/client
- apps/customer (`src`, `sw`, `public`, and the built bundle)
- apps/member: `src/api`, `src/auth` and `src/platform`
- checked against docs/spec, the decisions log, ADR 0005 and docs/ops

**Proofs**
- Each confirmed API finding has a test in `apps/api/test/security-review.test.ts` that states the secure behaviour.
- While the finding is open, the test is marked `it.fails`, so CI stays green and the proof stays in the tree.
- When a fix lands, its test starts failing. Change its `it.fails` to `it`.
- All seven tests were also run as plain `it`, and each one failed on its security assertion.

**Status**
- The API gap agent has since fixed S1–S7, S8 (at most 2 pay-now orders waiting per customer), S9, the dev login half of S10, and P1 (each endpoint gets only its own client's orders).
- All seven proofs now pass as plain `it`. The S7 proof was corrected to use `instr`, because stored answers are now encrypted.
- Still open:
  - C1, C2 (apps/customer);
  - M1 (apps/member);
  - the S10 rename of the top-level Worker;
  - the Info items.

**Severity scale**
- **High:** an insider gets privileges they shouldn't have, or money moves wrongly.
- **Medium:** a real abuse with limited reach, or one that needs an insider.
- **Low:** defence in depth.
- **Info:** worth knowing.

## Summary

| # | Severity | What | Where | Proof |
|---|---|---|---|---|
| S1 | High | The PIN lockout can be raced: unlimited parallel guesses | `apps/api/src/auth/pins.ts:20` | S1 |
| S2 | Medium | One approval approves several manager actions sent at once | `apps/api/src/api/context.ts:309-327` | S2 |
| S3 | Medium | The member live channel skips «can work at this event» | `apps/api/src/api/streams.ts:93`, `api/procedures/auth.ts:332` | S3 |
| C1 | Medium | A link can plant a customer token on someone's phone | `apps/customer/src/lib/customer.svelte.ts:140` | (client) |
| S8 | Medium | Anonymous orders can hold all limited stock, and flood the bar | `packages/domain/src/customers.ts:62`, `apps/api/src/features/orders/create.ts` | (design) |
| S4 | Low | Anonymous callers share one Idempotency-Key scope | `apps/api/src/room/idempotency.ts:25`, `api/context.ts:364` | S4 |
| S5 | Low | A PaymentIntent is matched by its metadata, not by the recorded intent id | `apps/api/src/features/payments/stripe.ts:45,76-92` | S5 |
| S6 | Low | Web Push endpoints may be any https URL: blind SSRF | `packages/contract/src/resources/customer.ts:25`, `apps/api/src/integrations/push/web-push.ts:166` | S6 |
| S7 | Low | The idempotency cache keeps new `csk_` keys in clear for 24 h | `apps/api/src/api/procedures/admin.ts:551`, `db/idempotency.ts:70` | S7 |
| M1 | Low | A PIN set while offline is persisted in clear | `apps/member/src/api/query-client.ts:114`, `features/session/mutations.ts:7` | (client) |
| C2 | Low | The customer pages send no CSP and no `frame-ancestors` | `apps/customer/public/_headers` | (config) |
| S9 | Low | `/v1/docs` runs a CDN script on the customer origin with no SRI | `apps/api/src/app.ts:147`, `http/security.ts:27` | — |
| S10 | Low | The top-level wrangler config is named like production and turns on the dev login | `apps/api/wrangler.jsonc:15,28`, `src/env.ts:138` | — |
| P1 | Low (privacy) | Webhooks carry every order of the event to every endpoint | `apps/api/src/integrations/webhooks/outbox.ts:175` | — |
| I* | Info | See the end | | |

## High

### S1 · The PIN lockout can be raced, so any member can brute-force a manager's or admin's PIN

**Where:** `apps/api/src/auth/pins.ts:20-61` (`verifyPin`), called by `createApproval` in `apps/api/src/api/procedures/me.ts:125`.

**How it works today**
- `verifyPin` reads `pin_failures`, `pin_locked` and `pin_retry_at` from the member row it already has.
- It checks the hash, then writes `failures = read + 1`.
- Nothing makes that read-check-write atomic.

**Exploit**
- The attacker is any signed-in member: an external invitee, or anyone with a shared tablet's token.
- They send many `POST /approvals` with different PINs at the same moment.
- Every request reads the same state, so all of them are checked. The counter only moves by one per burst.
- Measured in the Workers pool, with 25 wrong PINs and the right one sent at once:
  - all 25 wrong ones came back `pinIncorrect`;
  - the right one was accepted;
  - afterwards `pin_failures = 1`, the PIN isn't locked, and there's no wait.
- The attacker gets five bursts before the lock. The only throttle is `RL_AUTH`:
  - 30/min per device, counted per Cloudflare location and eventually consistent;
  - every Access sign-in makes a new device.
- So the 10⁴ PINs fall in a few bursts.

**Impact**
- With an admin's PIN, a non-admin member can approve `member.manage` with `targetId` = themselves, and make themselves admin (`authorize()` takes the approver's admin rights).
- With it they can also approve `apiClient.manage`: new keys and webhook endpoints, so all order data can leave.
- With a manager's PIN: refunds, cancelling paid orders, give-aways of paid lines, prices, cash counts, enrolling devices, inviting external members.

**Proof:** `security-review.test.ts` › S1.

**Fix**
- Make each attempt claim its slot atomically before the hash is checked. One conditional UPDATE does it, e.g.

  ```sql
  UPDATE members SET pin_failures = pin_failures + 1, pin_locked = (pin_failures + 1 >= 5), pin_retry_at = ?
  WHERE id = ? AND pin_locked = 0 AND (pin_retry_at IS NULL OR pin_retry_at <= ?)
  RETURNING pin_failures
  ```

  - No row back means `rateLimited` or `pinLocked`, without checking the PIN.
  - If the PIN is right, reset the count.
  - Give the first failure a short wait too (`PIN_BACKOFF_MS[0]` is 0 today). Then attempts for one approver are strictly one after another.
- Add a limit per approver, not only per device: `limit(env, 'RL_AUTH', 'pin:' + memberId)`.

Sent to the API gap agent, which has already turned the S1 proof into a plain `it`.

## Medium

### S2 · One approval approves several manager actions sent at once

**Where:** `apps/api/src/api/context.ts:309-327` (`runInRoom`), with `approvalFromHeader` at :114.

**How it works today**
- For room commands, the approval is read from D1 ("not used yet") before the room runs.
- It's marked used only after the room says it used it, and the result of `useApproval` is ignored.
- The `authorizeMember` path, by contrast, claims it before the work. That one is correct.

**Exploit**
- A shared device gets one PIN approval for, say, `refund.create` or `customer.block`.
- If it has no `targetId`, it's valid for any target for 2 minutes.
- The device sends two or more requests carrying it at the same time. All of them pass the D1 check, and the room runs each.
- Measured: two simultaneous `POST …/customers/{id}/block` with one approval both answered 200.

**Impact:** a manager's PIN, typed for one action, approves several: more refunds, more cancellations of paid orders, and so on.

**Proof:** S2.

**Fix**
- Claim the approval atomically (`useApproval` must return true) before calling the room.
- If the room reports `approvalUsed: false`, or fails, give it back (`UPDATE approvals SET used_at = NULL WHERE hash = ? AND used_at = ?`).
- Or let the room keep the approval hashes it used, in the command's transaction.

### S3 · The member live channel skips «can this member work at this event?»

**Where**
- `apps/api/src/api/streams.ts:93-107`: the session path of `/events/{id}/live`.
- `apps/api/src/api/procedures/auth.ts:332`: `createStreamTicket` for `live` and `event`.
- `apps/api/src/room/event-room.ts:386` (`#acceptMember`) accepts any member subject.
- Only shared devices are checked against their event.

**Exploit**
- These members get the event's live snapshot:
  - an external member whose invitation names another event;
  - an external member whose invitation ended, whose session lasts up to 30 days;
  - in fact any member, even with no access at all.
- They then get every change:
  - open orders with customer names, tables, places and notes;
  - who did what;
  - the member menu view.
- REST refuses the same member (`GET …/orders` → 403). Only the socket lets them in.

**Proof:** S3. The outsider gets a 101 where it should be a 403.

**Fix**
- In `openStream('live')` and in `createStreamTicket`, check `canWorkAt(memberAccess(member), eventId)` for personal devices.
- Better, make the room check it with `authorize({ action: 'order.read', … })`.
- Do the same in `getMenu`'s member view (`room/handlers/menu.ts:15`): it gives any member the member view of any event.

### C1 · A link can plant a customer token on someone's phone

**Where:** `apps/customer/src/lib/customer.svelte.ts:140-146` (`#adoptHandoff`). `open()` runs it on every event route.

**How it works today:** it adopts any `#ct=ct_…` in the address, in any browser, and overwrites a token the phone already has, in localStorage and in the cookie.

**Exploit**
- An attacker makes their own customer token, then spreads `https://comandes…/quina-2026#ct=ct_ATTACKER`: a sticker over a table QR, or a shared link.
- Every victim then orders as the attacker's customer. The attacker can:
  - read their names, tables and lines;
  - follow their orders live;
  - cancel their unpaid orders.
- The victims share one unpaid-order limit, so their pay-at-handover orders fail with `unpaidLimitReached`.
- Each victim also loses the order they already had, including its number for pickup.

**Fix**
- Adopt only inside the Home Screen app (`matchMedia('(display-mode: standalone)')` or `navigator.standalone`), and only when no token is stored for that slug.
- Never overwrite a token.
- Always strip `#ct=` from the address.
- Not fixed here: apps/customer has uncommitted work by another agent.

### S8 · Anonymous orders can hold all the limited stock, and flood the bar

**Where**
- `packages/domain/src/customers.ts:62`: orders paid now skip every limit.
- `apps/api/src/features/orders/create.ts:206-238`.
- The rate limits in `apps/api/wrangler.jsonc`.

**Exploit**
- Customers are free and anonymous: no token means a new customer, up to 120 a minute per IP.
- A `payNow` order:
  - isn't counted by the unpaid limits;
  - reserves its stock for 15 minutes;
  - may have 50 lines of up to 99 each.
- One request can therefore reserve every limited entry (pizzas, say) until it expires, and a script repeats it. Every real customer gets `soldOut`.
- `atHandover` orders aren't limited since ADR 0018 (17 Dec 2026), only by a ceiling of 10 open ones and €1,000 per customer: large ones wait on hold, out of the bar's queue, but they do hold stock and a number until a member rejects them. Each new customer gets a fresh allowance. 300 orders a minute per IP can fill the bar view with fake orders and use up the numbers 1–99.
- Blocking a customer doesn't help, since the next request is a new customer.
- The working defence today is a manager pausing customer orders.

**Proof:** none in the suite: the right limits are a product decision. The tests' fixtures show the mechanism. An unpaid `payNow` order for the last 2 pizzas leaves them `soldOut` for everyone until it expires (`payments.test.ts` › "expires an order paid now after 15 minutes…").

**Fix (to decide, and log in the decisions log)**
- Count `awaitingPayment` orders in the limits: at most 1 per customer, and a ceiling per IP, e.g. through `RL_ORDERS_IP` on payNow orders only.
- Cap the quantity of a limited entry that one customer order may take, e.g. 10.
- Shorten the payNow hold to about 5 minutes. Express Checkout finishes in well under that.
- Lower `RL_CUSTOMERS_IP`.
- Show managers an "orders per minute from customers" figure, so they know when to pause.

## Low

### S4 · Anonymous callers share one Idempotency-Key scope

**Where**
- `apps/api/src/room/idempotency.ts:25`: scope `cli:<apiClientId>` for callers with no token.
- `apps/api/src/api/context.ts:364`: the same in `once()`.

**Exploit**
- Every phone without a token yet, on the customer app or quina's, shares one scope.
- A request with someone else's key and the same body gets their stored answer.
- For `POST /customers` the body is always `{}`, so knowing the key is enough to get their customer token. The same goes for a first order and its `customer.token` and Stripe `clientSecret`.
- Keys are random UUIDs, so this needs a leaked key or a client with predictable keys, such as a third-party app.

**Proof:** S4. Two IPs, one key, the same `ct_` token.

**Fix**
- For anonymous callers, scope by the client and the IP (`cli:<id>:<ip>`).
- Or never replay an answer that issued a token to a caller that doesn't already hold it.

### S5 · A PaymentIntent is matched by its metadata, not by the recorded intent id

**Where:** `apps/api/src/features/payments/stripe.ts:45-46` (`paymentOf` matches `payment.id === paymentId` **or** the intent id) and :76-92.

**How it works today:** the amount is taken from `amount_received` with no check against the payment's amount or the currency.

**Exploit**
- The Stripe account is shared with quina.
- An intent created with another key on the account carries `comandes_*` metadata naming an order and its pending payment: quina's server, a bug in it, or a leaked restricted key.
- When that intent succeeds, the order is settled and placed.
- The real intent's later success is then ignored, because the payment already counts as succeeded.

**Proof:** S5. A `pi_not_ours` with the right metadata places the order.

**Fix**
- Match only on `payment.stripePaymentIntentId === paymentIntentId` (keep `orderId` only to find the order).
- On `succeeded`, require `amount_received === payment.amountCents` and `currency === 'eur'` (add `currency` to `StripePaymentIntent`).
- Otherwise record it for a manager, as an unmatched payment.
- Better still, ask Stripe for a restricted key per app, or use a separate account for quina.

### S6 · Web Push endpoints may be any https URL

**Where**
- `packages/contract/src/resources/customer.ts:25`: `endpoint: Url`.
- `apps/api/src/integrations/push/subscriptions.ts:48`.
- `apps/api/src/integrations/push/web-push.ts:166`: `fetch` follows redirects by default.

**Exploit:** any customer can register any https endpoint. The Worker then POSTs to it on every change of that customer's orders, with a VAPID JWT whose `aud` the attacker picks. That's a blind, low-volume SSRF and request relay, including to our own zone.

**Proof:** S6.

**Fix**
- Accept only the known push services:
  - `fcm.googleapis.com`
  - `*.push.services.mozilla.com`
  - `web.push.apple.com`
  - `*.notify.windows.com`
- Send with `redirect: 'manual'`.

### S7 · The idempotency cache keeps a new secret key in clear for 24 h

**Where**
- `apps/api/src/api/procedures/admin.ts:551`: `createApiClient` runs in `once()`, which stores the whole answer, `secretKey` included, in D1 `idempotency_keys.response` (`db/idempotency.ts:70`).
- The same holds for approvals (`me.ts:129`) and for room answers carrying `customer.token`, which are kept in room storage.

**Exploit:** anyone who can read D1 (an export, a dashboard session, a backup) gets a live `csk_` for 24 h, although D1 otherwise keeps only its HMAC.

**Proof:** S7.

**Fix**
- Make the key creation and rotation answers non-replayable: use `remember()` as the refresh does, and answer a retry with `idempotencyKeyReused` or a fresh rotation.
- Or store the answer with the secret blanked.

### M1 · A PIN set while offline is persisted in clear

**Where**
- `apps/member/src/features/session/mutations.ts:7-17`: `setPin` is an ordinary persisted mutation.
- `apps/member/src/api/query-client.ts:114` saves every paused mutation.

**Exploit:** a PIN set during a drop is saved as `{ pin }` in MMKV, or in localStorage on the web, for up to 24 h. The decisions log says a PIN must never be stored.

**Fix:** make `setPin` a direct call, as approvals are, or skip it in `shouldDehydrateMutation`. The same applies to anything that carries an approval token.

### C2 · The customer pages send no CSP and no `frame-ancestors`

**Where:** `apps/customer/public/_headers` (the `/*` block).

**Exploit**
- Static pages aren't served through the Worker, so they don't get `API_HEADERS`.
- The pay page and «Cancel·la» can be framed (clickjacking).
- Nothing limits scripts on the origin where the customer token sits in localStorage.
- HSTS only arrives with the first `/v1` answer.

**Fix:** add these headers to the `/*` block:
- `Content-Security-Policy: default-src 'self'; script-src 'self' https://js.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; connect-src 'self' https://api.stripe.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'`
- `Strict-Transport-Security`

Then test it with Apple Pay and Google Pay.

### S9 · `/v1/docs` runs a CDN script on the customer origin with no SRI

**Where:** `apps/api/src/app.ts:147`, `apps/api/src/http/security.ts:27`. `DOCS_CSP` allows `'unsafe-inline'` and all of jsDelivr.

**Exploit:** a bad CDN answer runs on `comandes.barrakudesbegur.org`, where the customer tokens are.

**Fix**
- Add `sandbox allow-scripts` (without `allow-same-origin`) to `DOCS_CSP`, plus `integrity=` on the script.
- Or serve the docs from another host.

### S10 · The top-level wrangler config is named like production and turns on the dev login

**Where**
- `apps/api/wrangler.jsonc:15`: `"name": "comandes"`, the production Worker's name.
- `wrangler.jsonc:28`: `ENVIRONMENT: "local"`.
- `src/env.ts:138`: `devLogin` follows `ENVIRONMENT`.

**Exploit**
- A bare `wrangler deploy` in apps/api targets the production Worker, with `POST /v1/auth/dev-session` on. That endpoint signs anyone in as any email, admin included.
- Today only the placeholder D1 id stops that deploy.

**Fix**
- Rename the top level to `comandes-local`.
- Turn the dev login on only when `PUBLIC_ORIGIN` is a localhost origin too.

### P1 · Webhooks carry every order of the event to every endpoint

**Where:** `apps/api/src/integrations/webhooks/outbox.ts:175` filters endpoints by event only.

**What it means**
- quina's cloud gets `order.*` for members' orders and for the comandes customer app's orders too.
- That includes `handover.place` (customer free text), table labels and `customerId`.
- The payload is minimal (no names, lines or notes), but most of it is another app's business.

**Fix:** for order events, send only the orders whose `apiClientId` is the endpoint's client, unless its scopes ask for all. Or record that quina receives everything as a decision.

## Info

- **Customer token in the hand-off fragment, pay token in the path.**
  - `/events/{id}/pay/{payToken}` and stream `?ticket=` values land in Workers Logs, since observability is on.
  - The pay page sends `Referer` with the token to `/v1`.
  - Both are short-lived and narrow. Consider `Referrer-Policy: no-referrer` on `/*/pagar/*`.
- **The service worker** keeps any same-origin navigation as the offline page, whatever its type. Limit it to `text/html` responses.
- **Expo push tokens can be claimed by another device:** `apps/api/src/db/devices.ts:465` uses `ON CONFLICT (token) DO UPDATE`. A member who knows another device's token can move it to themselves. Only update when `device_id` matches, or delete and re-insert.
- **On a shared device, `/me/activity`** answers for whoever is named in `Comandes-Acting-Member`, so anyone at the tablet can read another member's «Fet al teu nom». This is inherent to `selected`; consider asking for a PIN.
- **Blocking a customer** only stops that token: a new one is free. See S8.
- **Webhook endpoints:**
  - admin-only;
  - https only;
  - `redirect: 'manual'`;
  - the body is discarded;
  - only the status is stored.

  Workers can't reach private networks, so the remaining SSRF is blind and admin-only.
- **Illustrations:**
  - SVGs are stored unsanitised. They're protected only by the response's `CSP: …; sandbox` and `nosniff`, and the customer app renders them with `<img>`, so that's fine today.
  - Keep R2 private: a public bucket or a transform URL would serve them without those headers, on a host that matters.
  - Only admins upload, up to 2 MB, with the type taken from the extension. The magic bytes aren't checked.
- **Customer data retention:**
  - Orders keep `customerName`, notes and place text in the room for good: records stay (ADR 0008), and the spec sets no limit.
  - Reports and the sheet leave them out.
  - Push subscriptions are deleted when a customer's orders close, and 24 h after the event closes (`features/close/close.ts`).
  - Consider blanking names, notes and places some months after close.
- **The deploy guard** is a process guard in `scripts/deploy.ts`, not a control: `wrangler deploy --env production` skips it. That's fine, as documented.

## Checked and fine

- **SQL:** every D1 and room query is bound. Dynamic fragments are constant column names or `?` lists.
- **Access sign-in:**
  - the code exchange doesn't follow redirects;
  - the ID token's issuer, audience, RS256 and nonce are checked;
  - external emails need a live invitation;
  - the domain is matched with `endsWith('@barrakudesbegur.org')`.
- **Member sessions:**
  - tokens are opaque and HMAC'd with the pepper, and looked up on every request;
  - refresh tokens rotate, and reuse detection ends the session;
  - disabled members and revoked devices are cut at once, sockets included.
- **The session cookie:**
  - it's accepted only with a member web `Origin`;
  - unsafe methods need `Comandes-CSRF: 1`;
  - it's `SameSite=Strict`, httpOnly, and limited to `/v1` and `/v1/auth`;
  - the WebSocket upgrade relies on the Origin check.
- **CORS:**
  - no wildcard;
  - credentials only for member web origins;
  - preflights checked against the union of the clients' origins;
  - a client key used from an origin it doesn't list is refused.
- **`Comandes-Acting-Member`:** it must be an active member who can work at the device's event. Manager and admin actions on a shared device still need a PIN approval, whoever is named.
- **Approvals:**
  - bound to the device, the action, the event and an optional target;
  - expire after 2 minutes;
  - the approver must hold the level themselves.

  (Apart from S1 and S2.)
- **Customer tokens and pay tokens:**
  - looked up per room;
  - orders and streams are filtered by customer;
  - a pay token reaches only its order's pay page, its pay stream and its online payment, for 15 minutes;
  - no IDOR across events was found: rooms are per event, and D1 resources check the event.
- **`csk_` scopes:** limited to fields and products, plus `orders` per event. Unknown patch fields are refused.
- **Stripe webhook:**
  - HMAC-SHA256 over the raw body, compared in constant time;
  - 5-minute tolerance;
  - several `v1` signatures accepted;
  - a 256 KB cap;
  - the `livemode` check.
- **Amount integrity:**
  - the server prices every order;
  - the PaymentIntent is created for that total and checked again inside the transaction;
  - an order is placed only when its balance reaches 0;
  - overpayments are refunded automatically;
  - refunds can't exceed what was paid (`planRefund`).

  (Apart from S5.)
- **The seed endpoint:** the token is compared in constant time, and the config drops it in production. The dev login exists only with `ENVIRONMENT=local` (but see S10).
- **access-sync:**
  - no route, no workers.dev, no preview URLs;
  - reachable only through the service binding;
  - the email is validated with Zod;
  - it can only add or remove one email.
- **Logs:** no tokens, PINs or keys are logged.
- **The customer app:**
  - no `{@html}`, `innerHTML` or `eval`;
  - names, notes and table labels (emoji included) are rendered as text;
  - legal-page URLs are limited to http(s) by the contract;
  - the service worker never caches `/v1`, and notification clicks stay on our origin;
  - the token cookie is path-scoped to the event, `Secure` and `SameSite=Strict`.
- **The customer bundle:** built and grepped, with no secrets (only the contract's sample `pk_test_51Example`, `G00000000` and `hola@example.org`).
- **Secrets in the repo:** none in tracked files or in history.
  - `.dev.vars`, `.secrets/`, `.wrangler/` and `dist/` are gitignored.
  - The `whsec_` values in tests are the Standard Webhooks spec's example.
- **packages/client:**
  - sends `Authorization` only under its base URL;
  - reuses the Idempotency-Key on retries;
  - verifies webhooks in constant time, with a timestamp window.
- **The member app:**
  - tokens are in SecureStore, `THIS_DEVICE_ONLY`; the web build keeps none;
  - sign-in checks PKCE and the state;
  - dev routes are behind `__DEV__`.

## Status (30 Nov 2026)

All findings above are fixed, and every proof test in `apps/api/test/security-review.test.ts` passes as a plain `it`:
- S1–S8 in the API (commit 973f569);
- C1, M1, the customer CSP and HSTS in the apps (commit 68c5117);
- the lows: an integrity-pinned `/v1/docs` script, a local-only dev login, and webhooks filtered to each API client's own orders and scoped products.

Stored proof keys, webhook secrets and cached answers are encrypted with a key derived from `SESSION_PEPPER`. Rotating that secret therefore ends every session and makes those stored values unreadable, so rotate it only with a planned re-key.
