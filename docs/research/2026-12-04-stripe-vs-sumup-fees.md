# Stripe vs SumUp: fees for a €3,000 night (4 Dec 2026)

Asked by the user: what each would cost if the Quina sells about €3,000. This follows `2026-12-01-payment-providers.md`. Update, 5 Dec: the user chose PAYCOMET through Sabadell for online payments, with Stripe kept (ADR 0015, `docs/plan-paycomet.md`). Update, 7 Dec: Sabadell also sells a TPV Virtual on **Redsys**, which the user made the default, with PAYCOMET and Stripe kept (ADR 0017, `docs/plan-redsys.md`, `2026-12-07-redsys-sabadell.md`). The section «Banco Sabadell's TPV Virtual, explored» below is corrected.

## Rates (Spain, standard pricing, checked 4 Dec 2026)

| | Stripe | SumUp |
|---|---|---|
| In person, Tap to Pay, EEA cards | 1.4% + €0.10, plus €0.10 per Tap to Pay authorisation = 1.4% + €0.20 | 1.49% (Pago por uso) |
| Online, EEA consumer cards (Apple Pay, Google Pay too) | 1.5% + €0.25 | 1.95% (one block on the payment-links page still says 2.50%) |
| Online, EEA premium or business cards | 2.8% + €0.25 | 1.95% |
| Tarifa Plana, in person | — | €25/month: 0% on EEA consumer cards up to €2,500/month, then 0.79%; premium, business, non-EEA and Amex 1.49% |
| Pagos Plus, in person | — | €19/month: 0.75% on Spanish cards; premium, international and Amex 1.49% |
| Dispute | €20 | €10 |

- Neither provider gives back the fee on a refund.
- SumUp doesn't say outright that Tap to Pay counts towards Tarifa Plana's 0% band. Ask before subscribing.

## Simulations

Model: card money = sales × (1 − cash share). Stripe's fixed part = number of payments × €0.20 in person or €0.25 online. 5% of cards are premium, business or foreign.

| €3,000 night | Card payments | Stripe | SumUp, Pago por uso | SumUp, Tarifa Plana | SumUp, Pagos Plus |
|---|---|---|---|---|---|
| 20% cash, 40% of card online, average €8 in person and €12 online | 260 | €91 (€56 fixed) | €40 | €45 | €49 |
| No cash, all Tap to Pay, average €8 | 375 | €117 | €45 | €30 | €43 |
| No cash, all online, average €12 | 250 | €109 | €59 | €84 | €78 |
| As the first, but small rounds (€4 in person, €6 online) | 520 | €147 | €40 | €45 | €49 |
| As the first, but mostly cartrons (€18 in person, €22 online) | 124 | €62 | €40 | €45 | €49 |

- Break-even, by average payment: in person Stripe is cheaper only above about €222 a payment, online above about €65. Our menu runs €1.50–€15.
- A €1.50 water by Tap to Pay costs €0.22 on Stripe (14.7%) and €0.02 on SumUp (1.5%).
- SumUp saves roughly €20–110 a night, about €50 in the likely mix.

## Why it doesn't change the Quina

- Tap to Pay in the member app, online payments in the customer app, and quina's payments are all built on Stripe.
- Moving them would need new SDKs, SumUp's account check for the association, and Apple's Tap to Pay review again, all before 27 Dec.
- A no-code option exists: members could take cards in SumUp's own app and record them as Datàfon (`externalTerminal`). That means typing the amount twice, and nothing gets matched automatically.

## Features: what comandes uses from Stripe that SumUp lacks or does less well

| What comandes does now (Stripe) | SumUp |
|---|---|
| Tap to Pay through Stripe's official React Native SDK and its Expo plugin | No React Native or Expo SDK for in-person payments; its React Native SDK is an online checkout in alpha. We'd write our own Expo module over the iOS SDK and the separate Android Tap to Pay SDK (Maven credentials on request, minSdk 30, ours is 26) |
| Phones get short-lived connection tokens from our API; members never sign in to Stripe | The iOS SDK takes a user-scoped OAuth token (authorization code flow) or SumUp's login screen. The Android Tap to Pay SDK takes an OAuth token or an API key from the app. Tap to Pay activation is blocked on employee (sub-account) logins, and is needed once per account per phone (45 s or more). Merchant tokens (15 min, checkout only) exist, but the docs name no SDK that accepts them |
| The server creates each PaymentIntent (amount, order in metadata); the phone only confirms it | The phone sends the amount and our `foreignTransactionID`; the server checks afterwards through the Transactions API |
| Signed webhooks for payments, failures and refunds (`payment_intent.*`, `charge.refunded`, `refund.*`) | One webhook, `CHECKOUT_STATUS_CHANGED`, for online checkouts only, unsigned (re-fetch to verify). Nothing for Tap to Pay, app payments or refunds: we'd poll |
| Backup: Stripe's Terminal app; the order number in its note reaches the webhook and attaches the payment to its order; managers attach the rest («unmatched») | SumUp's own app has team members, but its payments send no webhook. Matching would mean polling transactions; whether its note reaches the API wasn't checked |
| Terminal Operator role: take payments only, no refunds, no Dashboard | Team roles exist; what a cashier can't do wasn't confirmed |
| Online: Express Checkout Element (Apple Pay and Google Pay buttons in our cart) plus the Payment Element, one integration, used by the customer app and quina | Payment Widget (card, Google Pay; Apple Pay through the widget is mentioned but not detailed), or Apple Pay JS and the Google Pay API built by us. Needs a Google merchant id and domain onboarding |

Same on both: partial refunds by API, several payments per order, sandbox accounts, Tap to Pay on iPhone and Android, no offline Tap to Pay.

## Online only: cheaper providers with Apple Pay and Google Pay buttons on our own page

Asked by the user after Banco Sabadell said its offer, Paycomet, has neither wallet. A first pass covered a dozen providers; the user found it too thin, so a second pass (four parallel searches: large banks, cooperative and ethical banks, payment companies, platforms and non-profit programmes) covered about 60. Claims that change the ranking were rechecked on official pages ("checked").

Per event, at an average online payment of €12, with that month's fixed fees (setup fees left out):

| Provider | Fee on €10 | €1,000 online | €3,000 online | Apple Pay / Google Pay on our page | Fixed costs | Status |
|---|---|---|---|---|---|---|
| Stripe (now): 1.5% + €0.25 | €0.40 | €36 | €108 | Both, one element | none | checked |
| Coop bank on Redsys, e.g. Caixa d'Enginyers: ~0.35%, negotiated | ~€0.04 | ~€4 | ~€11 | Both through Redsys's direct integration, once the bank switches them on | Caixa d'Enginyers fee book: at most €25 setup, €48 a year | rate estimated from expired deals |
| Banco Sabadell, Paycomet: 0.40% + €0.06 | €0.10 | €9 | €27 | Apple Pay: Paycomet's REST API returns a button for our page (checked). Google Pay: only inside Paycomet's iframe form; native "soon" (checked) | €9 in a month under 20 payments and €4,000 | price read by a search agent; Sabadell's page refused our fetch. **7 Dec:** checked on the page, with a €0.12 minimum and €0.02 fraud scoring per operation: €12 and €35 (`2026-12-07-redsys-sabadell.md`) |
| Banco Sabadell, Redsys (added 7 Dec) | as Paycomet, unconfirmed | | | On Redsys's page once the bank enables them; nothing on our page | as Paycomet | `2026-12-07-redsys-sabadell.md` |
| BBVA: 0.40% (min €0.04) + €0.10 | €0.14 | €17 | €37 | Both, Redsys direct | €100 setup; €25 in a month with no sales, €5 under €2,500 | BBVA fee schedule, Epígrafe 17 |
| Monext Pack Start: 0.90% + €0.10 | €0.19 | €17 | €52 | Both; Monext validates the Apple merchant | none (checked) | French; Spanish onboarding unconfirmed |
| CaixaBank Addon Payments: 0.9%, min €0.19 | €0.19 | €16 | €48 | Apple Pay only inside its JS cashier; Google Pay not documented | none | |
| Paylands Start: from 0.60% + €0.15 | €0.21 | €19 | €56 | Both; Paylands validates the Apple merchant, we host the domain file (checked) | none; Flat plan €20/month covers the first €2,000 | associations not among its listed business types |
| Getnet Básica (Santander): 0.40% + €0.18 | €0.22 | €19 | €57 | Both, Redsys direct (Santander's Redsys pages, checked) | none, no inactivity fee | the rate reads as physical terminals; online unconfirmed. Santander account |
| SumUp: 1.95% | €0.20 | €20 | €59 | Both | none | checked |
| Sipay: 0.60% + €0.10 | €0.16 | €24 | €53 | Both; Sipay's Apple merchant id | plan €10–15/month | checked |
| Paypercut: 1.29% + €0.10 | €0.23 | €21 | €64 | Both, Stripe-like express checkout | none | Spain not named on its pricing page |

- **Redsys direct integration** (BBVA, Santander/Getnet, Caixa d'Enginyers, Caja Rural, Laboral Kutxa, Cajamar): our own Apple merchant id, merchant identity certificate and payment processing key (entered in the Redsys portal); our server validates the Apple merchant; the token goes in `DS_XPAYDATA` with `DS_XPAYTYPE` and `DS_XPAYORIGEN=WEB`. Google Pay with `gateway: 'redsys'` and the bank's merchant code; Google approves production. The bank must switch each wallet on. Notifications to `Ds_Merchant_MerchantURL` are signed: HMAC-SHA256 with a per-order key derived by 3DES, which WebCrypto lacks, so Workers need a small JS implementation.
- **Cecabank banks** (Unicaja, Ibercaja, Abanca, Colonya, Caixa Ontinyent): wallets only on Cecabank's payment page.
- **Ruled out:** PayPal (1.20% + €0.35), Braintree (1.9% + €0.30), Shopify Payments (only through Shopify Checkout), Wix, WooPayments (Stripe's rate), Amazon Pay, MONEI, Mollie, Square (all €0.25 fixed), Viva.com (2.19% + €0.24), myPOS, Airwallex (€19/month, associations not listed), Adyen and other sales-led acquirers (minimum invoices), Paysera (hosted page only, funds held 3 days), Revolut (no Spanish associations), Lemonway (marketplace pricing), ING and Openbank (no merchant products), Stripe's non-profit discount (needs 80% donations).
- **Non-profit programmes** (Teaming, Bizum donations, migranodearena) take donations only, not sales. No Spanish bank has a standing reduced card rate for non-profits, only negotiated deals (Sabadell's third-sector offer, 0.30% with a €0.07 minimum, expired 31 Dec 2024).
- **Ask before choosing:** accepts a Spanish *asociación*; selling bingo cards isn't a restricted category; the online rate for Spanish consumer cards with no fixed fee; monthly, idle and setup fees; Apple Pay and Google Pay with our own buttons (for Redsys banks: «Apple Pay y Google Pay (X-Pay) con integración directa REST en el TPV virtual Redsys»).
- Sources, second pass: https://docs.paycomet.com/en/recursos/espec/applepay · https://docs.paycomet.com/en/recursos/espec/googlepay · https://www.bancsabadell.com/bsnacional/en/business/tpv/tpv-virtual/ · https://paynopain.com/en/payment-gateway-fees-pricing/ · https://docs.paylands.com/en/docs/wallets/wallet-applepay · https://www.getnet.net/es/tarifas/basica · https://sis-d.redsys.es/websantander/applePay.html · https://paypercut.com/pricing · https://www.monext.com/pricing · https://www.caixaenginyers.com/documents/20143/1452113/06-Tarjetas+y+utilizaci%C3%B3n+de+cajeros.pdf · https://www.caixaenginyers.com/es/banca-institucional · https://comercios.ceca.es/webapp/ConsTpvVirtWeb/ConsTpvVirtS?modo=inicio · https://www.unicajabanco.es/content/dam/unicaja/documentos/folleto_tarifas_epigrafe8.pdf · https://clientes.kutxabank.es/default/documentos/tpv/TPV_PC_CLIENTE_1116.pdf · https://docs.globalpayments.es/en/docs/addon-payments/integrations/alternative-payment-methods/apple-pay-integration · https://www.paypal.com/es/business/paypal-business-fees · https://support.stripe.com/questions/fee-discount-for-nonprofit-organizations · https://www.shopify.com/legal/terms · https://ce-madrid.es/wp-content/uploads/2024/05/Beneficios_Entidades_CEM_Convenio_Banco_Sabadell_CEM_2_.pdf
- Sources, first pass: https://sipay.es/precios/ · https://developer.sipay.es/docs/documentation/online/selling/wallets/gpay/ · https://developer.sipay.es/docs/documentation/online/selling/wallets/apay/ · https://www.bbva.es/empresas/productos/tpv/tpv-virtual.html · https://www.bbva.es/content/dam/public-web/bbvaes/documents/legal/tarifas-y-contratos/epigrafe-17-tarjetas-credito-debito-prepago.pdf · https://desarrolladores-tpv-virtual-bbva.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-apple-pay/ · https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-google-pay/ · https://docs.monei.com/manage-account/monei-fees.md · https://www.mollie.com/es/pricing · https://squareup.com/es/es/pricing · https://sincomisiones.org/tpv-virtual/plataformas/santander · https://globalpayments.es/pagos-online/tpv-virtual/

## Banco Sabadell's TPV Virtual, explored

Sabadell offered the association its «TPV Virtual». A pasted comparison from elsewhere described it as Redsys-based, with Redsys's InApp SDKs. ~~It isn't: Sabadell's own page says the funds are held by PAYCOMET, and every 2026 source puts Sabadell on PAYCOMET (Sabadell's since 2018; the sale to Nexi fell through). Redsys's docs don't apply~~, and InApp is for native apps, while our customers pay in a web page.

**Corrected on 7 Dec** (`2026-12-07-redsys-sabadell.md`, after Sabadell told the user first-hand it can set up Redsys):
- **What stays true:** legally every Sabadell terminal is PAYCOMET's. Sabadell carved its acquiring business into PayComet S.L.U. (BORME-C-2023-6373), it's been in force since January 2024, and the sale to Nexi never closed. The marketing page describes only PAYCOMET's own gateway.
- **What was wrong:** Sabadell sells **two** gateways. Its developer portal (https://www.bsdev.es/es) documents a current **«TPV Virtual Redsys»**, on Redsys's own endpoints, with a Sabadell-branded Redsys admin module. And Sabadell owns 9.9% of Redsys. So Redsys's docs do apply to that product, and «a Redsys bank as a third provider» turned out to be Sabadell itself.
- **The price** below is now read on Sabadell's page itself (with curl; WebFetch gets a 403). It adds a **€0.12 minimum per operation** and **€0.02 fraud scoring**. So at €12 a payment it's €0.14, not €0.108: about €12 on €1,000 and €35 on €3,000. The page doesn't say whether these prices are for PAYCOMET's gateway, Redsys's, or both.

- **What it is:** the bank's online card payment service, what Stripe does for the customer app: a card form, Apple Pay, Bizum on our page; the money lands in the Sabadell account. Only for Sabadell customers; the association already has Sabadell card terminals (Datàfon).
- **Price (Sabadell's page, read through search excerpts; direct fetches answer 403):**
  - 0.40% + €0.06 a payment, no maintenance fee. Third-party sites add a €0.12 minimum a payment.
  - Or €17/month flat up to €2,000 a month (third parties: 1.10% + €0.06 above that); a second TPV €3/month.
  - **€9/month for an "inactive" TPV**, worded «mínimo de 20 operaciones/mes o una facturación inferior a 4.000 €/mes». Read one way, every month without an event costs €9; read the other, even an event month under €4,000 does.
  - Bizum 0.40% (min €0.15); Amex apart; 0.50% when the customer pays in a foreign currency.
  - Third-sector line («Instituciones Religiosas y Tercer Sector»): agreements show 0.30% (min €0.07), first TPV free, **no inactivity fee**; one edition expired 31 Dec 2024. The user says the association is already on it: its Sabadell terminals pay no inactivity fee. Confirm the virtual TPV gets the same terms.
- **What PAYCOMET does for our case:**
  - Card form in our page: JET-IFRAME (PAYCOMET's fields embedded; card data never touches us), or its full-screen or iframe form. 3-D Secure handled.
  - **Apple Pay: yes, on our own page.** `POST rest.paycomet.com/v1/payments/applepaybutton` returns the button's HTML and JS; we host Apple's domain file, PAYCOMET configures it. PAYCOMET's marketing page says Apple Pay is «only available for private companies», not freelancers or individuals: an association is a private legal entity, but ask. PAYCOMET's own price list shows Apple Pay at «€0.09 + card processing fees»; ask whether Sabadell charges that.
  - **Google Pay: only inside PAYCOMET's iframe form**, which can sit in our page; a native button in our cart is «SOON» («PRÓXIMAMENTE» in the Spanish docs; the pages carry no date). Source: https://docs.paycomet.com/en/recursos/espec/googlepay. PAYCOMET's product page doesn't list Google Pay at all.
  - **What the form looks like** (example template on https://docs.paycomet.com/en/tarjetas/iframe, footer «PAYCOMET by Banco Sabadell»): card number, expiry and CVC in one row; «Pagar con tarjeta de crédito 1,00€»; «o»; a Click to Pay strip (Mastercard, Visa); a black «Comprar con Apple Pay» button; «¿O prefieres otro método de pago?» with tiles (Bizum, Instant Credit, Multibanco, PayPal, Klarna, EPS, Skrill, QIWI) and a method finder. Google Pay isn't in the example; the docs say it joins the list once activated. Its look is set in the panel (Terminales › Formulario de pago) with CSS.
  - Bizum: yes.
  - Notifications: a POST to our notification URL with `NotificationHash` = SHA-512 of the operation's fields and `md5(password)`. WebCrypto has no MD5, so Workers need a small JS one.
  - Refunds: full and partial (API and panel), free.
  - Test: a sandbox account on request, with documented test cards.
- **Per event, online, average €12** (Stripe: €36 on €1,000, €108 on €3,000): €1,000 → €9 (€10 with the €0.12 minimum); €3,000 → €27. The flat plan is worse at both (€17, about €33).
- **Over a year the €9 fee decides it:** with one event a year and €9 in the other eleven months, €1,000 online costs about €108 against Stripe's €36. It pays off with several events a year, or with the third-sector terms.
- **To ask Sabadell:** the third-sector terms for an *asociación*; the exact condition of the €9 fee and whether it's waived; the minimum per payment; Apple Pay for an association and its fee; Google Pay in the iframe and when the native button comes; Bizum's price; a sandbox account and REST API key; whether selling bingo cards is allowed.
- Sources: https://www.bancsabadell.com/cs/Satellite/SabAtl/TPVs_para_el_comercio_electronico/1191332200922/es (via search excerpts) · https://www.bancsabadell.com/bsnacional/en/business/tpv/tpv-virtual/ · https://sincomisiones.org/tpv-virtual/plataformas/sabadell · https://finantres.com/tpv-sabadell/ · https://www.rankia.com/blog/autonomos-y-emprendedores/7025671-tpv-banco-sabadell · http://cloud.fundaciones.org/ecm-docs/convenio-sabadell-oferta-financiera-asociadas · https://www.paycomet.com/tpv-virtual · https://www.paycomet.com/en/payment-methods/apple-pay · https://docs.paycomet.com/en/recursos/espec/applepay · https://docs.paycomet.com/en/recursos/espec/googlepay · https://docs.paycomet.com/en/inicio/seguimiento · https://docs.paycomet.com/en/recursos/testcards · https://docs.paycomet.com/en/recursos/codigos-de-error · https://pagosrecurrentes.com/blog/banco-no-activa-pagos-recurrentes

## Moving online payments to PAYCOMET, with Stripe in parallel: how hard

Asked by the user: PAYCOMET (through Sabadell) wherever it reaches, SumUp or Stripe where it doesn't, Stripe kept working to switch back.

**What PAYCOMET's API offers** (OpenAPI spec https://rest.paycomet.com/swagger.yaml, v3.26.0, checked; docs; PAYCOMET's own plugins on GitHub):
- `POST /v1/form` → `challengeUrl`, PAYCOMET's hosted form for one order and amount, with `urlOk`/`urlKo`; `/v1/payments/{order}/info` (state 0/1/2); `/v1/payments/{order}/refund` (partial: a smaller amount, needs the `authCode`); `/v1/payments/search`; `/v1/payments/bizum-request` (Bizum request-to-pay to a phone number). Auth: `PAYCOMET-API-TOKEN` header. No idempotency key: a fresh order reference per attempt, `/info` before any retry.
- **In our page (corrected on 5 Dec, after the user pointed at the docs):**
  - **Card:** PAYCOMET's form from `/v1/form` in an iframe in our sheet (card fields and 3-D Secure inside it; docs allow iframing with `sandbox="allow-top-navigation allow-scripts allow-same-origin allow-forms"`, so the end is likely a top navigation to `urlOk`), or JET-IFRAME fields in our own layout (`/v1/cards` then `/v1/payments`; a 3-D Secure challenge comes back as a `challengeUrl` to send the customer to). Our payments are under €30, so `scaException` with the low-value exemption can make most of them frictionless; the bank decides.
  - **Apple Pay: our own button, no redirect.** PAYCOMET's Magento 2 plugin shows how (`view/frontend/web/js/view/payment/method-renderer/apm/applepay/payment-method.js`, `Model/Apm/Applepay/PaymentMethod.php`): our `ApplePaySession`; in `onvalidatemerchant` our server calls `POST /v1/payments/applepaybuttoninfo` (order, amount, urlOk/urlKo, domain) and gets `applePayConfig` (`domain`, `sessionToken`, `session`, `accountId`, `productId`); the browser fetches `https://{domain}/gateway/applepay_check.php?ss={sessionToken}` for the merchant session (PAYCOMET validates with its own Apple merchant id); `onpaymentauthorized` posts the token to `https://api.paycomet.com/gateway/xpay.php` (`payload`, `origin: ApplePay`, `accountId`, `productId`, `action: pay`, `session`) and gets `data.url`. None of these three is in the OpenAPI spec: ask PAYCOMET to confirm they're supported. We host PAYCOMET's domain file on each domain. WooCommerce uses the older `/v1/payments/applepaybutton`, which returns HTML with inline jQuery.
  - **Google Pay:** in PAYCOMET's form (docs: iframe or full screen, with `allow="payment"`). Their WooCommerce, PrestaShop and Magento plugins send `excludedXpays: ["all"]` in iframe and JET modes (checked in woocommerce-paytpv.php: modes 0 Iframe and 2 Jet Iframe; only 1 «Paycomet (Full Screen)» keeps them), so whether it shows when iframed needs a sandbox test; if not, a Google Pay button opens the full-screen page. Native: «SOON».
  - **Bizum:** in the form, or request-to-pay from our page (`/v1/payments/bizum-request` with the customer's phone).
- Notifications: a form POST per terminal (one URL each, so staging needs its own sandbox terminal), `NotificationHash` = SHA-512 with `md5(password)` (Workers' `crypto.subtle` does MD5 as a non-standard digest), no documented retries or timestamp: poll `/info` for pending payments.
- **In person: nothing for cards.** Not among Apple's Tap to Pay providers for Spain; Sabadell's SoftPOS is an Android app with no SDK, intent or API; no terminal API. Bizum request-to-pay is the only in-person PAYCOMET method.
- Risks: `originalIp` with per-IP fraud filters (a venue's shared Wi-Fi or carrier NAT); Apple Pay «only for private companies»; the payment pages must show the seller's NIF, address, phone and email (served from config, never committed).

**Google Pay vs autofill, and one redirect for everything (asked 5 Dec):**
- Chrome on Android fills card forms with the cards saved in Google Pay / Wallet («Save and fill payment methods»; the CVC is filled only if saved, after a screen-lock check). Sources: https://support.google.com/googlepay/answer/142893?hl=en&co=GENIE.Platform=Android · https://support.google.com/chrome/answer/16579565?co=GENIE.Platform%3DAndroid
- Across frames Chrome fills only fields of the same origin as the one tapped (https://chromium.googlesource.com/chromium/src/+/refs/tags/122.0.6261.86/docs/security/autofill-across-iframes.md; the `autofill` permissions-policy feature that would lift it isn't on by default). JET's split form (number and CVC in PAYCOMET's frames, name and expiry in ours) fills in two taps; PAYCOMET's own form, iframed or full-screen, in one.
- PAYCOMET's form with Google Pay is the whole form: card fields on top, wallet buttons, other methods (the example template on https://docs.paycomet.com/en/tarjetas/iframe). `excludedXpays` can hide Apple Pay and Click to Pay; nothing documented hides the card fields.
- The user's alternative, «Pagar ara» redirecting to PAYCOMET's page with every method and «Pagar després»: the least code and clutter, Google Pay, card with one-tap autofill, Bizum and 3-D Secure all on a page people in Spain know from bank checkouts, and quina needs only a redirect. The cost is a page load each way, and Apple Pay going from one tap to three. Proposed: ship the redirect first, then add our own Apple Pay button on Apple devices once PAYCOMET confirms its Apple Pay calls; no JET.

**The plan it gives:**
- Customer app and the pay QR (the member's QR opens the customer app's pay page): an Apple Pay button in our cart (no redirect), PAYCOMET's card form in a sheet in our page, Google Pay inside that form if it shows when iframed (else one redirect), Bizum in the form. The order is placed when the customer starts paying (`awaitingPayment`, as now) and the order page already follows it live.
- Stripe stays: quina's Elements flow and API clients keep Stripe untouched; each event picks its online provider (a manager setting), so switching back is instant. In person: Stripe Tap to Pay (built), the Stripe Terminal app, Sabadell's terminals and optionally SumUp's own app as Datàfon. SumUp in our app needs a native module and Apple's Tap to Pay review again: not before 27 Dec.
- Work: API about 3 days (client, provider per event, PaymentDoc fields, notification route and room command, polling, refunds, tests), customer app about 1 day (a `PaycometPay` payer in `Payer.svelte`'s seam, return and failure states), member app almost nothing. Critical path: Sabadell's contract, a sandbox terminal and a production one, Google Pay and Bizum switched on, per-IP filters relaxed.

## Sources

- https://stripe.com/en-es/pricing · https://stripe.com/en-es/terminal
- https://www.sumup.com/es-es/precios/ · https://www.sumup.com/es-es/datafono-solo-lite/ (Tarifa Plana terms) · https://www.sumup.com/es-es/enlaces-pago/
- https://help.sumup.com/hc/es/articles/360007747513-Procedimiento-para-contracargos-de-SumUp (chargebacks)
- https://finantres.com/tap-to-pay-sumup/ (third-party, Tap to Pay at 1.49%)
- SumUp developer docs: https://developer.sumup.com/terminal-payments/sdks/ · https://developer.sumup.com/terminal-payments/sdks/ios/authentication/ · https://developer.sumup.com/terminal-payments/sdks/ios/payments/ · https://developer.sumup.com/terminal-payments/sdks/ios/tap-to-pay/ · https://developer.sumup.com/terminal-payments/sdks/android/tap-to-pay/ · https://developer.sumup.com/tools/authorization/merchant-tokens/ · https://developer.sumup.com/online-payments/webhooks/ · https://developer.sumup.com/online-payments/checkouts/card-widget/ · https://developer.sumup.com/online-payments/apm/apple-pay/ · https://developer.sumup.com/online-payments/apm/google-pay/ · https://developer.sumup.com/api/transactions/refund/ · https://developer.sumup.com/online-payments/sdks/react-native/
- Interactive simulator: https://claude.ai/artifact/41JuJX8ZXtXc9uVxiLqHDQ (private to the user)
