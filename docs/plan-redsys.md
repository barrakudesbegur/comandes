# Redsys for online payments, the default, with PAYCOMET and Stripe kept: the plan

Decided by the user on 7 Dec 2026, after Banco Sabadell said it can set up a TPV Virtual on Redsys for the association. Approved by the lead on 9 Dec, and built the same day (R0–R4; what differs from this plan is under «Built, 9 Dec» at the end). The research is in `docs/research/2026-12-07-redsys-sabadell.md`, and the decision in ADR 0017, which amends ADR 0015.

PAYCOMET's plan (`docs/plan-paycomet.md`) is the model, and everything it built stays. Nothing changes in person: Tap to Pay, Stripe's Terminal app, cash and the Datàfon stay as they are.

The links in brackets point to the source of each Redsys-specific claim. They're listed under References at the end.

## What we're building

- **A third provider for paying on the customer's own phone: Redsys**, through Sabadell's «TPV Virtual Redsys».
  - «Pagar ara» places the order and sends the customer to Redsys's page. There they pay by card or Bizum, and by Apple Pay and Google Pay once the bank switches them on [apple-pay] [google-pay].
  - They come back to their order, which already updates live.
  - It's PAYCOMET's flow, with one more hop: comandes' own short page posts the signed form to Redsys, because Redsys's page can only be opened by a form POST [params: SIS0114].
- **Redsys is the default.** An event without a manager's choice pays on Redsys wherever Redsys is set up, and with Stripe where it isn't, as today.
  - A choice a manager made stays.
  - Until Redsys's secrets exist in an environment, nothing changes there.
  - A Redsys setup that's missing or broken never stops «Pagar ara»: the event pays with Stripe.
- **PAYCOMET and Stripe stay.** A manager can still pick either in «Eines de responsable» › «Pagaments en línia», where Redsys is listed first. Stripe is still the fallback, and still the only provider for Tap to Pay.
- **The pay QR** pays on Redsys too, while the event does.
- **quina** gets the same API. Its «Pagar ara» moves to Redsys with a new provider value and nothing else: the redirect, the return and the retry are PAYCOMET's (quina's P6).
- **Not in this plan:**
  - Redsys inSite (card fields in our page);
  - our own Apple Pay or Google Pay buttons;
  - PayGold links;
  - Bizum request-to-pay in person.

## The flow in detail

1. Cart › «Pagar ara» › «Pagar 12,50 €». Under it: «Targeta o Bizum, a la pàgina segura del Banc Sabadell.» It names Apple Pay and Google Pay once they show on the live page (Customer app, below).
2. **Placing the order.**
   - The app places it with `paymentProvider: 'redsys'`.
   - The room records a new try:
     - our URL key (`ref`);
     - a new Redsys order number (`Ds_Merchant_Order`);
     - the amount;
     - where to come back to.

     No call goes to Redsys: the signed form is the request.
   - The answer carries `redirect.url` = `https://<api>/v1/redsys/pay/{ref}`, and the app goes there (`location.assign`).
   - The order is `awaitingPayment` and holds its stock, as with Stripe and PAYCOMET.
3. **comandes' page posts the form.**
   - `/v1/redsys/pay/{ref}` signs the form (`Ds_SignatureVersion`, `Ds_MerchantParameters`, `Ds_Signature`) and posts it to `realizarPago` at once [authorisation].
   - For that instant the customer sees what the cart's busy state already showed: the lock, «Obrint la pàgina del banc…» and the amount.
   - The page works once. Opened again (Back from Redsys's page, a reload), it sends the customer back to their order instead, because Redsys refuses an order number twice [params: SIS0051] [redirection manual p.20].
4. **Redsys notifies us** (`POST /v1/redsys/notifications`, a form POST with the same three fields, signed) [redirection manual p.15].
   - The room records the payment as succeeded or failed. That's the source of truth.
   - Refused payments are notified too [authorisation].
5. **The customer comes back.**
   - Redsys sends the customer to `/v1/redsys/return/{ref}/ok` or `/ko` (`UrlOK`, `UrlKO`).
   - With «Enviar parámetros en las URLs» on, that GET carries the same signed fields as the notification [redirection manual p.17]. The API checks them and hands a final state to the room at once.
   - Without them, the API asks Redsys's query service (Consulta SOAP) for up to 2 seconds [consulta].
   - Then it redirects (302) to the order page, or to the pay page for a pay QR, with `?payment=ok|ko&orderId=…`.
   - The order page is PAYCOMET's:
     - «Confirmant el pagament…» until the stream says it's paid;
     - after 60 s, «Encara no ens ha arribat…»;
     - on `ko`, «No s'ha pogut pagar» and «Tornar-ho a provar».
6. **A notification that never comes.** The room asks the query service about each Redsys try it hasn't heard about, at about 30 s, 2, 5, 15 and 30 minutes.
   - An unpaid order still expires at 15 minutes.
   - A success on a superseded try, or after the order expired, still counts. Whatever goes beyond what the order owes is refunded as `overpaid` through the outbox, as for PAYCOMET.
7. **A refund** (a manager, or `overpaid`) goes back through Redsys's REST API (`trataPeticionREST`, type 3), whole or in part [refund].
   - Redsys has no idempotency key, and refunds a repeated request a second time after about 10 s [research › Refunds].
   - So the outbox records that it's trying before the first call, and asks the query service before any retry (PAYCOMET's `paycometTried` pattern).

## Contract (`packages/contract`): additive only

quina pins commits. It gets this exact shape before the API deploys, and runs its contract test against it, then gets the openapi diff after staging (memory: quina coordination). The API freezes for breaking changes on 14 Dec. None of this breaks anything, but it lands before then all the same.

### `packages/domain`

- **`enums.ts`:**
  - `PAYMENT_PROVIDERS = ['stripe', 'paycomet', 'redsys']`;
  - `REFUND_ROUTES = ['stripe', 'paycomet', 'redsys', 'cashBox', 'externalTerminal']`;
  - new `PAGE_PROVIDERS = ['paycomet', 'redsys']` and `type PageProvider`: the providers paid on their own page through `PaymentRedirect`.
- **`payment.ts`:**
  - `isPageProvider(provider)`.
  - `onlineProviderFor(chosen, available)`, the default rule (ADR 0017): `chosen ?? (available.includes('redsys') ? 'redsys' : 'stripe')`.
  - `refundRouteFor('customerPhone', 'redsys')` already gives `'redsys'`.
  - `ONLINE_MINIMUM_CENTS` (0,50 €) applies to all three providers. Redsys documents no minimum [research › Language, currency, amounts].
- **Unit tests** for all of it.

### The schemas, field by field

1. **`PaymentProvider`** gains `redsys` (through `PAYMENT_PROVIDERS`). Its description adds: «`redsys`: Redsys, Banco Sabadell's TPV Virtual Redsys, on its own page, reached through `PaymentRedirect.url`. Card and Bizum, plus Apple Pay and Google Pay where the bank switches them on. The default where it's set up (ADR 0017).»
2. **`Payment`**, the `customerPhone` member, gains `redsysOrder?: string`: «Redsys's order number for it (`Ds_Merchant_Order`), to find it in Redsys's admin module.» It's PAYCOMET's `paycometOrder` again.
3. **`Refund.route`** gains `redsys` (through `REFUND_ROUTES`): «`redsys`: refunded through Redsys.»
4. **New component `RedsysPublic`**, `{ livemode: boolean }`, shaped like `PaycometPublic`.
   - It goes on the public event's shape as **`redsys?: RedsysPublic`**: «Present while this event's customers pay on Redsys's page. Then «Pagar ara» places the order with `paymentProvider: "redsys"` and sends the customer to `redirect.url`. It comes and goes when a manager switches provider (`event.updated`), and is never there with `paycomet`: read it at each «Pagar ara».»
   - Like `paycomet`, it's set only on the public view.
5. **`PaymentRedirect`:**
   - `provider` is «`paycomet` or `redsys`».
   - `url` says: «The bank's payment page; for Redsys, comandes' own page, which posts the signed form to Redsys's page at once. Send the customer there in the same tab (`location.assign`), not in a frame.»
   - The shape doesn't change.
6. **Descriptions only, naming both banks:**
   - `OrderCreateInput.paymentProvider`: «`paycomet` or `redsys` while the event has that block»;
   - `OrderCreateInput.returnUrl` and `ReturnUrl`;
   - `OrderCreated.redirect`;
   - `getEvent`.
7. **`createPaymentRedirect` and `createPayLinkRedirect`:**
   - Summary: «Pay on the bank's page».
   - Description: «while the event has `paycomet` or `redsys`, a try on that one. A PAYCOMET try for the same amount that hasn't expired is reused. A Redsys try never is: Redsys refuses an order number twice, so each call makes a new one and supersedes the last. Call it when the customer taps.»
   - The routes, bodies and answers don't change.
8. **`paymentProviderChanged.provider` is pinned to its current values.** It becomes `z.enum(['stripe', 'paycomet'])` instead of `z.enum(PAYMENT_PROVIDERS)`, so the problem's schema doesn't widen. It's still always `stripe`.
   - `reason`'s description: «`unavailable`: the bank's page (PAYCOMET or Redsys) can't start payments right now.»
9. **`OnlinePayments`** (the members' `Event`):
   - `provider`: «the manager's choice; without one, `redsys` where it's set up, else `stripe`»;
   - `available`: «the providers set up and working here».
10. **`EventPatch.onlinePaymentProvider`:** `redsys` is accepted. One not set up gets `featureDisabled` with `feature: 'redsys'`. `feature` is already free text.
11. **Metrics** (`Figures.income.byMethod[].provider`, `Report.byMethod[].provider`): the description adds «Redsys's admin module».

No route is added or changed. Redsys's own routes (the page, the notification, the return, the local fake) are raw Worker routes outside the contract, like PAYCOMET's and Stripe's webhook.

### What quina sees

From quina (via the lead):
- its copy of our schemas has open enums for what comandes may extend (`Refund.route` reads an unknown value as `unknown`);
- it doesn't copy `Payment.provider`, and drops it when reading;
- `PaymentProvider` and `PaymentRedirect.provider` appear only in `createPaymentRedirect`, which it doesn't call yet;
- a new value in a closed field of a stream message makes its stream reconnect.

| Where quina reads it | Field | Change | How quina's copy treats it |
|---|---|---|---|
| Customer stream: `snapshot.orders[]` and `order.*`'s `order`. Also `GET …/orders/{orderId}` and `createOrder`'s `order` | `Order.payments[]` (`customerPhone`) `.provider` | new value `redsys` | Not copied: dropped |
| Same | `Order.payments[]` (`customerPhone`) `.redsysOrder` | new optional field | Not copied: dropped, as it drops `provider`. Its contract test confirms its objects strip unknown keys |
| Same | `Order.refunds[].route` | new value `redsys` | Open enum: reads `unknown` |
| `GET /events/{eventId}` | `PublicEvent.redsys` | new optional object | Not copied: dropped |
| `createOrder`'s `redirect`, `createPaymentRedirect` | `PaymentRedirect.provider` | new value `redsys` | Sent only when the client asked for a bank's page. quina doesn't yet (P6) |
| `paymentProviderChanged` | `provider` | **none**: pinned, still `stripe` | — |
| Public stream | `EventState` | none | — |
| Webhooks | `OrderSummary` | none: it has no payments | — |

- **The stream messages that change** are the customer stream's, all inside `Order`: `payments[].provider`, `payments[].redsysOrder` and `refunds[].route`. quina treats all three as open or ignored.
- **No closed field gains a value.** `PaymentMethod`, `PaymentStatus`, `RefundStatus`, `OrderStatus` and the stream's `type` don't change.
- **None of these values goes out** until an event pays on Redsys, which needs Redsys's secrets in that environment. They're set on staging only after quina says its copy is updated (Milestones).
- **quina's P6, for Redsys, is one line more than for PAYCOMET:** when `event.redsys` is present, place the order with `paymentProvider: 'redsys'`. The `returnUrl`, `redirect.url`, `payment=ok|ko&orderId`, `createPaymentRedirect` for another try, and the Stripe fallback are all the same. «a la pàgina segura del Banc Sabadell» fits both banks.
- **API clients' own default stays `stripe`**, as ADR 0015 decided. «Redsys is the default» is about the event's provider, which customer apps read from the public event. It isn't about a request that names no provider.

### `packages/client` and `openapi.json`

- **No new methods:** no route changes.
- **README:** «Paying on PAYCOMET's page» becomes «Paying on the bank's page». The provider is `event.redsys ? 'redsys' : 'paycomet'`, and the rest is unchanged.
- **`openapi.json` rebuilt** (`npm run build -w @comandes/contract`), and the diff checked with oasdiff. Expected:
  - `redsys` added to `PaymentProvider` and to `Refund.route`;
  - `RedsysPublic` added;
  - optional `redsys` on `PublicEvent` and `Event`;
  - optional `redsysOrder` on `Payment`;
  - descriptions.
  - Nothing removed or narrowed. The problem's `provider` is unchanged.

## API (`apps/api`)

### Config and secrets (`src/env.ts`, `wrangler.jsonc`)

- **Secrets: all three, or Redsys is off.**
  - `REDSYS_MERCHANT_CODE`: the FUC, `^\d{9}$` [params]. It identifies the account, and the repo is public.
  - `REDSYS_TERMINAL`: `^\d{1,3}$`, sent as given (`1` or `001`) [params].
  - `REDSYS_SECRET_KEY`: 32 Base64 characters that decode to 24 bytes, as Redsys's keys and its public test key do [test-env].
- **Vars** (plain, per environment):
  - `REDSYS_LIVEMODE`: `'true' | 'false'`, default `false`. It picks the hosts: `sis.redsys.es` or `sis-t.redsys.es:25443` [authorisation] [refund] [consulta]. Clients get it as `redsys.livemode`.
  - `REDSYS_SIGNATURE_VERSION`: `HMAC_SHA512_V2` (the default) or `HMAC_SHA256_V1`, for the form and REST [sign] [rest manual, annex 2]. The query service always signs with `HMAC_SHA256_V1`, the only version it takes [consulta].
- **Malformed means off, with a log.** A missing part, a FUC that isn't 9 digits, or a key that doesn't decode to 24 bytes switches Redsys off. The log names the variable, never its value. It's PAYCOMET's rule.
- **The local fake:** `REDSYS_SECRET_KEY=fake`, only with `ENVIRONMENT=local` on a localhost origin.
- **`RedsysConfig`:** `{ merchantCode, terminal, secretKey, livemode, signatureVersion, fake, hosts: { form, rest, soap } }`.
- **Files to update:**
  - `wrangler.jsonc`: the vars at the top level, staging and production (`REDSYS_LIVEMODE` `false`, `false`, `true`), and the three secrets in `secrets.required`;
  - `npm run types`;
  - `.dev.vars.example`: `fake` by default, plus Redsys's public test terminal (`999008881`, `1`, `sq7HjrUOBfKmC576ILgskD5srU870gJ7`) commented out, with the comment «Redsys's public test terminal, from pagosonline.redsys.es › Tarjetas y entornos de prueba» [test-env];
  - `vitest.config.ts`: the same public test values as bindings, so the signature code runs on Redsys's own key. The calls are faked, as PAYCOMET's are.
- **Ports.** `fetch` to `sis-t.redsys.es:25443` works: our compatibility date (2026-11-30) has `allow_custom_ports`, and Redsys's hosts aren't behind Cloudflare [cf-ports] [research › Limits].

### Storage: migration `0012_redsys.sql`

```sql
CREATE TABLE redsys_refs (
  ref TEXT PRIMARY KEY,                 -- ours, in URLs: 'RDS' + 17 of [0-9A-Z], like paycomet_refs' refs
  redsys_order TEXT NOT NULL UNIQUE,    -- Ds_Merchant_Order: 4 digits + 8 of [0-9A-Z], new for every try
  event_id TEXT NOT NULL REFERENCES events (id),
  order_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  description TEXT NOT NULL,            -- what Redsys's page shows, plain characters
  return_url TEXT NOT NULL,             -- sealed (src/auth/sealed.ts): a pay link's carries its pay token
  expires_at TEXT NOT NULL,             -- the try's expiry; the page isn't served after it
  opened_at TEXT,                       -- when the page posted the form: it posts it once
  created_at TEXT NOT NULL
) WITHOUT ROWID;
```

- **Two keys, on purpose.**
  - Redsys's order number has at most 12 characters, the first 4 digits [params]. It's visible on Redsys's page and in its panel, and the notification names only it.
  - Our URLs use the longer random `ref`, about 88 bits like PAYCOMET's. Nobody who knows an order number can reach the return route of someone else's pay link, whose return URL carries the pay token.
- **Order numbers:** 4 random digits and 8 of `[0-9A-Z]` (about 2^54). A clash with an existing number hits `UNIQUE`, and the insert is tried once more with a new one.
- **The event's provider stays in `events.settings.onlinePaymentProvider`.** Absent now means «the default» (ADR 0017), not «Stripe». No data changes: no event has a choice stored (check below, Go-live › A).
- **The room's documents:**
  - `PaymentDoc` gains `redsysOrder`, and `payMethod` (`Ds_ProcessedPayMethod`, for the logs and the panel: 68 Bizum, 71 Google Pay, 72 Apple Pay [params]).
  - It reuses `provider: 'redsys'`, `redirectUrl`, `expiresAt`, `authCode`, `returnHash`, `returned` and `polls`.
  - `RefundDoc` gains `redsysTried` and `redsysNotified`.
  - `PaymentDoc.provider` and `RefundDoc.route` read through `PAYMENT_PROVIDERS` and `REFUND_ROUTES`, so they take the new values.

### Signing (`src/integrations/redsys/signature.ts`)

- **`HMAC_SHA512_V2`, with WebCrypto only.** The order is encrypted with AES-128-CBC (zero IV, PKCS#7 padding, which WebCrypto adds), keyed with the key's first 16 characters as text. The derived key is the Base64 **text** of that result. HMAC-SHA512 is taken over the `Ds_MerchantParameters` string, then encoded Base64URL with no padding [sign] [redirection manual §6.1] [php-v2].
  - `Ds_MerchantParameters` is the minified JSON, Base64URL with no padding [redirection manual p.9].
- **`HMAC_SHA256_V1`, with `node:crypto`.**
  - The key is Base64-decoded, and the order NUL-padded to a multiple of 8. `createCipheriv('des-ede3-cbc', key, zeroIv)` with `setAutoPadding(false)` derives the order's key. HMAC-SHA256 over the parameters follows, encoded as Base64 [rest manual, annex 2] [php-rest].
  - workerd's `node:crypto` has `des-ede3-cbc`: checked with `nodejs_compat` on workerd 1.20261127.1, byte for byte against Node's OpenSSL [cf-node-crypto].
  - Used for the query service, and for the form and REST if `REDSYS_SIGNATURE_VERSION` says so.
- **The query service's signature** is HMAC-SHA256, with the 3DES key from `Ds_Order`, over the whole `<Version Ds_Version="0.0">…</Version>` element. Encoded Base64 [consulta].
- **Verifying:**
  - Take the version the message names, and accept V1 or V2. Both need our key; this lets a version switch keep the tries already started.
  - Sign the parameters string as received, with the key from its `Ds_Order` [sign].
  - Compare in constant time, after normalising both sides to Base64URL with no padding.
  - V1 notifications are URL-safe with `=` kept [php-rest].
- **Decoding parameters:**
  - Accept either Base64 alphabet, with or without padding, then read the JSON.
  - Match key names regardless of case: `Ds_Order` or `DS_ORDER` [php-v2: ejemploRecepcionaPet.php].
  - URL-decode string values: `Ds_Date` comes as `10%2F12%2F2019` [authorisation].
  - Ignore fields we don't know: new `Ds_Control_…` fields come [params].
- **Tests: Redsys's published examples.** All four were checked by the lead on 7 Dec:
  - V2, order `1234567890`, parameters as printed → `Vjo02eSWq249IeZZp3R-ArFnGLhKY0OuzDDlx1BuVtZDC2yhczA7_11uZhsYzLZBCMFAz8u8uzGDX3AErHKmmw`, with derived key `RWt3/IPTzYRMXsQtkiGRKg==` [sign] [redirection manual p.11–13].
  - V2, order `00014338z744`, amount 249 → `DfXW23aJNwzzLH2IoV5c9YiRKOf4cUgTbd4XtDIxDM_P-XEr79S3cQy_GZUl6P2Sf-udXwRGI0_NoLJ3ChIJkg`. Copy the parameters from [authorisation].
  - V1, order `06080232580`, parameters as printed → `GmHwTovthyrztLs7D77GflclBzsANderHe3zFF6JiZQ=` [rest manual, annex 2].
  - The query service, order `5799L`, the manual's `Transaction` element → `1KoxTgTakbTprzJ2N/e9JJ8yw/C3QzeNafbUMCNGSFM=` [consulta §3.3.1].
  - Plus round trips: a notification we sign, in both versions and both alphabets, verifies; one byte changed doesn't.

### Redsys's calls (`src/integrations/redsys/`)

- **`client.ts`:**
  - **`rest(params)`:** `POST {hosts.rest}` (`/sis/rest/trataPeticionREST`) with JSON and `Content-Type: application/json`, and a 45 s timeout. Redsys's own is 30 s, and it advises 40–50 [rest manual p.51].
    - The answer is either signed (`Ds_SignatureVersion`, `Ds_MerchantParameters`, `Ds_Signature`), which we verify, or `{ "errorCode": "SIS0xxx" }`, with HTTP 200 either way [rest manual p.15].
    - Zod checks both shapes.
    - Failures throw `RedsysApiError { code, unclear }`: `unclear` for a timeout, a network failure or a 5xx.
  - **`monitor(order, { timeoutMs })`:** the query service's `Monitor` message, every operation on one order.
    - It's a SOAP 1.1 POST to `{hosts.soap}` (`/apl02/services/SerClsWSConsulta`), with `SOAPAction: consultaOperaciones` and the `<Messages>…</Messages>` text in `cadenaXML` [wsdl] [consulta].
    - It reads `consultaOperacionesReturn`, unescapes it, and checks its signature when there is one.
    - It reads each `<Response>` block with a small reader for flat elements, then Zod. No XML library, since Workers have no DOMParser.
    - It maps `XML0024` (no operations) to an empty list, `XML0023` (signature) to `rejected`, and `XML0041` (query not allowed) to `queryOff` [consulta].
- **`payments.ts`:**
  - `form(input)`: the signed form for one try. No network.
  - `status(order, options)`: `Monitor`, read as a state:
    - `succeeded` (a type 0 with `Ds_State` F and `Ds_Response` 0000–0099; an OK anywhere wins);
    - `failed` (finished with another code: the reason «Redsys: 0190»);
    - `pending` (S, P, A or W, or nothing);
    - plus `refundedCents` (type 3 with 0900) and the `authCode` [consulta] [params].
  - `refund({ order, amountCents })`: type 3 with the original order number and the refund's amount, `0900` meaning done [refund].
  - `probe()`: checks the key, the FUC and the terminal (below).
- **`fake.ts` and `fake-page.ts`:** the local fake (below).
- **`notification.ts`, `return.ts`, `pay-page.ts`:** the routes (below), mounted in `src/integrations/routes.ts` next to PAYCOMET's.

### The room: a provider-neutral core first, then Redsys

**Step one, with no change in behaviour.** Move the provider-neutral parts of `features/payments/paycomet.ts` into `features/payments/page.ts`:
- the provider check and the fallback;
- the try's expiry;
- the pending payment;
- `redirectView`;
- applying an OK or KO, where OK wins and a success for another amount is a `conflict`;
- matching a notified refund;
- the poll schedule.

Each provider passes a small spec: its name, where its order number sits on the payment, its audit prefix, and the note for a refund made in its panel.

PAYCOMET keeps its command (`payments.paycometUpdated`), its alarm task, its stored fields and every test, and the PAYCOMET tests stay green throughout. Then Redsys adds:

- **The provider check: `requirePageProvider(ctx, requested)`.**
  - The event's provider is `onlineProviderFor(event.onlinePaymentProvider, availableProviders(config))`.
  - A request for a page provider that isn't the event's gets `paymentProviderChanged` (`switched`).
  - A provider that isn't set up, or that the probe says is broken, gets `unavailable`.
  - Either way the problem says `stripe`, or it's `featureDisabled` when Stripe is off too. That's ADR 0015's rule.
- **A Redsys try (`prepare`)** makes the ref and the order number, and writes the D1 row: amount, description, sealed return URL, `expires_at` = the earlier of now + 15 min and the order's expiry.
  - Its `redirect.url` is `{publicOrigin}/v1/redsys/pay/{ref}`.
  - If the row can't be written, it's the fallback, as when PAYCOMET refuses.
  - **No reuse.** Every call makes a new try and supersedes the pending ones, which are cancelled locally. A replay of the same Idempotency-Key still answers the same try. A try is free (no network), and Redsys refuses an order number twice [redirection manual p.20], so a reused page could only fail.
- **`payments.redsysUpdated`** (as the system). Its kinds:
  - `authorization`: from the notification, or from the return's signed fields;
  - `refund`: if Redsys notifies one;
  - `returned`: with an outcome when it was final;
  - `polled`.

  Its fields are `{ orderId, paymentId, redsysOrder }`. The order number must be the payment's own, so nothing else can name our payment. It uses the core's rules:
  - OK wins: a refused card, then another card on the same page [cajamar §9.3];
  - KO only fails a pending try;
  - a success for another amount or currency is a `conflict`, logged and answered 200.
- **Polling: the `redsysPolls` alarm task** asks `status()` at about 30 s, 2, 5, 15 and 30 min after each try that hasn't succeeded. That includes cancelled and failed tries, since an OK after a KO wins. An empty list (`XML0024`, the page never posted) stays pending.
- **Pay links:**
  - `createPayLink` is allowed while Stripe or the event's page provider is set up.
  - `payLinkRedirect` keeps the pay token alive until the try's expiry plus 10 minutes, as for PAYCOMET.
- **Events.**
  - `onlinePaymentsView` gives `provider = onlineProviderFor(…)` and `available`, Redsys first.
  - `publicEventView` adds `redsys: { livemode }` while the event's provider is Redsys and Redsys is available.
  - The PATCH refuses `redsys` with `featureDisabled` while it's unavailable.
- **`gateway.ts`:**
  - `redsysGateway(env, config)` and `setRedsysGatewayForTests`;
  - `redsysAvailable(config)`: configured, and not marked broken by the probe;
  - `availableProviders` lists Redsys first.

### Checking the key: the probe

**Why.** Starting a Redsys payment calls nothing, so a wrong key, or a test key on production, would only show on Redsys's own error page. The customer would already be gone, and no notification comes for a bad request [authorisation]. So the API checks first.

**How.** `probe()` sends a `Monitor` for an order number that can't exist (`0000PROBE000`).
- `XML0024` (no operations) means the key, FUC and terminal work.
- `XML0023`, or an unknown merchant, means they don't [consulta].
- A timeout or `XML0041` tells nothing.

**Caching.** The result is kept for 10 minutes per isolate. A try waits for the probe (3 s at most) only when there's no fresh result.
- `rejected` makes Redsys unavailable: no `redsys` in the public event, nothing in `available`, a fallback to Stripe for every request, and an error in the log.
- Anything else counts as working.

### comandes' page that posts the form: `GET /v1/redsys/pay/{ref}`

- **Each request:**
  - It finds the ref in D1. An unknown one goes to the home page.
  - It marks the page opened with `UPDATE … SET opened_at = ? WHERE ref = ? AND opened_at IS NULL`.
  - If that changed nothing (opened before), or the try has expired, it redirects (302) to `/v1/redsys/return/{ref}/back`. That route asks Redsys and sends the customer to the order: paid, or «No s'ha pogut pagar» and «Tornar-ho a provar».
  - Otherwise it serves the form.
- **The form**, signed at that moment from the row and the config:
  - `action` is `{hosts.form}` (`/sis/realizarPago`) [authorisation].
  - `DS_MERCHANT_AMOUNT`: the amount in cents.
  - `DS_MERCHANT_ORDER`: the try's order number.
  - `DS_MERCHANT_MERCHANTCODE`, `DS_MERCHANT_TERMINAL`.
  - `DS_MERCHANT_CURRENCY`: `978`.
  - `DS_MERCHANT_TRANSACTIONTYPE`: `0`.
  - `DS_MERCHANT_MERCHANTURL`: `{publicOrigin}/v1/redsys/notifications`.
  - `DS_MERCHANT_URLOK`, `DS_MERCHANT_URLKO`: `{publicOrigin}/v1/redsys/return/{ref}/ok` and `…/ko`. These are paths, not a query, so Redsys's added parameters can't clash with ours.
  - `DS_MERCHANT_CONSUMERLANGUAGE`: `3`, Catalan [lang].
  - `DS_MERCHANT_PRODUCTDESCRIPTION`: the event and the order, with no accents, `ñ` or `ç`, at most 125 [params].
  - `DS_MERCHANT_MERCHANTDATA`: the payment id. It comes back in the notification and is checked there [params].
- **Left out on purpose:**
  - `PAYMETHODS`: the page then shows every method the terminal has, so Bizum and the wallets show once the bank turns them on [bizum-guide §1] [apple-pay];
  - `MERCHANTNAME`: the bank sets the association's name;
  - `EXCEP_SCA`: it needs the bank, and moves fraud liability to us [rest manual p.36] [psd2] (*since 23 Dec, `LWV` for unsaved cards up to 30 €: plan.md*);
  - `TITULAR` and `EMV3DS`: we don't have the data.
- **The HTML:**
  - `lang="ca"`, the theme's CSS (`themeCss()` from `@comandes/theme/css`, so light and dark follow the phone), and the system font.
  - The lock icon, «Obrint la pàgina del banc…» and the amount, as the cart's busy state.
  - A «Continuar al banc» button, at least 48 px high, that fades in after 2.5 s in case the automatic post stalls. With reduced motion it appears without fading; without script, at once.
  - One inline script, allowed by its hash: on load it posts the form. When the page comes back from the back/forward cache (`pageshow` with `persisted`, or a `back_forward` navigation), it goes to `…/return/{ref}/back` instead.
  - The API gains the workspace dependency `@comandes/theme`, through `scripts/dep.sh`.
- **Headers:**
  - `Content-Security-Policy: default-src 'none'; script-src 'sha256-…'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'`.
  - **No `form-action`, on purpose.** Chrome applies it to the redirects after the POST, and Redsys's page may hand over to Bizum's or a wallet's. The page carries nothing but its own form.
  - `Referrer-Policy: strict-origin`, so Redsys sees comandes' origin, the website on the contract [sabadell-req]. No Referer check is documented, so this is only to be safe.
  - `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
- **The customer app's CSP doesn't change:** it's a top-level navigation to our own origin.

### The notification: `POST /v1/redsys/notifications`

- **Reading it:**
  - A form POST, url-encoded or multipart, at most 64 KB.
  - It needs `Ds_SignatureVersion`, `Ds_MerchantParameters` and `Ds_Signature`.
  - It checks the signature (above). A bad one gets 400 and changes nothing.
  - `Ds_MerchantCode` and `Ds_Terminal` must be ours; terminals compare as numbers. Otherwise 400, logged.
- **Finding the try:** by `Ds_Order` in `redsys_refs.redsys_order`. One that isn't ours gets 200, logged.
  - A `Ds_MerchantData` that isn't the try's payment is logged.
- **Handing it to the room:** `payments.redsysUpdated`, as the system, with the Idempotency-Key `redsys:{Ds_Order}:{Ds_TransactionType}:{Ds_Response}:{Ds_AuthorisationCode}`, so a repeated notification changes nothing [cajamar p.37].
  - **Type 0:**
    - `Ds_Response` 0–99 is OK. The amount and currency `978` must match the try.
    - Anything else is KO, with the reason `Redsys: {code}`. 9915 is «cancel·lat pel client» [params].
  - **Type 3:** a refund, matched as PAYCOMET's are.
    - Our first unmatched refund of that amount is marked notified.
    - Otherwise it's recorded as «Fet al portal de Redsys».
  - **Other types:** acknowledged and ignored.
- **The answer:** 200 `OK` once the room has it, and 500 when the room can't be reached.
  - With «Sincronización: Asíncrona», Redsys queues notifications and guarantees delivery [admin manual p.7].
  - Its retry schedule isn't documented, so the polling stays.
- **No IP allowlist:** Redsys publishes none. The signature is the proof.

### The return: `GET /v1/redsys/return/{ref}/{ok|ko|back}`

- An unknown ref goes to the home page.
- **If the query carries the three signed fields** («Enviar parámetros en las URLs» [redirection manual p.17]) and they verify for this try's order number, they're the outcome.
- **Otherwise** it calls `status()`, with 2 s for the answer, finishing in `waitUntil`.
- It dispatches `returned` (`result`, where `back` is recorded as `ko`, and the `outcome` when final), then 302s to the try's return URL with `payment` and `orderId`:
  - `ok` when the outcome or the path says so;
  - `ko` otherwise, `back` included.
- The signed fields are an early copy, not the only one: the notification still comes and is idempotent. Redsys's own modules have validated from them since 2025 [release-notes].

### Refunds

- **The outbox's `redsysRefund` job**, like `paycometRefund`:
  - Before the first call, the room records `redsysTried`.
  - From then on, every try first asks `status()` (`Monitor` lists the order's refunds). `alreadyRefunded`, generalised over `refundedCents`, closes the refund when Redsys already did it.
  - Then `refund()`.
- **What each answer means:**
  - `0900`: done.
  - `SIS0054`, `SIS0056`, `SIS0057`, `SIS0214` or `Ds_Response 950`: refused for good, so it's failed at once [params] [refund].
  - `SIS0295` (a duplicate within about 10 s), a timeout, a 5xx: tried again later, query first [research › Refunds].
  - The query service off (`XML0041`) after an unclear try: the refund is marked failed with «Comprova-ho al portal de Redsys abans de tornar-ho a fer». It's never retried blind.
- **Bizum** is refunded the same way: type 3 [bizum-guide §2.3].
- **`overpaid`** needs nothing new: `commitSucceededPayment` makes the refund, and the outbox carries it out through Redsys.
- **`payments.outboxResult`** gains `redsysRefund` and `redsysRefundTried`.

### Reports by provider

- `features/metrics/figures.ts` already lists phone payments per provider in `PAYMENT_PROVIDERS`' order, and `refundProvider` gains `redsys`.
- `integrations/reports/rows.ts`:
  - the label «Redsys»;
  - it splits phone rows once any provider but Stripe took a payment, not only PAYCOMET.

### The local fake

`REDSYS_SECRET_KEY=fake` on a local Worker on https://localhost:
- The Worker signs with Redsys's public test key.
- comandes' page posts the form to `/v1/redsys/fake/realizarPago`.
- That page checks the signature with the real code, then shows the amount and «Pagar amb targeta», «Pagar amb Bizum», «Fallar» and «Cancel·lar».
- Each button sends a properly signed notification through the real handler: 0000 with method 3, 0000 with 68, 0190, or 9915.
- Then it returns like Redsys, to `/v1/redsys/return/{ref}/ok|ko`, with the signed fields in the query.
- `status()` and `refund()` answer from memory, like PAYCOMET's fake.
- A 404 anywhere the fake is off.

**The real test page, locally:** with Redsys's public test terminal in `.dev.vars` and `REDSYS_LIVEMODE=false`, a local Worker opens the real sis-t page. The notification can't reach localhost, so the return's signed fields and the query do the work.

### Tests (Workers pool, against a fake Redsys)

**Config:**
- on with the three values, off with one missing or malformed;
- the fake only locally;
- livemode picks the hosts.

**Signature:**
- Redsys's four published examples (above);
- round trips in both versions and alphabets;
- case-insensitive keys and URL-encoded values.

**A try:**
- `paymentProvider: 'redsys'` answers `redirect` with comandes' page, holds the stock, and calls nothing;
- the replayed key gives the same try;
- a second call makes a new order number and supersedes the first.

**The page:**
- the form posts to the right host with the right fields;
- the signature checks;
- the CSP's hash matches the script;
- a second GET goes to the return;
- an expired try goes to the return.

**The notification:**
- a good signature, a bad one, another merchant;
- an order number that isn't ours;
- repeated;
- out of order;
- KO then OK (OK wins), OK then KO (no change);
- another amount (logged, 200);
- 9915;
- a Bizum `Ds_ProcessedPayMethod`.

**The return:**
- signed fields pay the order before the redirect;
- without them it asks `status()`;
- `back` while unpaid lands on `ko`;
- an unknown ref goes home.

**Polling:**
- a try never heard about is paid on the query's word;
- an empty list stays pending;
- the schedule stops after 30 min, and missed polls are caught up.

**Late and superseded successes:**
- a superseded try paid still pays the order, and a second one goes back as `overpaid`;
- a success after the order expired is refunded whole, through Redsys.

**Refunds:**
- partial and full;
- the `redsysTried` record comes before the call;
- after an unclear answer, the query shows it done and nothing is sent again;
- `SIS0057` fails at once;
- the query off after an unclear try fails with the note;
- a notified refund is matched, not counted twice.

**The default and the switch:**
- no choice means Redsys while it's set up, and Stripe while it isn't;
- a stored `stripe` or `paycomet` stays;
- the PATCH to `redsys` is refused while it isn't set up;
- `PublicEvent` has `redsys` or `paycomet`, never both;
- `paymentProviderChanged` (`switched`) for `paycomet` on a Redsys event, and the reverse;
- `unavailable` when the probe says the key is wrong.

**Also:**
- a pay QR on Redsys comes back to the pay page;
- the metrics and the report split by provider;
- PAYCOMET's existing tests stay unchanged and green.

## Customer app (`apps/customer`)

- **`lib/paycomet.ts` becomes `lib/bank-page.ts`**, for both banks:
  - `OnlineProvider` is `'stripe' | 'paycomet' | 'redsys'`.
  - `onlineProvider(event, fellBack)` gives `redsys` when `event.redsys` is present, `paycomet` when `event.paycomet` is, and `stripe` when `stripe` is.
  - `latestPaycometPayment` becomes `latestBankPayment`.
  - `paycometReference` becomes `bankReference` (`paycometOrder ?? redsysOrder`).
  - The return handling is unchanged.
- **`CartPage.svelte`:**
  - `provider === 'paycomet'` becomes `isPageProvider(provider)`.
  - `startRedirect` places with `paymentProvider: provider`, the provider when the tap started. The provider is in the cart's signature, so two banks never share an Idempotency-Key.
  - The «Pagar ara» line under the radio comes from the provider: «Targeta, Apple Pay, Google Pay o Bizum» for PAYCOMET, «Targeta o Bizum» for Redsys.
- **`RedirectPay.svelte`** takes the provider for its line under the button:
  - Redsys: «Targeta o Bizum, a la pàgina segura del Banc Sabadell.»
  - PAYCOMET's is unchanged.
  - A constant, `REDSYS_WALLETS`, switches Redsys's line to name Apple Pay and Google Pay once the live page shows them (Go-live › D).
- **`OrderPage.svelte` and `PayPage.svelte`:** the same generalisation. «Tornar-ho a provar» calls `createRedirect`, which makes a new Redsys try. «Ref. …» shows the Redsys order number.
- **`errors.ts`:** `featureDisabled` with `feature: 'redsys'` reads as the others do.
- **Mocks:**
  - `?mock=redsys` and `__mock.setRedsys(on)`;
  - `MockPaycometPage.svelte` becomes `MockBankPage.svelte` for both, at `https://redsys.invalid/…` → `/__mock/redsys/…`.
- **Tests:** unit tests for the provider choice (`redsys` over `paycomet`, the fallback) and the reference, plus the existing return tests run with Redsys.
- **What doesn't change:** motion, haptics and light and dark, which are RedirectPay's already. The Catalan copy goes through the a11y copy review. The 120 KB first-load budget is checked: these are a few strings and a rename.

## Member app (`apps/member`)

- **`features/manage` › «Pagaments en línia»:**
  - Order: Redsys, Paycomet, Stripe (`RANK`).
  - Names: «Redsys», «Paycomet», «Stripe».
  - Lines under them:
    - Redsys: «Banc Sabadell · targeta i Bizum»;
    - Paycomet: «Banc Sabadell · targeta, Apple Pay, Google Pay i Bizum»;
    - Stripe: «Targeta, Apple Pay i Google Pay».
  - Sentences: «Passar a Redsys?», «El proper «Pagar ara» ja anirà per Redsys…», «Ara es paga amb Redsys», «Redsys no està configurat.»
  - PAYCOMET is renamed from «Banc Sabadell» to «Paycomet», because two choices can't both be called the bank.
  - The fake data and the UI gallery list all three. The tests cover the order, the `choice`, `only` and `none` views, and the switch.
- **Outside this plan's paths: small changes another agent's files need.** The lead coordinates; each is an added `redsys` key or `case`, the same as `paycomet`'s.
  - `features/orders/strings.ts`:
    - `providers.redsys: 'Redsys'`;
    - `refundPhrase` `case 'redsys'`;
    - the refund route words `redsys: 'a la targeta del client'`.
  - `features/orders/refund.ts`: `refundDoneAtOnce` `case 'redsys'` (false).
  - `features/orders/HandoverSheet.tsx`: `refundCopy` `case 'redsys'`.
  - `features/orders/RefundSheet.tsx`: `ROUTE_GLYPH.redsys` and `routeText` `case 'redsys'`.
  - `features/orders/model.ts`:
    - `ROUTE_RANK.redsys`, after `paycomet`;
    - the payment's reference: `paycometOrder ?? redsysOrder`.
  - `features/orders/dev/fixtures.ts`: one Redsys payment.
  - `features/metrics/strings.ts`: `providers.redsys`.
  - `src/strings.ts`:
    - `features.redsys: 'Redsys no està configurat.'`;
    - `features.paycomet: 'Paycomet no està configurat.'`;
    - `payingWith.redsys: 'amb Redsys'`, `payingWith.paycomet: 'amb Paycomet'`.
  - `features/dev/UiGallery.tsx`: the three providers.
- **Release order:** a member app update (OTA, both channels) goes out before Redsys's secrets on production. Older apps would show an empty name for a Redsys payment.

## Docs and ops

- **ADR 0017:** the draft becomes final once the lead approves this plan. Plus a line in `docs/plan.md` › Decisions log (below).
- **`GLOSSARY.md`**, a root file, a small change outside these paths: **Online provider**, who takes the payments customers make on their own phone at an event: Stripe in the app's page, or a bank's page (Redsys or PAYCOMET). One per event, switched by a manager. _Avoid_: gateway, PSP.
- **`docs/spec/`:**
  - `README.md`: the Redsys block next to PAYCOMET's, and the risks;
  - `api.md`: the flow with Redsys, and the raw routes;
  - `domain.md`: the event's provider and its default, `redsysOrder`, the `redsys` route;
  - `screens.md`: «Pagaments en línia», the cart, the order page.
- **`docs/api/`:**
  - `README.md`: the table of providers;
  - `quickstart.md` 7b: «Pay on the bank's page», with both providers and Redsys's test cards.
- **`docs/ops/`:**
  - `secrets.md`: a Redsys section with the user's commands, including the public test terminal for staging;
  - `infra.md`: a Redsys section with the terminals, admin-module settings, URLs and the local fake;
  - `deploy.md`: Redsys's settings come before its secrets;
  - `production.md`: the vars and secrets table;
  - `runbook.md`: switching between Redsys, Paycomet and Stripe on the night; checking Redsys's admin module; the velocity checks;
  - `rehearsal.md`: the switch drill on Redsys, and five payments from one phone on mobile data with one card;
  - `status.md`: the handover.
- **Already done in phase 1:**
  - `docs/plan-paycomet.md` has a note at the top pointing here;
  - `docs/research/2026-12-04-stripe-vs-sumup-fees.md` is corrected (its 7 Dec notes).

## Decisions made here (for the Decisions log, 7 Dec)

1. **The default.**
   - An event's provider is the manager's choice. Without one, it's Redsys where Redsys is set up and working, and Stripe otherwise.
   - A stored choice stays: it was a manager's decision. None is stored today: the member app's switch only shows with two providers, and none ever had two. Checked by a read-only query at go-live (Go-live › A).
   - API requests that name no provider still mean Stripe (ADR 0015).
2. **The fallback is still Stripe.** `paymentProviderChanged.provider` is pinned to `stripe | paycomet`, so the problem's schema doesn't widen. PAYCOMET is never a fallback for Redsys: they're the same bank and support, and Stripe needs no second redirect.
3. **The bridge is our own page that posts the form** (`/v1/redsys/pay/{ref}`), used once.
   - Redsys refuses a GET [params: SIS0114].
   - PayGold links need the bank's activation and a call per try [paygold].
4. **Signing:**
   - `HMAC_SHA512_V2` (WebCrypto) for the form and REST, Redsys's current version [sign];
   - `HMAC_SHA256_V1` (`node:crypto`'s 3DES, checked in workerd) for the query service, its only version [consulta], and for the form and REST if Sabadell's terminal refuses V2 (`REDSYS_SIGNATURE_VERSION`);
   - no 3DES code of our own.
5. **Never reuse a Redsys try.** Order numbers are 4 digits and 8 of `[0-9A-Z]`, apart from our 20-character URL key [params] [redirection manual p.20].
6. **The return's signed fields** count as an early notification. The POST is still the source of truth.
7. **On the form:**
   - no `PayMethods` (every method the terminal has shows);
   - no `MerchantName` (the bank's);
   - no SCA exemption (it needs the bank, and the liability becomes ours) (*superseded on 23 Dec for unsaved cards up to 30 €: plan.md*);
   - Catalan (`3`).
8. **A probe of the key**, cached 10 min: a wrong key means Redsys is unavailable and Stripe pays.
9. **Refunds are never blind:** `redsysTried`, and the query before any retry. With the query off after an unclear try, the refund fails with a note.
10. **The CSP has no `form-action`**, and the Referrer-Policy is `strict-origin`, on comandes' page.
11. **Names:**
    - members read «Redsys», «Paycomet» and «Stripe», with Redsys first;
    - customers read «la pàgina segura del Banc Sabadell» for both banks;
    - Redsys's line says «Targeta o Bizum» until the wallets show on the live page.
12. **Staging may run on Redsys's public test terminal** before Sabadell's, once quina's copy is updated. It's public, published by Redsys.
13. **Ask Sabadell for Redsys first.** PAYCOMET's terminal is a question to the bank, not dropped (research › What to ask, item 16). Its code stays either way.

## Workstreams (phase 2)

The lead (this session) does R0 first, because everything depends on the contract. Then R1–R4, by agents in their own paths: no commits, `scripts/dep.sh`, `npm run check -w` for their workspace. The lead reviews, integrates and commits.

| # | What | Owns | After |
|---|---|---|---|
| R0 | Contract, domain, client README, openapi.json; ADR 0017 final; Decisions log | `packages/*`, `docs/adr`, `docs/plan.md` | the plan approved |
| R1 | API: the provider-neutral core (PAYCOMET's tests green), then Redsys: config, migration, signing, calls, page, notification, return, polling, refunds, probe, fake, tests | `apps/api` | R0 |
| R2 | Customer app | `apps/customer` | R0 |
| R3 | Member app: `features/manage`; the small changes in `features/orders`, `features/metrics`, `src/strings.ts` and the UI gallery go to that path's agent or the lead | `apps/member/src/features/manage` | R0 |
| R4 | Docs and ops | `docs/spec`, `docs/api`, `docs/ops`, `GLOSSARY.md` | R0 |
| R5 | `/code-review`, `npm run check`, the staging deploy (Redsys off), quina's diff, the sis-t checklist | all | R1–R4 |

## Milestones

| When | Done when |
|---|---|
| Tue 8 Dec | The plan reviewed; quina has the shape and runs its contract test; R0 committed |
| Wed 9 Dec | R1–R4 done against fakes; `npm run check` green; reviewed |
| Thu 10 Dec | Staging and production deployed with Redsys off: no secrets, so nothing changes. quina has the openapi diff and updates its copy. A member app update on both channels |
| Fri 11 Dec | Staging on Redsys's public test terminal, after quina confirms. The sis-t checklist (below) |
| Mon 14 Dec | API freeze: everything above is in |
| When Sabadell sends its test terminal | Staging on it; the sis-t checklist again, with the bank's settings |
| Thu 17 Dec | quina's e2e on staging pays through Redsys, with the switch to Stripe and back |
| Sun 20 Dec | Production's live terminal: a live 1 € payment and refund by card and by Bizum; five payments from one phone on mobile data with one card pass |
| Thu 17 Dec, night, to 24 Dec | The switch drill to Stripe and back, with real payments (rehearsal.md › Which check, when). No rehearsal on 22 Dec |
| Sun 27 Dec | The Quina on the provider those payments proved. If Sabadell is late, it runs on Stripe and nothing else changes |

## Go-live checklist (for when the credentials arrive)

### A. Before any Redsys secret, in any environment

1. The code is deployed on staging and production. With no Redsys secrets, the public event shows no `redsys`.
2. quina has confirmed its copy reads the new shape (its contract test).
3. The member app update is out on both channels.
4. Check that no event has a stored provider (read-only). An event listed keeps its provider; switch it in the app if Redsys should take it.

   ```sh
   npx wrangler d1 execute DB --remote --env staging --cwd apps/api --command "SELECT slug, json_extract(settings, '$.onlinePaymentProvider') AS provider FROM events WHERE json_extract(settings, '$.onlinePaymentProvider') IS NOT NULL"
   npx wrangler d1 execute DB --remote --env production --cwd apps/api --command "SELECT slug, json_extract(settings, '$.onlinePaymentProvider') AS provider FROM events WHERE json_extract(settings, '$.onlinePaymentProvider') IS NOT NULL"
   ```
5. **Cloudflare lets the banks' notifications through** (found 14 Dec; **done 14 Dec**, the rule «Bank payment notifications (Redsys, PAYCOMET)»). Redsys posts with `User-Agent: Java/1.x`, which the zone's Browser Integrity Check refuses (`403`, error 1010) before the Worker runs. In the dashboard, barrakudesbegur.org › Security › Security rules › Create rule › Custom rule:
   - expression: `(http.request.method eq "POST" and http.request.uri.path in {"/v1/redsys/notifications" "/v1/paycomet/notifications"})`;
   - action **Skip**: Browser Integrity Check, Security Level, User Agent Blocking; placed first.

   Check: `curl -s -o /dev/null -w '%{http_code}' -X POST https://comandes-staging.barrakudesbegur.org/v1/redsys/notifications -H 'user-agent: Java/1.8.0_401' --data x=1` gives `400`, not `403`. Both endpoints check the bank's signature, so skipping these checks on them lets nothing else in.

### B. Staging on Redsys's public test terminal (now, before Sabadell)

**The user sets the three secrets.** They're Redsys's published test values [test-env]. Each one is a new version: never while an event is open.

```sh
! printf 999008881 | npx wrangler secret put REDSYS_MERCHANT_CODE --env staging --cwd apps/api
! printf 1 | npx wrangler secret put REDSYS_TERMINAL --env staging --cwd apps/api
! printf sq7HjrUOBfKmC576ILgskD5srU870gJ7 | npx wrangler secret put REDSYS_SECRET_KEY --env staging --cwd apps/api
```

Then run the sis-t checklist below.

**Note:** from the third command on, every staging event without a stored choice pays on Redsys, quina's staging game included.

### C. Sabadell's test terminal

Sabadell sent it on 11 Dec: the live terminal's merchant code, terminal `1`, and Redsys's published test key (the one in B). It takes `HMAC_SHA512_V2`, and Redsys's page offers card and Bizum (checked from the laptop, with staging's URLs).

1. **Admin module** (https://sis-t.redsys.es:25443/admincanales-web/index.jsp#/login, from Sabadell's email; the user is the merchant code; the password is the user's, changed at the first login; the session is per browser tab), in the terminal's settings [admin manual p.7–8]:
   - «Notificación online»: «HTTP» (the user, 14 Dec: no emails; it was «HTTP (si falla, envía Email al comercio)» from 11 Dec);
   - «Sincronización»: «Asíncrona»;
   - «Enviar parámetros en las URLs»: «SI, sin mostrar recibo Redsys» (the parameters, and no receipt screen, in one option);
   - «URL de notificación», «URL OK» and «URL KO» stay empty: every request sends its own.

   **Done 11 Dec** (Configuración de comercio › Buscar › the terminal's eye icon › the pencil under «Datos de configuración» › «Guardar cambios»; read back after a reload). It came with «HTTP y Email Comercio» (an email per payment), «Asíncrona» and «NO». Its hidden settings include «Verificar la Url del comercio con el Cliente»: NO, so the terminal doesn't check which site the form comes from. If a setting can't be changed there, the bank does it.
2. **The user replaces the merchant code on staging** (done 11 Dec). The terminal and the key are already B's values:

   ```sh
   ! tr -d '\n' < .secrets/redsys-merchant-code-production | npx wrangler secret put REDSYS_MERCHANT_CODE --env staging --cwd apps/api
   ```

3. **The sis-t checklist again.** If the page answers `SIS0429` or `SIS0444` for the signature [params], set the var `REDSYS_SIGNATURE_VERSION` to `HMAC_SHA256_V1` for staging, and deploy.

   **sis-t has been down since 11 Dec** (Redsys, through support): every card gets 9754 / SIS0754. Items 1 and the refusal in 4 were seen that day; 5, 6 and 10 need no paid order. `node ~/.config/comandes/tools/sis-t-check.mjs` says when it's back. If it's still down when the live credentials arrive, the paid items run on staging against the live terminal (plan.md › Decisions log, 14 Dec, `redsys`, which refines 11 Dec's D.4).

   **14 Dec:** cards still get SIS0754, every test card, challenge cards included. Passed: 5, 6, 7's success (Bizum `700000000`) and 12 (notifications reach staging, once Cloudflare's rule was in: A.5). Also 7's failure (`ko@ko.ko`: «Usuari no actiu per a compra Bizum», then back on `ko` to «No s'ha pogut pagar» and «Tornar-ho a provar»). Next: 8 (refunds of the Bizum payment, from the member app: Redsys's Bizum page says a Bizum payment can't be cancelled, only refunded, so a type 3 refund answering `0900` is what to see) and 9. Cards (2, 3, 4) wait for sis-t or the live terminal.

### C.4. The live terminal on staging, before production (plan.md › Decisions log, 14 Dec)

Cards still fail on sis-t, so the paid checks run with real money on staging's «Assaig», against the live terminal. In order:

1. **The live admin module** (https://canales.redsys.es/admincanales-web/index.jsp#/login): the user logs in in Claude's Chrome tab (the password is the user's), and Claude sets what C.1 set on the test terminal: «Notificación online» «HTTP», «Sincronización» «Asíncrona», «Enviar parámetros en las URLs» «SI, sin mostrar recibo Redsys», the three URLs empty; read back after a reload. Claude also reads, without changing, whether the live terminal checks where the form comes from, and which methods it has (Bizum).
2. **The live key on staging.** The merchant code is the same; check the terminal number in the email (`1` on the test one). The user copies the key and runs:

   ```sh
   ! pbpaste | tr -d '\n' | npx wrangler secret put REDSYS_SECRET_KEY --env staging --cwd apps/api && pbcopy < /dev/null
   ```

3. **Staging on the live hosts.** Claude sets the var `REDSYS_LIVEMODE` to `true` for comandes-staging in the Cloudflare dashboard (Workers › comandes-staging › Settings › Variables), which needs no code deploy: the tree may hold agents' uncommitted work, and `deploy.ts` refuses a dirty tree. The next staging deploy puts `false` back from `wrangler.jsonc`. Until both 2 and 3 are done the probe refuses the key and Stripe pays, so the order of 2 and 3 doesn't matter.
4. **Check:** staging's «Assaig» shows `redsys: { livemode: true }`, and «Pagar» opens Redsys's live page for the association, with no SIS error. If it shows one because the live terminal checks the form's site, go to D with these checks.
5. **Paid checks, real money, refunded at once:** the user pays an «Aigua» (1,50 €) by card, then one by Bizum if the live page offers it (at most 3 per card a day while the velocity checks stand). Claude checks each: the notification answered 200 (Canales › «Notificaciones»), the order paid, the query (`Monitor`) agreeing. Then the refunds from the member app (partial, then the rest), each `0900`.
6. **Staging back to the test terminal:** the user puts the test key back, and Claude sets `REDSYS_LIVEMODE` to `false` (or deploys staging):

   ```sh
   ! printf sq7HjrUOBfKmC576ILgskD5srU870gJ7 | npx wrangler secret put REDSYS_SECRET_KEY --env staging --cwd apps/api
   ```

Then D, with only D.3 and one 1 € payment and refund in D.4.

### D. Production

Only after all of these:
- C passed;
- the bank has confirmed **in writing** the velocity checks lifted, refunds by REST, the query service, the notification settings and the fees;
- the website review is done.

Then:

1. **The admin module's live settings, as in C.** The live module is https://canales.redsys.es/admincanales-web/index.jsp#/login [sabadell-admin].
2. **The user sets the live values**, as in C, with `--env production`. No event may be open (the deploy guard's rule).
   - **From the third secret on, every production event without a stored choice pays on Redsys,** «Quina Musical» included.
3. **Check:**
   - the public event (`GET /v1/events/by-slug/quina-2026`, as the customer app reads it) shows `redsys: { livemode: true }`;
   - «Eines de responsable» › «Pagaments en línia» shows Redsys first and selected.
4. **Live payments:**
   - 1 € by card, and 1 € by Bizum;
   - each refunded from the member app;
   - Redsys's admin module shows all four;
   - Workers Logs shows each notification answered 200.
5. **The velocity check:**
   - five payments of 0,50 € from one phone on mobile data with the same card pass;
   - refund them.
6. **Apple Pay and Google Pay:**
   - if they show on the live page (an iPhone in Safari, an Android phone in Chrome), set `REDSYS_WALLETS` in the customer app and release it;
   - if they don't, ask the bank.
7. **The switch drill:** Redsys → Stripe → Redsys, with an order on each.

### The sis-t checklist

1. «Pagar ara» → comandes' page → Redsys's page in Catalan, with the right amount and a readable description. The pause between pages is short.
2. Card 4548810000000003 (CVV 123, 12/49) [test-env] pays:
   - the notification is answered 200 (Workers Logs);
   - the order gets its number;
   - the return shows «Confirmant…», then the number.
3. A frictionless card (4548814479727229) and a challenge card (4548817212493017) [test-env].
4. A refusal (CVV 999 [test-env]) gives «No s'ha pogut pagar». «Tornar-ho a provar» makes a new order number and pays.
5. «Cancelar» on Redsys's page (9915) comes back with `ko`.
6. Back from Redsys's page lands on the order (the `back` path), and «Pagar» again works, with no `SIS0051`.
7. Bizum (`700000000` succeeds, `ko@ko.ko` fails [bizum-guide §3]), if the terminal has it.
8. From the member app: a partial refund, a second partial refund, then the rest. Each is `0900`; Redsys's module and the query both list them.
9. A pay QR paid on Redsys comes back to the pay page.
10. A wrong key (one character changed, staging only) makes Redsys unavailable: the cart shows Stripe's form and «Paga aquí mateix». Then put the right key back.
11. The switch drill: Redsys → Paycomet (if set up) or Stripe → Redsys.
12. Whether sis-t's notifications reach staging at all [research › Testing]. If not, the return's signed fields and the polling still pay the orders, and the check moves to Sabadell's test terminal.

## References

**Redsys:**
- [authorisation] Redsys › Autorización: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/autorizacion/
- [sign] Redsys › Firmar una operación: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/firmar-una-operacion/
- [params] Redsys › Parámetros de entrada y salida (SIS codes, Ds_Response, PayMethods, ProcessedPayMethod): https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/parametros-de-entrada-y-salida/
- [refund] Redsys › Devolver o anular un pago: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/devolver-o-anular-un-pago/
- [test-env] Redsys › Tarjetas y entornos de prueba: https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/tarjetas-y-entornos-de-prueba/
- [redirection manual] Manual de integración por redirección v4.2: https://pagosonline.redsys.es/download/1735/
- [rest manual] Manual de integración REST v4.0.1, 17 Oct 2025: https://pagosonline.redsys.es/download/1738/
- [bizum-guide] Bizum guide v2.6: https://pagosonline.redsys.es/download/2053/
- [apple-pay] https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-apple-pay/
- [google-pay] https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-google-pay/
- [psd2] https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/autenticacion-reforzada-sca-y-normativa-psd2/
- [admin manual] Módulo de Administración: https://pagosonline.redsys.es/download/2060/
- [paygold] https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-tipos-de-integracion/desarrolladores-paygold/
- [release-notes] https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/area-de-descargas-y-documentacion/notas-de-cambios-de-la-version-de-los-descargables-ofrecidos/
- [php-v2] Libreria-de-firma-para-PHPv2.zip (`signature.php`, `ejemploRecepcionaPet.php`): https://pagosonline.redsys.es/download/1700/
- [php-rest] API-REST-de-PHP.zip (`RESTSignatureUtils.php`): https://pagosonline.redsys.es/download/1682/
- [lang] Redsys's 2016 migration guide, p.41 (language codes): https://canales.redsys.es/canales/ayuda/documentacion/Guia%20migracion%20a%20HMAC%20SHA256%20-%20conexion%20por%20redireccion.pdf
- [cajamar] Redsys's redirection manual v2.1 (§9.3 retries, p.37 repeated notifications), hosted by Cajamar: https://www.cajamar.es/storage/documents/2364/tpv-virtual-manual-integracion-redireccion-v2-1.pdf
- [consulta] Consulta SOAP manual RS.TE.CEL.MAN.0021 v1.4 (copy at https://github.com/Metadrop/redsys-query-php), and Sabadell's own pages on it: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/aspectos-operativos/consulta-soap-xml-de-transacciones
- [wsdl] https://sis.redsys.es/apl02/services/SerClsWSConsulta?wsdl

**Sabadell:**
- [sabadell-admin] the admin module: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/modulo-de-administracion/acceso
- [sabadell-req] website requirements: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/que-necesito/requisitos
- [sabadell-velocity] velocity checks: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/medidas-de-seguridad/velocity-checks

**Cloudflare:**
- [cf-node-crypto] https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
- [cf-ports] `allow_custom_ports`: https://developers.cloudflare.com/workers/configuration/compatibility-flags/

**The research behind all of it:** `docs/research/2026-12-07-redsys-sabadell.md`

## Built, 9 Dec

R0–R4 as above, with `npm run check` green. Where the build differs from the plan, and why:
- **The page's URL comes from the gateway** (`RedsysPayments.pageUrl`), which refuses an http origin: `PaymentRedirect.url` is https only, so a Redsys try on an http origin falls back to Stripe instead of failing the contract. The tests' fake hands out `https://comandes.test/…`.
- **Every API test file runs with Redsys set up and the default** (Redsys's public test terminal in the bindings, a quiet fake of its calls in `test/setup.ts`). So the whole suite, not only the Redsys tests, shows that a request without `paymentProvider` pays with Stripe on an event on Redsys. Two PAYCOMET tests whose premise is «the event pays with Stripe» switch Redsys off first.
- **The notification's Idempotency-Key** adds the amount and Redsys's date and hour (`redsys:{order}:{type}:{response}:{authorisation}:{amount}:{date hour}`): with the plan's key, two refunds of one order collided.
- **The return's signed fields go to the room as `returned` with an outcome**, not as `authorization`: `authorization` is the notification's alone, and a conflict there is a 409.
- **The probe's answer is kept per terminal and key**, not per config object, so a changed key is probed afresh.
- **The customer app's mock keeps its file and path** (`MockPaycometPage.svelte`, `/__mock/paycomet/…`) and serves both banks; `?mock=redsys` and `__mock.setRedsys()` switch Redsys on.
- **The sheet and the CSV** name the provider of phone payments once any bank took one, not only PAYCOMET.
- **After `/code-review high` (9 Dec):** the probe runs before anything lists or accepts Redsys (the room's queries, the Worker's event list and switch), not only before a try; comandes' page posts only a try that's still current (`payments.redsysTryCurrent`), and signs before it marks the try opened; notifications put back a `+` read as a space; refund notifications are keyed by their own authorisation code, or a hash of their parameters; the query's answers and refund answers are read with Zod, amounts as `Cents`; the description is plain ASCII. A real Monitor answer from sis-t (a payment and three refunds) is a test fixture (`apps/api/test/redsys-monitor-fixture.ts`).
- **Checked against sis-t** with Redsys's public test terminal, from the laptop (no Worker, no secrets, no card): both signature versions open Redsys's page with no SIS error, in Catalan, with our description; the probe gets `XML0024`, and `rejected` with a wrong key; the query reads a posted try as `S` (pending); a refund of an order that doesn't exist gets `SIS0054`, and one with a wrong key `SIS0042`.
