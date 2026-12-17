# The Comandes API

Comandes takes orders and payments at Barrakudes' events. Its API is REST with JSON under `/v1`, described by OpenAPI 3.1. Any app can use it to let customers order and pay from their phones: the quina player app is the first. These pages are for people building such an app.

- [quickstart.md](quickstart.md): a customer orders, pays (with Stripe, or on the bank's page: Redsys's or PAYCOMET's) and follows the order, step by step.
- [streams.md](streams.md): live updates over SSE, and the member WebSocket.
- [webhooks.md](webhooks.md): signed webhooks for your server.
- **The reference:** `/v1/docs` on any server, built from `/v1/openapi.json`. The same file is in this repo at [`packages/contract/openapi.json`](../../packages/contract/openapi.json), and [`openapi-3.2.json`](../../packages/contract/openapi-3.2.json) adds the SSE event schemas.
- **The source of truth:** the Zod schemas in [`packages/contract/src`](../../packages/contract/src). Field names here are copied from them.
- **A typed client:** [`@comandes/client`](../../packages/client/README.md), for browsers, React Native, Workers and Node.

Words follow [GLOSSARY.md](../../GLOSSARY.md): an **event** is one night (the Quina Musical), a **member** is someone from the association, a **customer** has no account.

## Servers

| | Base URL | Stripe | Redsys | PAYCOMET |
|---|---|---|---|---|
| Production | `https://comandes.barrakudesbegur.org/v1` | live | the live terminal, once Sabadell's is set up | the production terminal |
| Staging | `https://comandes-staging.barrakudesbegur.org/v1` | test mode | a test terminal on sis-t (`redsys.livemode: false`) | the sandbox terminal (`paycomet.livemode: false`) |
| Local | `http://localhost:8787/v1` (`npm run dev -w @comandes/api`) | test mode, or off | the local fake page, Redsys's public test page, or off | the API's local fake PAYCOMET page, or off |

`GET /v1/health` answers `{ "status": "ok", "version": "…" }`.

## Getting access

An admin creates an **API client** for your app in the member app's admin section («Clients de l'API»). It has:

- a **publishable key** (`cpk_…`), not secret, which your app sends on every request;
- the **allowed origins** your web app runs on (CORS, and the publishable key works only from them). A `returnUrl` from the bank's page must be on one of them too;
- for a server, a **secret key** (`csk_…`), shown once, and **scopes** that say what it may do;
- a **proof key** (`cpr_…`), shown once, with which your server checks which customer a phone is;
- optionally, **webhook endpoints**, each with a signing secret (`whsec_…`), shown once.

An admin can rotate the publishable, secret and proof keys. The old ones stop working at once.

To ask for one, open an issue on the repository.

## Authentication

| Credential | How it's sent | Who uses it | What it reaches |
|---|---|---|---|
| Publishable key `cpk_…` | `Comandes-Client: cpk_…` | Every request from a customer-facing app | The event's public info, menu, tables and public stream. Placing an order without a token creates a customer. CORS and rate limits apply to it. |
| Customer token `ct_…` | `Authorization: Bearer ct_…`, plus `Comandes-Client` | A customer's phone | That customer's orders at that one event, and their stream. |
| Secret key `csk_…` | `Authorization: Bearer csk_…` | Your server, never an app | What its scopes allow (below), plus the event, menu and tables. |
| Pay token `ptk_…` | In the path (`/events/{eventId}/pay/{payToken}`), or `Authorization: Bearer ptk_…` for the stream | The pay page a member's pay QR opens | Paying what one order still owes. Nothing else. |
| Stream ticket `stk_…` | `?ticket=stk_…` | `EventSource`, which can't send headers | One stream, for 60 s. See [streams.md](streams.md). |
| Proof key `cpr_…` | Never sent: your server keeps it | Your server, never an app | Checks a phone's `customerProof` (below). |
| Member session `mat_…` / `rtk_…` | `Authorization: Bearer mat_…`, or an httpOnly cookie with `Comandes-CSRF: 1` | Comandes' own member app only | **Not for third parties.** Members sign in through Cloudflare Access (ADR 0005). |

**Customer tokens.** You get one from `POST /events/{eventId}/customers`, or in the `customer` field of the response to a first order placed without one. It's the only way back to the customer's orders: keep it on the phone (localStorage, plus a cookie copy), and never send it to another server, yours included. It's valid for one event.

**Secret key scopes** (`ApiClientScope`):

- `{ "kind": "menuEntries", "productIds": [...], "fields": ["prices", "availability", "soldOutOptionIds"], "eventIds"?: [...] }`: change those fields of the menu entries of those catalog products with `PATCH /events/{eventId}/menu/entries/{entryId}`. `prices` also covers `priceLabel` (ADR 0013). Scopes name products, not entries, so a key keeps working at the next event. Without `eventIds`, at every event.
- `{ "kind": "orders", "eventIds"?: [...] }`: read orders with `GET /events/{eventId}/orders/{orderId}` and `GET /events/{eventId}/orders?updatedSince=…`, to catch up on missed webhooks.

Every value in a menu entry patch is absolute, so sending the same one twice is harmless (ADR 0004):

```sh
curl -X PATCH "$API/events/$EVENT_ID/menu/entries/$ENTRY_ID" \
  -H "Authorization: Bearer $COMANDES_SECRET_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"availability":{"kind":"unavailable","reason":"Durant la quina"}}'
```

To stop an entry for **customers only**, while members keep selling it, add `"audience": "customers"`: a customer's order for it fails with `unavailable` and the reason, a member's goes through, and its stock doesn't change. quina's cloud does this to the cards during a round, in the same PATCH as their prices and label. `{"kind":"available"}` puts it back on sale to everyone.

```sh
curl -X PATCH "$API/events/$EVENT_ID/menu/entries/$ENTRY_ID" \
  -H "Authorization: Bearer $COMANDES_SECRET_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"prices":{"variants":[{"variantId":"'$VARIANT_ID'","priceCents":450}]},"priceLabel":"Des de la Quina 3","availability":{"kind":"unavailable","reason":"Durant la quina","audience":"customers"}}'
```

A price can carry a **price label** saying why it costs this now (ADR 0013). Send it with the price: the whole PATCH is one change and one `menu.entry_updated`, so nobody sees the new price with the old label. `null` takes it off.

```sh
curl -X PATCH "$API/events/$EVENT_ID/menu/entries/$ENTRY_ID" \
  -H "Authorization: Bearer $COMANDES_SECRET_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"prices":{"variants":[{"variantId":"'$VARIANT_ID'","priceCents":450}]},"priceLabel":"Des de la Quina 3","availability":{"kind":"available"}}'
```

### Which customer is this? Customer proofs

Your server may need to know which customer a phone is: to push "your order is ready" when the `order.ready` webhook names a `customerId`, say. The phone must not send it the token, so it sends a **customer proof** instead.

1. Every issued customer comes with `customerId` and `customerProof` (from `POST /events/{eventId}/customers`, or an order's `customer`). `GET /events/{eventId}/customers/me`, with the customer token, answers `{ customerId, customerProof }` again.
2. The phone sends `customerId` and `customerProof` to your server, with the `eventId`.
3. Your server checks them with its proof key:

```ts
import { verifyCustomerProof } from '@comandes/client';

const ok = await verifyCustomerProof(env.COMANDES_PROOF_KEY, eventId, customerId, customerProof);
```

The proof is `base64url(HMAC-SHA256(proofKey, "<eventId>.<customerId>"))`, without `=` padding, keyed with the UTF-8 bytes of the whole `cpr_…` key of the app whose `Comandes-Client` made the request. So any language can check it: compare in constant time. A proof is good only for that event and customer, and never expires. Rotating the proof key changes every proof: phones then get the new one from `GET /events/{eventId}/customers/me`.

## Conventions

- JSON, with camelCase names. Send `Content-Type: application/json` with every body.
- **Money** is an integer number of euro cents, VAT included: `750` is €7.50 (`priceCents`, `amountCents`, `totalCents`).
- **Ids** are prefixed ULIDs (`evt_…`, `ord_…`, `ent_…`, `var_…`, `opt_…`, `cus_…`). Treat them as opaque. **Table ids** are the exception: 5 lowercase Crockford base32 characters (`k7m2q`), printed in table QR links and kept when a venue map is copied to a later event.
- **Times** are ISO 8601 in UTC. Events are in `Europe/Madrid`.
- **Absent, never null.** A field with no value is left out of responses. Only `PATCH` bodies use `null`, to clear a field.
- **Unions** say which shape they are with `kind` (or `type`, `method`, `code`).

## Headers

| Request header | When |
|---|---|
| `Comandes-Client: cpk_…` | Every request from a customer-facing app. |
| `Authorization: Bearer …` | A customer token, a secret key or a pay token, as above. |
| `Idempotency-Key: "<uuid>"` | Every POST that creates something; honoured on every POST, PUT, PATCH and DELETE. |
| `If-Match: "<version>"` | Writes that depend on what you read (cancelling an order, for example). |
| `Last-Event-ID: <seq>` | Resuming an SSE stream. |
| `Comandes-Request-Id: req_…` | Optional: your own request id, if it's a valid one. |

| Response header | What |
|---|---|
| `Comandes-Request-Id` | On every response. Quote it when you report a problem. Problems also carry it as `requestId`. |
| `Retry-After` | On 429, on 503, and on 409 `idempotencyKeyInUse`. In seconds. |
| `ETag` | Where a resource is saved whole (the venue map). |

## Idempotency

`Idempotency-Key` follows the IETF draft (`draft-ietf-httpapi-idempotency-key-header`). It's a Structured Field string, so quoted: `Idempotency-Key: "8e03978e-40d5-43e8-bc93-6894a57f9324"` (a bare value works too). It must be 16–128 characters of letters, digits and `_ . ~ : -`.

- It's **required** on the POSTs that create something: placing an order (`POST /events/{eventId}/orders`), `…/online-payment`, `…/payment-redirect`, payments, refunds and approvals. Without it they answer `idempotencyKeyMissing` (400).
- It's **honoured** on every POST, PUT, PATCH and DELETE.
- Use a **fresh UUID per action**, and send the **same key** when you retry that action. A retry with the same key and the same body gets the first answer again, and nothing happens twice.
- Keys are kept **24 h**, scoped to the caller (a customer token, an API client).
- The same key with a different body gets `idempotencyKeyReused` (422). A key whose first request is still running gets `idempotencyKeyInUse` (409) with `Retry-After: 1`: wait, and retry with the same key.
- Only successes are kept. A refusal (`soldOut`, say) doesn't use the key up: a retry runs again.

A request that timed out may still have happened. Retry it with the same key and you get its answer. That's what lets an app queue an order through a brief drop and send it later (ADR 0007).

## Concurrency: If-Match

Orders, the venue map and a few other resources carry a `version` that goes up by one on every change. Writes that depend on what you read send it back as an entity tag: `If-Match: "3"` (a bare `3` works too).

- A stale version gets `versionConflict` (412) with `currentVersion`. Fetch the resource again, check the change still makes sense, and retry.
- A missing header where it's required gets `preconditionRequired` (428).
- Customer apps need it for one call: `POST /events/{eventId}/orders/{orderId}/cancel`.

## Errors

Errors are `application/problem+json` (RFC 9457). Switch on `code`: several codes share a status.

```json
{
  "type": "https://comandes.barrakudesbegur.org/problems/sold-out",
  "title": "Sold out",
  "status": 409,
  "instance": "/v1/events/evt_01mawhdag10000000000000001/orders",
  "requestId": "req_01mawhdag13m00000000000001",
  "code": "soldOut",
  "menuEntryId": "ent_01mawhdag11g00000000000001",
  "remaining": 1,
  "requested": 2
}
```

`type` is `https://comandes.barrakudesbegur.org/problems/<code in kebab-case>`. `detail` is there when there's more to say. The extra fields a code needs sit next to the others.

| `code` | Status | What to do | Extra fields |
|---|---|---|---|
| `validation` | 400 | Fix the request. | `issues[]`: `{ path, message }` |
| `unauthorized` | 401 | Check the keys and the token. | |
| `forbidden` | 403 | This credential can't do that (a scope, an origin). | `action?` |
| `notFound` | 404 | Also for another customer's order. | |
| `versionConflict` | 412 | Fetch again, then retry. | `currentVersion` |
| `preconditionRequired` | 428 | Send `If-Match`. | |
| `idempotencyKeyMissing` | 400 | Send `Idempotency-Key`. | |
| `idempotencyKeyReused` | 422 | A new action needs a new key. | |
| `idempotencyKeyInUse` | 409 | Retry with the same key after `Retry-After`. | `retryAfterSeconds?` |
| `rateLimited` | 429 | Wait `Retry-After`. | `retryAfterSeconds` |
| `eventNotOpen` | 409 | Ordering happens only while the event is `open`. | `eventStatus` |
| `orderingPaused` | 409 | Customer ordering is paused. Show `customerOrdering.message`. | |
| `customerBlocked` | 403 | This customer can't order. | |
| `unpaidLimitReached` | 409 | Offer paying now instead. | `maxOpenOrders`, `maxTotalCents`, `openOrders`, `openTotalCents` |
| `soldOut` | 409 | Show how many are left. | `menuEntryId`, `remaining`, `requested` |
| `optionSoldOut` | 409 | That option is sold out. | `menuEntryId`, `optionId` |
| `unavailable` | 409 | Not on sale right now. | `menuEntryId`, `reason?` |
| `priceChanged` | 409 | Show the new total, or the lines' new labels, and ask again. | `totalCents`, `expectedTotalCents`, `lines?` (`lineIndex`, `menuEntryId`, `unitPriceCents`, `priceLabel?`) |
| `invalidSelection` | 422 | A pick doesn't fit the entry. | `issue`, `lineIndex?`, `menuEntryId?`, `optionGroupId?`, `min?`, `max?` |
| `unknownTable` | 422 | The table isn't at this event. | `tableId` |
| `amountTooLow` | 422 | Under the minimum for paying on the phone (€0.50): offer paying at handover. | `minimumCents` |
| `invalidTransition` | 409 | The order can't do that now (cancel once ready, say). | `orderStatus`, `command`, `orderId?`, `lineId?` |
| `cancelNeedsBar` | 409 | Part was paid at the bar: the customer asks there. | `orderId?` |
| `paymentProviderChanged` | 409 | You asked for a bank's page (PAYCOMET or Redsys), but this one pays with `provider` (Stripe): a manager switched the event (`switched`: read it again), or the bank can't start payments now (`unavailable`). Nothing was created. Pay with Stripe at once. | `provider`, `reason` |
| `paymentProviderUnavailable` | 503 | No payment provider can take it now. Retry later. | `retryAfterSeconds?` |
| `featureDisabled` | 503 | That feature is off (`onlinePayments`, `webPush`…). Don't retry. | `feature` |
| `internal` | 500 | Our fault. Retry, then report the `requestId`. | |

Member operations add `approvalRequired`, `pinIncorrect`, `pinLocked`, `pinNotSet`, `amountTooHigh`, `refundTooHigh`, `paymentFailed` and `conflict`. `Problem` in the OpenAPI file lists them all.

## Paying on the customer's phone

Each event has an **online provider**, chosen by its managers and switched at any moment; without a choice it's Redsys where Redsys is set up (ADR 0015, 0017). `GET /events/{eventId}` says which to use:

| The event has | Pay with | How |
|---|---|---|
| `redsys` | Redsys's page (card, Bizum; Apple Pay and Google Pay once the bank switches them on) | Place the order with `paymentProvider: "redsys"` and a `returnUrl`, send the customer to `redirect.url`, and read `payment=ok\|ko` when they come back ([quickstart.md](quickstart.md#7b-pay-on-the-banks-page)) |
| `paycomet` | PAYCOMET's page. **Dropped on 17 Dec 2026: no event has it, so don't build for it** | The same, with `paymentProvider: "paycomet"` |
| only `stripe` | Stripe.js in your page | `payment.clientSecret` ([quickstart.md](quickstart.md#7a-pay-with-stripe)) |
| neither | nothing on the phone | Offer only paying at handover |

- **The routes:** `POST /events/{eventId}/orders` (`paymentProvider`, `returnUrl`; the answer has `payment` for Stripe or `redirect` for a bank), `POST /events/{eventId}/orders/{orderId}/online-payment` (Stripe, an order you already have) and `POST /events/{eventId}/orders/{orderId}/payment-redirect` (a bank, another try; on Redsys each call makes a new try).
- **Stripe keeps working** whatever the event's provider: an order placed without `paymentProvider` pays with Stripe, so an app that never asks for a bank is unaffected. Keep Stripe's flow even if you move to a bank: it's the fallback.
- **The fallback:** `paymentProviderChanged` (409) means pay that one with Stripe, now. Nothing was created.
- **A payment's provider** is on the order: `payments[].provider` (absent means `stripe`), and the bank's reference, `paycometOrder` or `redsysOrder`. A refund's `route` can be `paycomet` or `redsys`. Read these enums leniently: comandes may add values.
- **Webhooks don't change:** `order.placed` and `order.payment_updated` come the same way whichever provider took the money.
- `POST /v1/paycomet/notifications`, `GET /v1/paycomet/return/{ref}` and Redsys's `/v1/redsys/…` routes are the banks', not yours: they aren't in the reference.

## Pagination

Lists take `?cursor=…&limit=…` (`limit` 1–200, 50 by default) and answer `{ "items": [...], "nextCursor": "…" }`. `nextCursor` is absent on the last page. Pass it back as `cursor` for the next one.

## Rate limits

Limits are counted per Cloudflare location, over 60 s. They're a ceiling against floods, not an exact quota.

| What | Limit |
|---|---|
| Any request, per IP | 3000 a minute |
| Requests per customer token | 120 a minute |
| Requests per secret key | 600 a minute |
| New orders per customer token | 5 a minute |
| New orders from customers, per IP | 300 a minute |
| New customers, per IP | 120 a minute |

The per-IP ceilings are high on purpose: at an event, hundreds of phones share a few carrier IPs. Over a limit you get `rateLimited` (429) with `Retry-After`. The figures may change. Read `Retry-After` rather than hard-coding them.

## CORS

- A browser app may call the API from the origins its API client lists. Its publishable key is refused from any other origin (`forbidden`).
- Preflights answer `Access-Control-Max-Age: 86400`, because `Comandes-Client` and `Authorization` make every call preflighted. Browsers cap that at their own limit.
- Allowed request headers include `Authorization`, `Content-Type`, `Comandes-Client`, `Comandes-Request-Id`, `Idempotency-Key`, `If-Match`, `Last-Event-ID`. Exposed response headers: `Comandes-Request-Id`, `Retry-After`, `ETag`, `Location`.
- No credentials (cookies) for third-party origins: send tokens in `Authorization`.
- `http://localhost` works for development when it's on your client's list, and on a local server always.
- Servers and native apps send no `Origin`, so CORS doesn't apply to them.

## Versions and the freeze

- Everything is under `/v1`. Within `/v1`, changes **only add things**: new operations, new optional fields, new enum values, new union members, new problem codes, new webhook and stream types.
- CI runs [oasdiff](https://github.com/oasdiff/oasdiff) on every pull request, comparing `openapi.json` with the version on `main`. **From Mon 14 Dec 2026**, the API is frozen: a breaking change fails CI and can't be merged. Before that date, oasdiff only comments on the pull request, so check the reference again if you build before then.

## Reading leniently

Because `/v1` grows, your app must not break on something new. On a phone, an app may be months older than the API.

- **Ignore fields you don't know.**
- **Expect enum values you don't know.** An order `status`, a `paymentState`, an `availability.kind`, a problem `code`: keep a default branch that shows something sensible ("update the app", or the plain order) instead of throwing.
- **Expect union members you don't know** (a new `handover.kind`), and stream and webhook `type`s you don't know: skip them. For a webhook, still answer 2xx, or it's retried for a day.
- **Don't validate responses strictly** in production. Validate in your tests.

`@comandes/client` does all of this by default: an unknown enum value comes through as the string, an unknown union member as `{ kind: 'unknown', raw }`, and mismatches go to `onValidationIssue` instead of throwing. See [its README](../../packages/client/README.md#when-the-api-is-newer-than-the-app).
