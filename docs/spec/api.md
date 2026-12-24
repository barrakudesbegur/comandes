# API outline

This is the outline of the public API (ADR 0002). It's precise enough to mock and to design screens against. The OpenAPI 3.1 file built from `packages/contract` is the real contract. It's frozen before quina's build starts (see [README.md](README.md) › Dates).

## Conventions

**URLs and data**
- Base URL: `https://comandes.barrakudesbegur.org/v1`. Everything event-scoped is nested under `/events/{eventId}`, so the Worker can route it to the right Durable Object without a lookup.
- JSON with camelCase field names.
- Money is in integer cents (`priceCents`, `amountCents`), in EUR, VAT included.
- Times are ISO 8601 in UTC.
- IDs are prefixed ULIDs: `evt_`, `ord_`, `lin_`, `pay_`, `ref_`, `mem_`, `prd_`, `var_`, `opt_`, `ent_`, `sta_`, `box_`, `dev_`, `cus_`, `cli_`. Clients treat them as opaque.
- The exception is table ids, which go into printed QR links. They're short codes of 5 lowercase Crockford base32 characters (e.g. `k7m2q`), kept when a venue map is copied (domain.md › Venue map).

**Errors**
- Errors use problem+json (RFC 9457), with a stable `code` and the extra fields that code needs:
  - `soldOut` (with `remaining`) and `priceChanged` (with `totalCents`, and `lines` when a line's price label changed: ADR 0013)
  - `orderingPaused`, `unpaidLimitReached`, `eventNotOpen`
  - `approvalRequired`, `forbidden`
  - `versionConflict`, `invalidTransition`, `rateLimited`
  - `paymentProviderChanged` (409, with `provider: 'stripe'` and `reason`, `switched` or `unavailable`): a request for a bank's page (PAYCOMET or Redsys) that must pay with Stripe instead. Nothing was created (ADR 0015, 0017).
  - `validation` (with `issues[]`)

**Requests**
- `Idempotency-Key` is required on every POST that creates something: orders, payments, refunds, approvals. Keys are kept 24 h. A key sent again with a different body gets an error.
- Writes to an order or to the venue map carry `If-Match: <version>`. A stale version gets `versionConflict`.
- Lists use cursor pagination: `?cursor=…&limit=…`.
- **CORS:**
  - Each API client lists its allowed origins. For quina: `https://quina.barrakudesbegur.org`, plus localhost for development.
  - `Comandes-Client` and `Authorization` trigger a preflight on every call, so preflights answer with `Access-Control-Max-Age: 86400`. Browsers cap that at their own limit.

**Versions**
- Changes within `/v1` only add things.
- CI runs oasdiff against the last released spec, and fails on anything that breaks clients.

## Authentication

| Scheme | Header | Who uses it |
|---|---|---|
| Client key | `Comandes-Client: cpk_…` | Every request from a customer-facing app (the customer app, the quina player app). It identifies the app, and is what CORS and rate limits apply to. The prefix is `cpk_`, so it isn't confused with Stripe's `pk_live_` and `pk_test_`. |
| Customer token | `Authorization: Bearer ct_…` | A customer's phone, for its own orders at one event. |
| Secret key | `Authorization: Bearer csk_…` | Servers, such as quina's cloud. Limited by the client's scopes. |
| Member session | `Authorization: Bearer <access token>` | The member app. Short access tokens, refreshed with a rotating refresh token. |
| Acting member | `Comandes-Acting-Member: mem_…` | Shared devices only. Names the member chosen on the device. Every change from a shared device needs it; a read (`GET`) doesn't, and without it reads as nobody in particular: what any member at the event sees, nothing of the enrolling account's (no admin or manager views, no own box, no «mine»). |
| Approval | `Comandes-Approval: apr_…` | A one-use token from a manager's PIN, sent with the manager action it approves. |

- A browser's `EventSource` can't set headers. A stream can therefore also be opened with `?ticket=…`, a short-lived ticket from `POST /stream-tickets`.
- Fetch-based clients (the typed client, the member app) send the headers instead.

## Customer-facing (client key, plus a customer token where it says so)

| Method and path | What it does |
|---|---|
| `GET /events/{eventId}` | The event's public info: name, whether it's open, whether customer ordering is paused, which unpaid orders are collected before they're prepared (`payFirst`, ADR 0018), where cash payers are asked what they'll hand over (`askCashAmount`), the seller's identity and notices (consumer law, 18+), and `stripe: { publishableKey }`. A test-mode environment hands out the test key, so clients follow it without separate configuration. `paycomet: { livemode }` or `redsys: { livemode }` is there while the event's customers pay on that bank's page (ADR 0015, 0017), never both; it comes and goes when a manager switches provider. `stripe` stays whenever Stripe is set up. |
| `GET /events/{eventId}/legal` | The legal texts to show before paying: «Qui ven» (who sells and the terms of the sale, refunds included) and the privacy policy, as structured blocks (headings, paragraphs of spans, lists, the seller's facts) any app renders without a parser or leaving. The seller and notices are the event's. Same texts as the customer app's pages (`saleTerms`, `privacyPolicy` in `packages/domain`). |
| `GET /events/{eventId}/menu` | Categories (only those its entries use) and customer-visible menu entries (to customers, without members-only variants and options either, ADR 0019; members get everything, each members-only item with `customerVisible: false`), with variants, option groups, prices, availability (an `unavailable` one may say `audience: 'customers'`: off sale to customers only), each entry's own `tone` when it has one, sold-out options and variants (by hand, or because their stock item ran out) with «Queden N» (`remaining`) once 5 or fewer are left, the alcohol flag, whether notes are allowed, and the illustrations at every level (product, variant, option, combinations) as URLs. Clients pick which one to show with the rule in [domain.md](domain.md) › Catalog. The line names (`lineName`, `{ one, other }`) sit at the same levels, picked by the same kind of rule (`resolveLineName`, domain.md › Catalog › Line names). |
| `GET /events/{eventId}/tables` | Tables (`id`, `label`, `areaId`) and areas, for pickers and for showing the label of a saved table id, plus `map`: the venue map to draw a picker on (each table's place, size and rotation, the landmarks, the areas; labels stay in `tables`). `version` is the venue map's. |
| `POST /events/{eventId}/customers` | Creates a customer and returns `{ customerId, token }`. Clients may skip this, because the first order creates one. |
| `POST /events/{eventId}/orders` | Places a customer order. Body: `lines[]` (`kind: 'menuEntry'`, `menuEntryId`, `variantId`, `optionIds[]`, `quantity`, `note?`), `handover` (`{kind:'pickup', destination?}`, or `{kind:'delivery', destination}`, the destination being `{kind:'table', tableId}` or `{kind:'place', place}`: optional for a pickup, where it says where the customer will be in case they don't come, ADR 0014), `paymentChoice` (`payNow` \| `atHandover`), `customerName?`, `expectedTotalCents`. Returns the order, plus the customer token if a customer was just created. With `payNow` it also returns `payment: { clientSecret, amountCents }` for Stripe.js. With `payNow`, `paymentProvider: 'paycomet'` and a `returnUrl`, it returns `redirect` (`PaymentRedirect`: `{ provider, paymentId, url, amountCents, currency, expiresAt }`) instead: send the customer to `url`. |
| `GET /events/{eventId}/orders` (customer token) | This customer's orders. |
| `GET /events/{eventId}/orders/{orderId}` (customer token) | One of this customer's orders. |
| `POST /events/{eventId}/orders/{orderId}/cancel` (customer token) | Cancels the order. Allowed until it's ready. |
| `POST /events/{eventId}/orders/{orderId}/online-payment` (customer token, or a pay token) | Creates or reuses a PaymentIntent for what's still owed, and returns its `clientSecret`. The customer app's pay page uses it after a member's pay QR. |
| `POST /events/{eventId}/orders/{orderId}/payment-redirect` (customer token) | Body `{ returnUrl?, saveCard? }`. A payment on the bank's page for what's still owed (`PaymentRedirect`): another try after `payment=ko`, or paying now an order placed to pay at handover. A new try supersedes the one before; a PAYCOMET try for the same amount is reused, a Redsys one never is. Only while the event has `paycomet` or `redsys`; otherwise `paymentProviderChanged`. In quina's subset. |
| `POST /events/{eventId}/pay/{payToken}/payment-redirect` | The same for a member's pay QR, with no body: the customer always comes back to the customer app's pay page. |
| `GET /events/{eventId}/stream` | Public SSE stream: the event opening or closing, customer ordering paused or resumed, menu changes (prices, availability, a category's name or icon), the pickup numbers that are ready (for ready boards), and the venue map's new version when it's saved (`venue_map.updated`). |
| `GET /events/{eventId}/customers/me/stream` (customer token) | SSE stream of this customer's order changes. |
| `GET` · `DELETE /events/{eventId}/customers/me/saved-card` (customer token) | The card this customer kept (`{ card: SavedCard \| null }`), or forget it (204). ADR 0020; in quina's subset. |
| `POST /events/{eventId}/orders/{orderId}/saved-card-payment` (customer token) | Pays what's owed with the kept card, in one tap (`SavedCardPayment`: `paid`, `confirm`, `pending` or `refused`). Below, «A kept card». In quina's subset. |
| `POST /events/{eventId}/card-form` | What Redsys's card frame needs on your page (`CardForm`: its address, the terminal, a new order number and its sealed `form`). Stores nothing. Below, «The card form». In quina's subset. |
| `POST /events/{eventId}/orders/{orderId}/card-form-payment` (customer token) | Pays what's owed with the card typed in that frame (`CardFormPayment`: `paid`, `confirm`, `pending` or `refused`). In quina's subset. |
| `POST /events/{eventId}/pay/{payToken}/card-form-payment` | The same for a member's pay QR, without `returnUrl` or `saveCard`. |
| `POST /events/{eventId}/customers/me/push-subscriptions` (customer token) | Saves a Web Push subscription. Only for API clients that use comandes' push. The customer app does; the quina player app doesn't. |

### Paying from the customer's phone
Each event has an online provider, Stripe, PAYCOMET or Redsys, which a manager switches; without a choice it's Redsys where Redsys is set up, else Stripe (domain.md › Rules › Paying on the customer's phone). A request that names no provider pays with Stripe, whatever the event's provider. With Stripe:

1. The client places the order with `payNow` and gets a `clientSecret`. The order is now `awaitingPayment`, and it holds its stock.
2. The client confirms the payment with Stripe.js: Apple Pay and Google Pay with the Express Checkout Element, or a card with the Payment Element.
3. Stripe's `payment_intent.succeeded` webhook reaches comandes. The order becomes `placed` and gets its number. Its streams and webhooks announce it.
4. If nothing has been paid after 15 minutes, the order expires and gives back its stock.

**For Stripe's deferred-intent flow,** the PaymentIntent has a fixed shape that clients rely on:
- the order's amount, in EUR;
- automatic payment methods narrowed by a Payment Method Configuration (card, Apple Pay and Google Pay only; `PublicEvent.stripe.paymentMethodConfiguration`, which Elements must use too), and automatic capture;
- no `setup_future_usage`.

With that, a client can mount the Express Checkout Element in `payment` mode with the amount it shows. It places the order inside the element's `confirm` event, then calls `confirmPayment` with the returned `clientSecret`. If the order is refused at that point (`priceChanged` or `soldOut`), the client cancels the payment sheet and shows the new state.

**With PAYCOMET** (ADR 0015), while the event has `paycomet`:
1. The client places the order with `payNow`, `paymentProvider: 'paycomet'` and a `returnUrl`, and gets `redirect`. The order is `awaitingPayment` and holds its stock, as with Stripe. comandes' own customer app leaves `returnUrl` out; an API client's must be on one of its `allowedOrigins`, or it gets `validation`.
2. The client sends the customer to `redirect.url` in the same tab (`location.assign`), never in a frame: Apple Pay and Google Pay show only on the whole page. They pay there by card, Apple Pay, Google Pay or Bizum.
3. PAYCOMET notifies comandes (`POST /v1/paycomet/notifications`). The order becomes `placed` and gets its number, as with Stripe.
4. PAYCOMET's page sends the customer to `/v1/paycomet/return/{ref}?r=ok|ko`. The API asks PAYCOMET for the payment's state, then redirects (302) to the order page, the pay page (for a pay QR) or the client's `returnUrl`, with `payment=ok|ko&orderId=…` added to the query.
5. `payment=ok`: «Confirmant el pagament…» until the stream says it's paid. `payment=ko`: «No s'ha pogut pagar», and another try (`POST …/payment-redirect`).
6. If PAYCOMET's notification never comes, the room asks PAYCOMET at about 30 s, 2, 5, 15 and 30 minutes. The order still expires after 15 minutes unpaid. Money that arrives for a superseded try still counts; whatever goes beyond what the order owes (all of it, once the order expired) is refunded as `overpaid`.

**With Redsys** (ADR 0017), while the event has `redsys`: the same steps, with `paymentProvider: 'redsys'`, and these differences.
- `redirect.url` is comandes' own page, `/v1/redsys/pay/{ref}`. It posts the signed form to Redsys's `realizarPago` at once: Redsys's page opens only from a form POST. It posts a try once; opened again (Back, a reload) or after the try expired, it sends the customer to the order instead (`…/return/{ref}/back`), since Redsys refuses an order number twice.
- Redsys notifies `POST /v1/redsys/notifications` (signed, `Ds_SignatureVersion`, `Ds_MerchantParameters`, `Ds_Signature`).
- Redsys's page sends the customer to `/v1/redsys/return/{ref}/ok|ko`. When that GET carries the signed fields, they're the payment's state at once; otherwise the API asks Redsys's query service.
- Each `POST …/payment-redirect` makes a new try with a new Redsys order number; a try is never reused.
- A key Redsys refuses (a probe, at most every 10 minutes) counts as Redsys unavailable.

**Bizum from your own page** (docs/plan-bizum-rtp.md), while the event has `redsys` with `bizumRequest`: Redsys's Bizum «request to pay».
1. The client places the order as above (`paymentProvider: 'redsys'`), or takes the one it placed and is still waiting, and doesn't follow its `redirect`.
2. It sends the customer's mobile: `POST …/orders/{orderId}/bizum-request` (`{ phone }`, an Idempotency-Key; a pay QR: `POST …/pay/{payToken}/bizum-request`). The answer (`BizumRequest`) says what's next:
   - `sent`: the request is in the customer's bank app. «Accepta el Bizum a l'app del teu banc», with Bizum's 4 minutes counting down, until the order's stream says it's paid or failed. The payment carries `bizumRequest: true`.
   - `redirect` (`noRequestToPay`, `backup` or `unavailable`): send the customer to `redirect.url`, as for any try on the bank's page. Redsys's page opens straight on Bizum: with the number filled in, or with Bizum's own confirmation by SMS.
   - `notBizum`: nothing was sent; offer another number or the card.
3. Each request buzzes somebody's phone, so they're few: 3 per order, 8 per customer an hour, 4 per number in 15 minutes and 15 a day, and a resend for the same order only 20 seconds after the last while it waits (`rateLimited`).
4. Redsys notifies the result as for its page; the room also asks Redsys's query every few seconds for the first minutes, and fails a request still unanswered after 4½ minutes (a later OK still pays).

**A kept card** (ADR 0020), while the event has `redsys` with `savedCards`: Redsys's pay-by-reference.
1. **Keeping it:** a card payment on Redsys's page sends `saveCard: true`, on the order (`paymentProvider: 'redsys'`) or on `POST …/payment-redirect`, only when the customer ticked it. Bizum never does.
2. **Reading it:** `GET …/customers/me/saved-card` answers `{ card: { brand?, last4?, expiry } | null }`. Read it again once that payment is paid: the bank's word comes with it. The reference never leaves comandes.
3. **Paying with it:** `POST …/orders/{orderId}/saved-card-payment` (`{ browser, returnUrl? }`, an Idempotency-Key). `browser` is the customer's screen, language and time zone, for their bank's 3-D Secure check, and comandes adds the request's `User-Agent` and `Accept`. The answer (`SavedCardPayment`):
   - `paid`: done.
   - `confirm`: send the customer to `redirect.url`. Redsys's page with the kept card shows only their bank's check, and they come back with `payment=ok|ko` as from any bank page.
   - `pending`: Redsys's answer was lost. Wait for the stream; the room asks Redsys's query.
   - `refused` (`forgotten` when the card was dropped): offer the bank's page.
   - No card kept: `notFound`. Kept cards off: `featureDisabled`. A second payment for the same order while one is on its way: `conflict` (below, «While a card is being charged»). What the order owes changed: `amountChanged`.
4. **Forgetting it:** `DELETE …/customers/me/saved-card` answers 204, and drops it at Redsys too. Closing the event forgets every card.

### The card form
A card typed on your own page (ADR 0021), while the event has `redsys` with `cardForm`: Redsys's inSite, one frame with the three fields.
1. **Ask for a form:** `POST …/card-form`. Its `order` is good for one payment; its `form` proves it's ours.
2. **Show the frame:** `frameUrl` with these parameters. The first group is hex-encoded, a byte per character (ASCII only).
   - Hex: `fuc` (`merchantCode`), `terminal`, `order`, `buttonValue` (any text), `styleBody`, `styleBox`, `styleBoxText` (CSS; `styleButton` stays empty).
   - Plain: `frame=inSite`, `version=V3`, `idioma=CA`, `mostrarLogo=false`, `estiloInsite=inline` (the compact layout), `ocultarBoton=true`.
   - Its layout has a 20 px header and, with `styleBox` as a grid, two rows of the height you choose. Both apps use 52 px and crop the rest.
3. **Talk to it** by `postMessage`, to and from `frameUrl`'s origin only:
   - you: `'domain'` once it loads;
   - you: `{ payFromModule: true }` to ask for the card. The frame answers `'merchantValidation'`; you answer `{ validation: 'OK' }` only if you want the card now. Left unanswered, it's a harmless way to see that the frame works;
   - it: `{ idOper }`, the card's operation id (`-1`: this order number gave its card already), or `{ error: 'msgN' }`: 1 empty, 2–4 and 15–16 the number, 5–10 the expiry, 11–14 the CVV, 18 your site isn't one the bank lists. A site that isn't listed usually gets no frame at all (`frame-ancestors`), so give it a few seconds and then go to the bank's page.
4. **Place the order** as for Redsys's page (`paymentProvider: 'redsys'`), or take the one waiting, and don't follow its `redirect`.
5. **Pay:** `POST …/orders/{orderId}/card-form-payment` (`{ form, operationId, browser, returnUrl?, saveCard? }`, an Idempotency-Key; `browser` as for a kept card). The answer (`CardFormPayment`):
   - `paid`: done.
   - `confirm`: send the customer to `redirect.url`: their bank's check, or Redsys's page for a card that can't be paid this way. They come back with `payment=ok|ko` as from any bank page.
   - `pending`: Redsys's answer was lost. Wait for the stream and don't pay again.
   - `refused`: ask for a new form and another card. The typed one is gone.
   - A form already used, or not ours: `validation` (ask for a new form). Another card payment on its way: `conflict` (wait). What the order owes changed: `amountChanged` (read it again, and ask for a new form). Switched off, or too many refused cards: `featureDisabled` (go to the bank's page; `POST …/card-form` says it too while the event's typed cards are paused). A payment let go before it was charged, asked for again with its key: `validation` too (start another).
6. **Give it time:** the answer may take 70 seconds. If it never comes, repeat the request with the same Idempotency-Key, and then read the order.

**While a card is being charged** (typed or kept), its payment has `confirming: true`, and a pay QR's `PayLink` too. Every other phone payment for the order gets `conflict`: `…/payment-redirect`, `…/online-payment`, `…/bizum-request`, `…/saved-card-payment` and `…/card-form-payment`. Show it as being confirmed, offer no other way to pay, and read the order every few seconds: the stream says when it's paid, not when it fails.

**The fallback.** A request for a bank's page after a manager switched to another provider (`reason: 'switched'`), or while that bank can't start a payment (`unavailable`), gets `paymentProviderChanged` (409) and nothing is created. The client pays with Stripe on the spot: it places the order without `paymentProvider`, or calls `…/online-payment` for an order it has. With `switched`, it reads the event again. It's a 409 and not a 503 because the client retries a 503 first, which is too slow at a bar.

## Integrations (secret key)

| Method and path | What it does |
|---|---|
| `PATCH /events/{eventId}/menu/entries/{entryId}` | Sets `prices`, `priceLabel` (`null` clears it) and/or `availability`. Each value is absolute, and sending the same value again is harmless. Only the entries in the client's scopes can be changed; `priceLabel` needs the `prices` field. The whole PATCH is one change and one `menu.entry_updated`, so a new price never goes out with an old label (ADR 0013). quina's cloud uses this for the card entries: during a round, `availability: { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' }` stops them for customers only (their orders fail with `unavailable`), while members keep selling them; `{ kind: 'available' }` restores them. `audience` needs nothing beyond the `availability` scope field. |
| `GET /events/{eventId}/orders/{orderId}` | The full order, as a fallback when a webhook was missed. |
| `GET /events/{eventId}/orders?updatedSince=…` | Orders changed since a given time, to catch up. |

### Webhooks
- Signed with the Standard Webhooks spec. Headers: `webhook-id`, `webhook-timestamp`, `webhook-signature` (HMAC-SHA256 with the endpoint's `whsec_` secret).
- Delivered at least once, retried with backoff for up to 24 h. Receivers drop duplicates by `webhook-id`.
- Body: `{ type, timestamp, eventId, seq, data }` (`timestamp` as in Standard Webhooks). For order events, `data` is `{ order, change }`. `order` is `{ id, number?, status, channel, customerId?, apiClientId?, handover, paymentState, refunded, totalCents, balanceCents, takenAt?, reason?, updatedAt, version }`. `change` is `{ type, lineIds }`: the event log entry behind it (say `order.ticket_ready` behind an `order.updated`) and the lines it touched (ADR 0012). The contract (`packages/contract`) is the exact source. It never contains the customer token. Receivers drop any update whose `version` is older than one they already have, and fetch the order before acting on it.
- Types:
  - `order.placed`, `order.ready`, `order.taken`, `order.handed_over`, `order.cancelled`, `order.expired`, `order.updated`, `order.payment_updated`, `menu.entry_updated`, `event.updated`, `webhook.test` (the exact list and payloads are in `packages/contract` and docs/api/webhooks.md)
  - An order handed over in parts (ADR 0010) sends `order.updated` when a part is ready or handed over while the rest is still to come. `order.ready` (everything still to hand over is ready) and `order.handed_over` (the last part) still mean the whole order. `order.taken` fires for each part a member takes (ADR 0012). The full order (`GET …/orders/{orderId}`) has each line's `readyAt`, `taken` and `handedOver`.
  - `order.payment_updated`
  - `menu.entry_updated`

## Member app (member session)

### Auth, devices and approvals

| Method and path | What it does |
|---|---|
| `GET /auth/config` | Access's OIDC issuer and client id. |
| `POST /auth/session` | Exchanges an Access ID token for comandes' own tokens and registers the device. Refused if the email isn't an active member or an accepted invitation. |
| `POST /auth/refresh` · `POST /auth/logout` | Refresh the tokens · log out. |
| `GET /me` · `PUT /me/pin` · `PUT /me/push-token` | My profile and the events I can work at · set my PIN · register this device's own push token (APNs or FCM, ADR 0016). |
| `GET /me/activity?eventId=…` | Actions done in my name on shared devices. |
| `POST /events/{eventId}/shared-devices` (manager) | Enrolls the calling device as a shared device for a station, and returns its credential. |
| `DELETE /devices/{deviceId}` (manager, admin) | Revokes a device. A shared device revokes itself with a manager's approval for `device.revoke` on its own id, naming that manager as the acting member. |
| `GET /events/{eventId}/roster` | The members who can work at the event, for a shared device's name picker. |
| `GET /events/{eventId}/known-members` | Every active member comandes knows, with whether each can already work at the event and manages it: the member picker's list. Managers of the event and admins. |
| `POST /approvals` | Takes `{ memberId, pin, action, targetId }`. Returns a one-use approval token if that member may do that action. |
| `POST /stream-tickets` | Returns a short-lived ticket for opening a stream. |

### Events (admin; open, close, settings and managers also by a manager)

| Method and path | What it does |
|---|---|
| `GET /events` · `POST /events` · `PATCH /events/{eventId}` | List, create and edit events. Editable settings include `payFirst` (ADR 0018), `askCashAmount` and the venue address. The event shows `onlinePayments: { provider, available }`, and `onlinePaymentProvider` in the PATCH switches who customers pay with on their phone, at once (a manager, with the usual approval rules; a provider not set up gets `featureDisabled`). Tap to Pay stays on Stripe. |
| `POST /events/{eventId}/copy-from` | Copies the menu, stations and venue map from another event. |
| `POST /events/{eventId}/open` · `/close` · `/reopen` | Opens, closes or reopens the event. Closing runs the steps in [domain.md](domain.md) › Event lifecycle. |
| `PUT /events/{eventId}/customer-ordering` | Pauses or resumes customer orders: `{ paused }`. |
| `PUT` · `DELETE /events/{eventId}/managers/{memberId}` | Names or removes a manager. |
| `POST /events/{eventId}/customers/{customerId}/block` | Blocks a customer. |

### Catalog (admin)
- `/categories`. Saving one (`PUT`) brings each menu's copy of it in line (name, order, tone, icon) at every event that isn't closed; nothing is streamed, the apps see it the next time they read the menu.
- `/products`, including variants, option groups and options, and the line names (`lineName: { one, other }`) of the product, its variants, options and combinations. A combination's line name replaced its `name`; its `one` labels the suggestion. A product's optional `tone` colours its card when not its category's, and flows to its menu entries (`MenuEntry.tone`).
- `/products/{productId}/purchase-prices`: append a new entry, or list the history

Products are archived, never deleted.

### Menu, stations, venue (manager)

| Method and path | What it does |
|---|---|
| `GET` · `POST /events/{eventId}/menu/entries` · `PATCH` · `DELETE …/{entryId}` | Menu entries: prices and their price label, availability, `remaining`, sold-out options, stock links, station, visibility, sort order. |
| `GET /events/{eventId}/menu/entries/{entryId}/price-history` | Every price change, with who made it and when. |
| `GET` · `POST /events/{eventId}/stock-items` · `PATCH …/{stockItemId}` · `POST …/{stockItemId}/adjust` | Stock items: list, add, set the count or name (absolute, with `If-Match`), add or take (±, idempotent). `links` (each `{ kind: 'variant' \| 'option', menuEntryId, variantId \| optionId, quantity? }`) sets what takes from an item as a whole, on the `POST` (made with it, in one change) or the `PATCH` (absolute, not refused for a sale since): one linked to another item moves, one it had and not listed is unlinked. Variants and options also link one at a time with `stockLinks` on the entry's PATCH. |
| `GET` · `POST /events/{eventId}/collaborators` · `PATCH` · `DELETE …/{collaboratorId}` | Collaborators: list (with `used`, what each was given), add (name and kind: everyday work; with an `allowance`: a manager), change (absolute, `If-Match` optional), remove (only one given nothing). |
| `/events/{eventId}/stations` | Stations. |
| `GET` · `PUT /events/{eventId}/venue-map` | The whole map document, saved with `If-Match`. |
| `PUT /events/{eventId}/assignments` | `{ memberId, tableIds[] }`: replaces that member's assigned tables. |

### Orders (everyday work, unless marked)

| Method and path | What it does |
|---|---|
| `POST /events/{eventId}/orders` | Places a member order. Adds `onTheSpot` to the handover kinds, allows `customAmount` lines (`description`, `amountCents`), `giveAway` on any line, and `handOverNow` on any line: handed over as it's placed, from the member's tray, so it never reaches a station's queue (ADR 0010). |
| `GET /events/{eventId}/orders?status=&stationId=&tableId=&mine=` | Lists orders, filtered. |
| `GET /events/{eventId}/orders/{orderId}` | One order, with its lines (each with the `lineName` and `otherPicks` it was placed with), payments, refunds and history. |
| `POST …/{orderId}/tickets/{stationId}/ready` · `/unready` | A station marks its ticket ready, or undoes it, from any member's device. An optional `{ lineIds[] }` marks only part of the ticket (ADR 0010). |
| `POST /events/{eventId}/orders/take` | `{ orderIds[] }`: "I'm taking these". Marks with the member each order's ready lines that nobody carries; taking again adds what got ready since. When everything ready is carried by others, it moves to this member (ADR 0012). |
| `POST …/{orderId}/bring` | «Portar-la» (ADR 0014): `{ tableId? \| place?, take? }`. A pickup, placed or ready, becomes a delivery to its own destination, or to the table or place given (which replaces it); with neither, `validation` on `destination`. It keeps its number, payment choice, lines and marks, gets `handover.fromPickup` (`memberId`, `at`) and leaves the ready board. `take: true` also takes what's ready. Webhooks: `order.updated` with `change.type` `order.handover_changed`, then the usual delivery events. Bringing one already brought changes nothing. Any member, like taking. |
| `POST …/{orderId}/hand-over` | Collected, or delivered. An optional `{ lineIds[] }` hands over exactly those lines, ready or not. Left out, everything that's ready goes. The order stays open, keeping its number, until every line is handed over (ADR 0010). |
| `POST …/{orderId}/cancel` · `/reject` | Cancels, or rejects with a reason. Cancelling a paid or ready order needs a manager. |
| `POST …/{orderId}/lines/{lineId}/remove` | `{ reason }`. With `idCheckFailed` no approval is needed, and any paid amount is refunded automatically. |
| `POST …/{orderId}/lines/{lineId}/give-away` | `{ reason, note?, collaboratorId?, recipientMemberId? }`: `collaborator` names one of the event's collaborators, `member` may name whose drink, `customer` is a compensation, `other` needs a note. The same fields go in a line's `giveAway` when placing an order. |

### Payments and cash

| Method and path | What it does |
|---|---|
| `POST …/{orderId}/payments` | `{ method, amountCents, tenderedCents? }`. For `cash` and `externalTerminal` the payment succeeds at once; cash returns its change. For `tapToPay` it creates a `card_present` PaymentIntent and returns its client secret, which the Stripe Terminal SDK confirms on the device. |
| `POST /terminal/connection-token` | A connection token for the Stripe Terminal SDK. |
| `GET /events/{eventId}/terminal` | The event's Stripe Location id, plus whether Tap to Pay is enabled for this build and platform. |
| `POST …/{orderId}/refunds` (manager) | `{ lineIds[] }` or `{ amountCents }`, plus a `reason`. Refunded by the original method: a phone payment through its provider, so `route` is `stripe`, `paycomet`, `redsys`, `cashBox` or `externalTerminal`. |
| `GET /events/{eventId}/cash-boxes` · `POST …/{boxId}/float` · `POST …/{boxId}/count` (manager) | The cash boxes · set a box's starting float · record its count. |
| `GET /events/{eventId}/unmatched-payments` · `POST …/{paymentId}/attach` (manager) | Card payments taken in Stripe's own Terminal app whose note didn't match an order · attach one to an order. |

### Reports and admin

| Method and path | What it does |
|---|---|
| `GET /events/{eventId}/metrics` | Live figures. Money figures go to managers and admins only. |
| `GET /events/{eventId}/report` · `/report.csv` · `POST /events/{eventId}/sheet/sync` | The event report · its CSV · update the Google Sheet now. |
| `/members` · `/invitations` | Admin, or a manager for invitations to their own event. |
| `/api-clients` · `/api-clients/{clientId}/webhook-endpoints` · `POST …/rotate-keys` | API clients, their webhook endpoints, and key rotation. Admin only. |
| `GET /audit?eventId=&memberId=` | The audit log. Admin only. |

### Live channel for members
- `GET /events/{eventId}/live` upgrades to a WebSocket.
- It sends a snapshot, then deltas, each carrying the event log's `seq`. A client that sees a gap in `seq` reconnects for a fresh snapshot.
- An order's delta carries `change`: the entry's type, who did it, and the lines the command touched (`lineIds`).
- Changes go through REST. The socket only carries them out.

## Internal
- `POST /stripe/webhook`: Stripe's events, verified with `constructEventAsync`. It handles:
  - payment intents succeeding, failing or being cancelled;
  - refunds;
  - payments from Stripe's Terminal app, matched by the order number in `x_terminal_standalone_note`.
- `POST /paycomet/notifications`: PAYCOMET's notifications, a form POST checked by its `NotificationHash`. It records authorizations (OK or KO), refunds and chargebacks, with the Idempotency-Key `paycomet:{Order}:{TransactionType}:{BankDateTime}`, and answers 200 quickly. A source IP outside PAYCOMET's list is logged.
- `GET /paycomet/return/{ref}?r=ok|ko`: where PAYCOMET's page sends the customer (`urlOk`, `urlKo`). It asks PAYCOMET for the payment's state, then redirects (302) with `payment=ok|ko&orderId=…` (step 4 above).
- `GET /redsys/pay/{ref}`: comandes' page that posts a Redsys try's signed form to Redsys, once (above).
- `POST /redsys/notifications`: Redsys's notifications, a form POST checked by its signature (`HMAC_SHA512_V2`, or `HMAC_SHA256_V1`). It records payments (`Ds_Response` 0000–0099 paid, anything else refused) and refunds, with the Idempotency-Key `redsys:{order}:{type}:{response}:{authorisation}:{amount}:{date hour}`, and answers 200 quickly.
- `GET /redsys/return/{ref}/{ok|ko|back}`: where Redsys's page sends the customer (`UrlOK`, `UrlKO`). It reads the signed fields or asks Redsys, then redirects (302) with `payment=ok|ko&orderId=…`.
- `POST /redsys/check/{ref}`: where the customer's bank posts its answer after checking a card typed in our form (`cres`). It ends the payment with Redsys, once, then redirects (303) with `payment=ok|ko&orderId=…`.
- `POST /redsys/fake/realizarPago` (and `…/result`): the local fake's page, a 404 everywhere else.
- They all sit next to the Stripe webhook, outside the oRPC contract, so they aren't in `openapi.json`.
- `GET /health`.
- `GET /openapi.json`, plus the docs at `/docs`.
