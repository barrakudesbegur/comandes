# Paycomet for online payments, with Stripe kept: the plan

> **Dropped, 17 Dec 2026** (the user): PAYCOMET charges a fixed fee every month and can't be paused between events. Nothing below is left to do. Redsys is the bank's provider (`docs/plan-redsys.md`), with Stripe as the fallback.

> **Update, 7 Dec 2026:** Sabadell can also set up a TPV Virtual on Redsys, and the user made Redsys the default online provider. PAYCOMET and Stripe stay as choices, and everything below still holds. See `docs/plan-redsys.md` and ADR 0017.

Approved by the user on 5 Dec 2026. The research behind it is in `docs/research/2026-12-04-stripe-vs-sumup-fees.md`. One session owns it end to end (the lead of this feature), with agents for the parallel parts. Nothing here changes in person: Tap to Pay, the Stripe Terminal app, cash and Datàfon stay as they are.

## What we're building

- **Two buttons, as today:** «Pagar ara» and «Pagar en recollir-la» / «Pagar quan m'ho portin». With Paycomet on, «Pagar ara» places the order and sends the customer to Paycomet's page («PAYCOMET by Banco Sabadell»), where they pay by card (autofill works), Apple Pay, Google Pay or Bizum. They come back to their order, which already updates live.
- **The pay QR** (member app › «QR per pagar») opens the customer app's pay page, so it gets the same flow.
- **quina too:** its player's «Pagar ara» sends the player to Paycomet's page and back to quina, through the same API (P6, built by quina's session).
- **Stripe stays.** Each event has an online provider, Paycomet or Stripe, that a manager switches in the member app (profile › «Eines de responsable» › «Pagaments en línia»). The next «Pagar ara» uses the new one, in comandes' customer app and in quina alike: no deploy, no reload. Other API clients keep Stripe until they ask for Paycomet.
- **Automatic fallback:** if Paycomet can't start a payment and Stripe is on, the app (comandes' or quina's) pays that order with Stripe's flow.
- **What isn't online doesn't change.** Of the in-person methods, only Tap to Pay and Stripe's Terminal app use Stripe, and they stay on it. Cash and Datàfon (Sabadell's terminals, recorded by hand) never touched a provider.
- **Later, not in this plan:** our own Apple Pay button on iPhones (`/v1/payments/applepaybuttoninfo`, once Paycomet confirms it), Bizum request-to-pay in person, a Redsys bank as a third provider.

## The flow in detail

1. Cart › «Pagar ara» › «Pagar 12,50 €». Under it: «Targeta, Apple Pay, Google Pay o Bizum, a la pàgina segura del Banc Sabadell.»
2. The app creates the order with `paymentProvider: 'paycomet'`. The API creates the payment (`POST /v1/form`) and answers with `redirect.url`. The app goes there (`location.assign`). The order is `awaitingPayment` and holds its stock, as with Stripe.
3. Paycomet sends us a notification (form POST, `NotificationHash`). The room records the payment as succeeded or failed. That's the source of truth.
4. Paycomet sends the customer back to our API (`/v1/paycomet/return/{ref}?r=ok|ko`). The API asks Paycomet for the status at once (`/info`, in `waitUntil`) and redirects (302) to the order page, or the pay page for a pay QR, with `?payment=ok|ko&orderId=…`.
5. Order page:
   - `ok`: «Confirmant el pagament…» until the stream says it's paid. After 60 s: «Encara no ens ha arribat. Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.»
   - `ko`: «No s'ha pogut pagar» and «Tornar-ho a provar» (a new attempt).
6. **A payment that never comes back:** the room polls `/info` for pending Paycomet payments at about 30 s, 2 min, 5 min, 15 min and 30 min. An unpaid order still expires at 15 minutes, as now. A success on a superseded attempt still counts; whatever goes beyond what the order owes (all of it once the order expired) is refunded as `overpaid`, through the outbox's existing path (decided 5 Dec).

## Contract (`packages/contract`): additive only

quina pins commits. It gets the wire shape before we deploy and the openapi diff after (memory: quina coordination). The API freezes for breaking changes on 14 Dec, so all of this lands before then.

- **`PaymentProvider`:** `'stripe' | 'paycomet'`.
- **`PublicEvent.paycomet?`:** `{ livemode: boolean }`. Present only while the event's provider is Paycomet and Paycomet is configured. `stripe` stays present whenever Stripe is configured (for quina and the fallback). Clients use Paycomet when `paycomet` is present, Stripe when only `stripe` is, and only «pagar després» with neither.
- **Order create input:** `paymentProvider?: PaymentProvider`, default `stripe`, only with `payNow`. With `paycomet`, the response carries `redirect: PaymentRedirect` instead of `payment`.
- **`returnUrl?`** on the order create input and the order's `payment-redirect` route: where the customer lands after Paycomet. Rules:
  - comandes' own customer app leaves it out, and gets its order page or pay page;
  - an API client's URL must be on one of its existing `allowedOrigins`, or it gets `validation` (decided 5 Dec: no new `returnOrigins` list);
  - we add `?payment=ok|ko&orderId=…`.
- The pay QR's `payment-redirect` takes no `returnUrl`: it always comes back to the customer app's pay page.
- **`PaymentRedirect`:** `{ provider: 'paycomet', paymentId, url, amountCents, currency, expiresAt }`.
- **New routes** (create or reuse, like `online-payment`), body `PaymentRedirectInput { returnUrl? }` on the first:
  - `POST /events/{eventId}/orders/{orderId}/payment-redirect` (the order's customer; in quina's subset) → `client.payments.createRedirect`;
  - `POST /events/{eventId}/pay/{payToken}/payment-redirect` (a pay QR; not quina's, like `createPayLinkPayment`) → `client.payments.createPayLinkRedirect`.
- **Problems:**
  - New `paymentProviderChanged` (409, `{ provider: 'stripe', reason: 'switched' | 'unavailable' }`): a request for Paycomet after a manager switched to Stripe, or while Paycomet can't start a payment. Nothing is created. The app pays with Stripe (and on `switched` reads the event again). This is the automatic fallback: a 503 would be retried by the client first.
  - `paymentProviderUnavailable` stays for "no provider can take it now" (its title no longer names Stripe).
  - Choosing a provider that isn't set up (`EventPatch.onlinePaymentProvider`, `payment-redirect` with no Paycomet and no Stripe) gets `featureDisabled`.
- **`Payment`:** `provider?: PaymentProvider` (absent means Stripe) and `paycometOrder?: string`, for `customerPhone`.
- **`Refund.route`:** gains `'paycomet'`. This widens a response enum: before deploying, ask quina whether its vendored client parses responses strictly, and have it update first if so.
- **`Event` (managers):** `onlinePayments: { provider: PaymentProvider; available: PaymentProvider[] }`. **`EventPatch`:** `onlinePaymentProvider?: PaymentProvider`. Choosing Paycomet while it isn't configured gets `featureDisabled` (`feature: 'paycomet'`).
- **`packages/domain`:**
  - `PaymentProvider` in the enums.
  - The 0,50 € minimum applies to both providers: `ONLINE_MINIMUM_CENTS` for the customer's phone, `STRIPE_MINIMUM_CENTS` stays for Tap to Pay.
  - `PaymentRecord.provider?`, and `refundRouteFor(method, provider?)`: a phone payment goes back through its provider.
  - Unit tests.
- **`packages/client`:** methods for the new routes; README.
- **`openapi.json`:** rebuilt; diff checked with oasdiff (additions only, plus the one enum widening above).

## API (`apps/api`)

- **Config (`src/env.ts`), all four or none (otherwise Paycomet is off):**
  - `PAYCOMET_API_TOKEN` (secret);
  - `PAYCOMET_TERMINAL` (var);
  - `PAYCOMET_ACCOUNT_CODE` (secret, since it's an account id);
  - `PAYCOMET_PASSWORD` (secret, for `md5(password)` in the notification hash).
  - Also `PAYCOMET_LIVEMODE` (var).
  - Update `wrangler.jsonc`, `.dev.vars.example` and `npm run types`.
- **`src/integrations/paycomet/`:**
  - `client.ts`: fetch to `https://rest.paycomet.com`, header `PAYCOMET-API-TOKEN`, Zod on every response, errors mapped to problems.
  - `payments.ts`: `createForm` (`/v1/form`: `operationType: 1`, `terminal`, `order`, `amount` in cents as a string, `currency`, `secure: 1`, `originalIp` from `CF-Connecting-IP`, `urlOk`/`urlKo` to our return route, `productDescription`, `merchantDescriptor`), `info`, `refund` (`/v1/payments/{order}/refund` with amount, `authCode`, `originalIp`), `search` (for reconciliation).
  - `notification.ts`: the Hono route `POST /v1/paycomet/notifications` (form-encoded). It checks `NotificationHash` = SHA-512 of `AccountCode+TpvID+TransactionType+Order+Amount+Currency+md5(password)+BankDateTime+Response` (MD5 through `crypto.subtle.digest('MD5')`, which Workers support), and logs a source IP outside Paycomet's list. It finds the event by the reference and calls the room as the system, with the Idempotency-Key `paycomet:{Order}:{TransactionType}:{BankDateTime}`. It answers 200 quickly.
  - `return.ts`: `GET /v1/paycomet/return/{ref}`, which triggers a status check and redirects with 302.
  - Both mount in `src/integrations/routes.ts`, next to the Stripe webhook.
- **The reference:** `[A-Za-z0-9]`, at most 20 characters, new for every attempt (Paycomet has no idempotency key; check `/info` before any retry).
- **D1 migration `0009`:**
  - a table `paycomet_refs (ref PRIMARY KEY, event_id, order_id, payment_id, return_url, created_at)`;
  - the event's `online_payment_provider TEXT NOT NULL DEFAULT 'stripe'`.
- **The return route** redirects to the attempt's `return_url`.
- **`src/features/payments/`:**
  - A provider in `PaymentDoc` (`provider`, `paycometOrder`, `redirectUrl`, `authCode`).
  - `online.ts`: `createOnline`, `payPayLink` and order creation branch on the requested provider; new `createRedirect` and `payLinkRedirect`.
  - A pending attempt superseded by a new one is cancelled locally (Paycomet can't cancel). Paying it late still counts; only the excess over what's owed is refunded as `overpaid`.
  - `paycomet.ts`: `payments.paycometUpdated` for authorization OK/KO, refund (`TransactionType` 2) and chargeback (106, logged for managers).
  - `outbox.ts` and `refunds.ts`: refunds of Paycomet payments, with the same retries.
  - Alarm polling of pending Paycomet payments.
  - `gateway.ts`: `paycometGateway`, which tests replace with a fake, as with Stripe.
- **Events:** `PublicEvent.paycomet`, `Event.onlinePayments`, and the patch with the manager's approval rules as for other settings.
- **Tests (Workers pool), all against a fake Paycomet:**
  - create and reuse;
  - an order with `paymentProvider: 'paycomet'`;
  - the notification: a good hash, a bad hash, out of order, repeated;
  - success, failure, and success after expiry (refunded);
  - a partial refund;
  - polling;
  - the return route;
  - the switch and `paymentProviderChanged`;
  - the fallback when the create fails;
  - a pay QR with Paycomet.

## Customer app (`apps/customer`)

- `components/payment/RedirectPay.svelte` in `Payer.svelte`'s seam: the «Pagar X €» button, the methods line, the busy state. It's used when `event.paycomet` is present.
- `CartPage.svelte`: with Paycomet, `body('payNow')` adds `paymentProvider: 'paycomet'`. It keeps the same `pending` signature and key, so a double tap never makes two orders. Then it goes to `created.redirect.url`.
  - On `paymentProviderChanged`: show Stripe's element for this order (with `reason: 'switched'`, also read the event again), with the line «Paga aquí mateix».
- `PayPage.svelte`: the same with `payLinkRedirect`.
- `OrderPage.svelte`: handles `?payment=ok|ko` as in the flow above, and «Tornar-ho a provar» calls `createRedirect`.
- Mock mode (`src/mocks`): a pretend Paycomet page with OK and KO buttons, for dev and e2e.
- No CSP change: a top-level navigation isn't limited by our CSP.
- Light and dark, motion, haptics where the web allows, Catalan copy (a11y copy review).
- Tests: unit tests for the flow helpers, and errors.

## Member app (`apps/member`)

- «Eines de responsable» › «Pagaments en línia»: «Banc Sabadell» (Paycomet) or «Stripe», shown when both are available. It's optimistic with an Idempotency-Key, with the manager's approval if the event rules ask for it, plus a toast and haptics. A line says what it changes: «Només els pagaments dels clients al seu mòbil. Tap to Pay segueix amb Stripe.»
- Order detail: the payment row says the provider («Al mòbil del client · Paycomet»). Refunds read as now.
- Update the fake data and the UI gallery. Tests.

## Docs and ops

- `docs/adr/0015-…`: online payments by the provider's page, with the provider per event. Plus a line in `docs/plan.md` › Decisions log.
- `docs/spec/` (api, domain, screens): the provider, the redirect flow, the setting.
- `docs/api/`: quickstart (paying with Paycomet), webhooks unchanged.
- `docs/ops/`:
  - `secrets.md`: the commands the user runs for each environment.
  - `infra.md`: terminals, notification and return URLs, panel settings, form CSS.
  - `runbook.md`: switching to Stripe on the night.
  - `rehearsal.md`: the switch drill.
  - `status.md`: the handover.

## Workstreams

The lead does P0 first, because everything depends on the contract. Then P1–P4 run as parallel agents, each in its own paths: no commits, scripts/dep.sh, `npm run check -w` for their workspace. The lead reviews, integrates and commits.

| # | What | Owns | After |
|---|---|---|---|
| P0 | ADR 0015, decisions, contract, domain, client, openapi | `packages/*`, `docs/adr`, `docs/plan.md` | – |
| P1 | API: integration, payments, events, migration, config, tests | `apps/api` | P0 |
| P2 | Customer app | `apps/customer` | P0 |
| P3 | Member app | `apps/member` | P0 |
| P4 | Docs and ops | `docs/spec`, `docs/api`, `docs/ops` | P0 |
| P5 | The lead: review (`/code-review`), `npm run check`, staging deploy (Stripe still the provider), quina's shape and diff, sandbox tests, production | all | P1–P4 |
| P6 | quina, built by quina's session in its repo: «Pagar ara» → Paycomet's page when `event.paycomet` is present (`paymentProvider: 'paycomet'`, `returnUrl` to its cart or confirmation page), the return (`?payment=ok|ko&orderId=…`), «Tornar-ho a provar», the Stripe flow kept for the switch and the fallback, its vendored client updated, its tests and e2e | quina's repo | P0's shape (sent before the staging deploy) |

**Working with quina's session** (memory: quina coordination):
- The lead talks to it with `SendMessage`. P6 is built by `quina-musical-19`, quina's ordering session, chosen by the user on 5 Dec. It starts with the user's design pass. The openapi diff goes to it.
- It gets P0's exact wire shape before anything deploys, then the openapi diff after staging.
- It's asked whether its vendored client parses responses strictly (the `Refund.route` widening).
- Its suggestions are checked against our own research before we take them.
- quina's return URLs must be on its API client's `allowedOrigins`, which already hold its player's origins; the lead checks them on staging and production.

## What the user does (Sabadell is the critical path)

1. Ask Sabadell for the TPV Virtual (PAYCOMET) on the third-sector terms:
   - a **sandbox terminal** and a **production terminal**;
   - a **REST API key** with Authorization, Refund and Query;
   - **notifications by URL**;
   - **Apple Pay** (confirm an association qualifies), **Google Pay** and **Bizum** switched on;
   - **relaxed per-IP fraud filters** (many customers on the venue's Wi-Fi);
   - the minimum amount;
   - the reference format;
   - confirmation that bingo cards are allowed.
2. Set the secrets with the commands in `docs/ops/secrets.md`.
3. In Paycomet's panel, set:
   - the notification URL of each terminal: `https://comandes-staging.barrakudesbegur.org/v1/paycomet/notifications` for the sandbox, `https://comandes.barrakudesbegur.org/v1/paycomet/notifications` for production;
   - the payment form's CSS, which we provide.

## Milestones

| When | Done when |
|---|---|
| Sat 5 Dec | P0 merged; P1–P4 started |
| Sun 6 Dec | quina has P0's wire shape and starts P6 |
| Tue 8 Dec | P1–P4 done against fakes; `npm run check` green; staging deployed with Stripe still the provider; quina has the openapi diff |
| On sandbox (aim: Fri 11 Dec) | Staging with Paycomet's sandbox: card, Apple Pay, Google Pay, Bizum, KO, a late success, a refund, the switch both ways, a pay QR |
| Mon 14 Dec | API freeze: everything above is in |
| Thu 17 Dec | quina's e2e on staging pays through Paycomet's sandbox, with the switch to Stripe and back |
| Sun 20 Dec | Production terminal: a live 1 € payment and refund with each provider |
| Sun 27 Dec | The Quina on the provider the rehearsal proved. If Sabadell is late, it runs on Stripe and nothing else changes |

## To check in the sandbox

- Apple Pay on Paycomet's page for an association.
- Google Pay switched on and showing.
- How `urlOk`/`urlKo` arrive (parameters), and the return in an installed web app.
- The notification: content type, retries, the hash, the IPs.
- How long the form URL lives, and whether a reference can be reused after KO.
- Per-IP filters, the minimum amount, refunds by API (`authCode`), and whether to send the low-value 3-D Secure exemption (`scaException`).
