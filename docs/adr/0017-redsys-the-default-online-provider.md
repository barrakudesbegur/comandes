# Redsys, through Banco Sabadell, is the default online provider

It amends ADR 0015, and doesn't replace it.

> **17 Dec 2026: PAYCOMET is dropped** (the user; the reason is in ADR 0015). Redsys and Stripe are the two providers left, and nothing else here changes.

On 7 Dec 2026 Banco Sabadell told the user it can set up a TPV Virtual on Redsys for the association. Redsys runs the virtual terminals of most Spanish banks, and Sabadell owns 9.9% of it. Sabadell's developer portal documents a «TPV Virtual Redsys» next to the PAYCOMET gateway its marketing page shows.

The user decided that customers who pay on their own phone pay on **Redsys's page by default**. PAYCOMET and Stripe stay as they are, and nothing is removed. The research is in `docs/research/2026-12-07-redsys-sabadell.md`, and the plan in `docs/plan-redsys.md`.

Everything ADR 0015 says still holds for Redsys:
- «Pagar ara» sends the customer to the bank's page and back;
- the provider's notification is the source of truth;
- a try superseded and paid anyway still counts, and what goes beyond what's owed goes back as `overpaid`;
- a manager switches the provider per event;
- Stripe is the fallback.

What's different:

- **Redsys is the default.**
  - An event without a manager's choice pays on Redsys wherever Redsys is set up and working. Where it isn't, the event pays with Stripe, as before.
  - A choice a manager made stays.
  - Until Redsys's secrets exist in an environment, nothing changes there.
  - A missing or broken Redsys setup never stops «Pagar ara»: the event pays with Stripe, through the same `paymentProviderChanged` fallback as PAYCOMET.
  - API requests that name no provider still mean Stripe, as ADR 0015 decided. The default is about the event's provider, which customer apps read.
- **Redsys's page is opened by a form POST, not a URL.**
  - Redsys refuses a GET. comandes keeps `PaymentRedirect.url`: for Redsys it's comandes' own short page, `/v1/redsys/pay/{ref}`, which posts the signed form to Redsys at once, and only once.
  - So every client follows the same redirect whichever bank takes the payment, and quina's PAYCOMET flow carries over with one new provider value.
  - Redsys's per-payment links (PayGold) were the alternative. They need the bank to switch them on, and a call per try.
- **A Redsys try calls nothing, and is never reused.**
  - The signed form is the request, so every «Pagar» makes a new order number. Redsys refuses an order number twice.
  - A wrong key would only show on Redsys's own page, after the customer has left. So the API checks its setup when it reads its config, and asks Redsys's query service now and then whether the key works. If it doesn't, Redsys counts as unavailable and Stripe takes the payment.
- **Two signature versions, no cryptography of our own.**
  - The form and the REST refunds are signed with `HMAC_SHA512_V2`, Redsys's current version (AES and HMAC-SHA512, all in WebCrypto).
  - The query service takes only `HMAC_SHA256_V1`, whose key is derived with 3DES. WebCrypto has no 3DES, but workerd's `node:crypto` does (checked).
  - Both are tested against Redsys's published examples.
- **Refunds are never sent blind.** Redsys has no idempotency key, and refunds a repeated request a second time. The outbox records that it's trying before the first call, and asks the query service before any retry, as with PAYCOMET.
- **The fallback is still Stripe.** `paymentProviderChanged.provider` stays `stripe`. PAYCOMET is never the fallback for Redsys: it's the same bank and support, and Stripe needs no second redirect.

## Consequences

- **The contract grows only by values and optional fields.**
  - `PaymentProvider` and `Refund.route` gain `redsys`.
  - `Payment` gains `redsysOrder`.
  - The public event gains `redsys` (`{ livemode }`), present while the event pays on Redsys.
  - No route changes shape, and no closed field in a stream message gains a value.
  - None of the new values goes out until an event pays on Redsys, and quina updates its copy before that.
- **Two Sabadell products, two names.** Customers read «la pàgina segura del Banc Sabadell» for both. Members read «Redsys» and «Paycomet», after each bank panel.
- **Sabadell's default limits must go before the event.** They block a payer's IP or card after 3 payments in 24 hours, and most customers share the venue's Wi-Fi.
- **Tap to Pay, Stripe's Terminal app, cash and the Datàfon don't change.**

Decided on 7 Dec 2026, by the user.
