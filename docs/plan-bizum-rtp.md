# Bizum from our own page (Redsys's «request to pay»): the plan

Decided by the user on 14 Dec 2026 (plan.md › Decisions log, 14 Dec, «Bizum from our own page»), and later that day made **the main and default way to pay** on Redsys's events. Built on 14 Dec, uncommitted until the user approves it. Redsys itself is ADR 0017 and `docs/plan-redsys.md`; this plan adds to it and changes nothing that works today: cards and Bizum on Redsys's page, PAYCOMET, Stripe, and requests that name no provider (quina's player today) still paying with Stripe.

Sources are in brackets and listed under References.

## What it is

- The customer types their mobile on comandes' page. comandes asks Redsys to send a Bizum payment request to it («request to pay», RTP, over REST), and Bizum pushes it into the customer's bank app, where they approve it with the bank's own step (fingerprint, PIN or SMS code) [guide §4] [bizum-shop].
- The order page waits, with Bizum's 4 minutes counting down [bizum-shop] [stripe-bizum] [checkout-bizum], and turns paid live when Redsys's notification (or its query) says so.
- **Bizum comes first** on every event that pays on Redsys. The card stays, one tap below, on Redsys's page, which still offers Bizum too: comandes never sends `DS_MERCHANT_PAYMETHODS` for the card, so the page shows every method the terminal has.
- Redsys's page is also where every case that can't be a request to pay goes, so the customer never hits a dead end (below).

## Why Bizum first

- **The crowd has it.** Bizum had 30.6 million users and 105.6 million online purchases in 2025 [forbes-2025]. Every big bank around Begur offers Bizum with a push in its own app (the table below); CaixaBank, BBVA and Sabadell hold 74 % of Catalonia's branches [acco], and Begur's own branches are CaixaBank's and Sabadell's [sucursales].
- **The card is slower here.** Sabadell's terminals have no Apple Pay or Google Pay (status.md › Redsys: settled by support), so a card means typing 16 digits and a 3-D Secure step on Redsys's page. Bizum from our page is a number typed once a night, then one tap and an approval in the bank's app.
- **Request to pay is where Bizum is going.** Bizum's own rules call it «the target experience that all users will have», and the four-digit «Clave Bizum» is being discontinued [bizum-rules]. Redsys says «la práctica totalidad» of users have it [redsys-bizum].
- **Visitors without Bizum** (tourists, foreign cards: Bizum needs an `ES` or `AD` IBAN [bde-bizum], and cross-border shop payments between Bizum and its European peers come in 2027 at the earliest [ecd]) see «Pagar amb targeta» right under Bizum, as big as a button can be. «Pagar ara» says «Bizum o targeta».

How top Spanish checkouts lay it out: Bizum's own hosted screen asks for the phone with «No olvides tener tu móvil a mano», then «Finaliza el pago con la APP de tu banco» with a countdown, «No he recibido la notificación de mi banco» and «Ya he completado el pago en mi app» [cajamar-infographic]. Stripe and Checkout.com collect the phone on the merchant's page and wait 4 minutes [stripe-bizum] [checkout-bizum]. comandes does the same, in Catalan.

## The customer's flow

### The cart («La cistella»), «Com pagues?»

- «Pagar ara» · «Bizum o targeta» (selected by default, as today), or «Pagar en recollir-la» within the unpaid limits.
- Under the terms, a card **«Paga amb Bizum»**:
  - **«El teu mòbil»**: `type="tel"`, `inputmode="tel"`, `autocomplete="tel"` (the phone's autofill offers the customer's own number), no placeholder (it read as a number already typed), formatted as `600 00 00 01` once whole. Spanish numbers with or without `+34`, `0034` or `34`, spaces and dashes; numbers from abroad with `+` and their country code (Bizum takes them while the account is Spanish [bde-bizum] [bizum-rules]).
  - Or, with a number kept from earlier tonight: **«600 00 00 01»** and **«Canviar»**.
  - **«Pagar 12,50 € amb Bizum»** (the primary button), and under it «T'arribarà un avís a l'app del teu banc.»
  - «El recordarem unes hores en aquest mòbil.», or once kept: «Recordat unes hores en aquest mòbil. Oblida'l».
- Then an outlined **«Pagar amb targeta»**, «A la pàgina segura del Banc Sabadell.» It's today's «Pagar» on Redsys's page.
- A bad number: «Revisa el número: un mòbil, o amb el prefix si no és d'Espanya.» in place, the field marked invalid, nothing sent.

### «Pagar amb Bizum»

1. The cart places the order on Redsys as today (`paymentProvider: 'redsys'`), or takes the one it placed before that still waits, then sends the request.
2. **Sent:** the order page, which shows:
   - the big card «Accepta el Bizum» · «Obre l'app del teu banc i accepta el pagament.»;
   - a card with a ringing phone, «Tens 3:58» (Bizum's 4 minutes) and «Enviat al 600 00 00 01»;
   - «No m'arriba», which opens «Obre l'app del teu banc: el trobaràs a Bizum. Si no hi és, torna-l'hi a enviar o paga amb targeta.», «Tornar a enviar» and «Pagar amb targeta».
3. **Approved in the bank's app:** the stream says it's paid: the usual celebration and haptic, then the order with its number.
4. **Rejected in the app:** «No s'ha pogut pagar» · «La comanda encara t'espera.», with Bizum again («Tornar-ho a provar», the number kept, «Canviar») and the card.
5. **Not answered in 4 minutes:** «No s'ha acceptat a temps» · «La comanda encara t'espera.», the same two ways to pay. The API fails the try at 4½ minutes; if the bank approves it after all, it still pays.

### Where Redsys's page takes over (no dead ends)

| What Bizum answers (code) | What the customer sees | What comandes does |
|---|---|---|
| Sent (`BIZ00000`, `Ds_Response` 9998) | «Accepta el Bizum», the countdown | Waits for the notification; asks the query at 6, 12, 20, 30, 45, 60, 90 s, 2, 3 and 4½ min, then 15 and 30 min |
| Their bank takes no requests to pay (`BIZ00202`) | «Obrint Bizum…», then Redsys's page straight on Bizum with their number filled in: «Continuar amb la compra» | A new try (the refused start used its order number up: sis-t lists it `F`/`9800`), `PAYMETHODS` `z`, `DS_MERCHANT_BIZUM_MOBILENUMBER` |
| Bizum wants its own confirmation (`BIZ00233`) | «Obrint Bizum…», then Bizum's page, which sends an SMS code | The same try and order number, `PAYMETHODS` `z`, `DS_MERCHANT_BIZUM_IDOPER` [guide §9.1] |
| No Bizum on that number (`BIZ00009`) | «Aquest número no té Bizum. Revisa'l o paga amb targeta.» in place | Nothing created; the order waits for another number or the card |
| Any other refusal (`BIZ…`, or the terminal's own `SIS0xxx`) | «Obrint Bizum…», Redsys's page on Bizum, number filled in | A new try; a terminal that refused (`SIS0xxx`) is left alone for 10 minutes |
| No answer (a timeout, a 5xx) | «Accepta el Bizum» | Treated as sent: the request may be on the phone. The query decides |
| Too many requests (our limits) | «Massa intents. Paga amb targeta.», the focus on the card | Nothing sent (`rateLimited`) |
| Requests to pay switched off (`REDSYS_BIZUM_REQUEST=off`) | «Obrint Bizum…», Redsys's page on Bizum | No request; a page try |
| The event left Redsys meanwhile | Stripe's form, «Paga aquí mateix» | `paymentProviderChanged`, as for the bank's page |

**No lookup first.** Redsys's guide offers a lookup (`checkRtpUsuario`) before the start, and recommends it. The start's own answer says the same thing, one call sooner, and sis-t confirms it: at 12,50 € the lookup says `KO`/`BIZ00000` and the start `BIZ00202`; at 20 € both say `BIZ00009`. On sis-t the backup amounts (75–85 €) fail the lookup (`BIZ00009`) but get `BIZ00233` from the start, so a lookup first would make the mandatory backup path untestable. A lookup also leaks whether a number has Bizum just as the start does, so it would need the same limits.

## What sis-t answers (Sabadell's test terminal, 14 Dec, measured)

Through the local API (`wrangler dev --local-protocol https`, Sabadell's test terminal, Redsys's public test key), the customer app in headless Chrome, test phone `700 000 000`:

| Amount | Start | Then | comandes |
|---|---|---|---|
| 1,50 € | `BIZ00000`, 9998, in 0.2–0.6 s | Query `F`/`0000` within a few seconds | Paid by the polling at 6–12 s |
| 6,00 € | `BIZ00000`, 9998 | Query `F`/`0184` | «No s'ha pogut pagar», then paid on another try |
| 12,00 € | `BIZ00202`, 9800 | — | Redsys's page opened **straight on Bizum, in Catalan, with «700 000 000» filled in**; «Continuar amb la compra» authorised it (`F`/`0000`) and the order turned paid |
| 20,00 € | `BIZ00009`, 9800 | — | «Aquest número no té Bizum…» |
| 75,00 € | `BIZ00000` (the 75–80 € range starts above 75,00) | `F`/`0000` | Paid |
| 76,00 € | `BIZ00233`, 9998, `Ds_Bizum_IdOper` and backup HTML/template | Redsys took the backup form (no SIS error), then ended it at once: `F`/`9475` | Fails; see below |

- `DS_MERCHANT_PRODUCTDESCRIPTION` is accepted by the RTP start. A number from abroad (`+447700900123`) gets `BIZ00009` on sis-t.
- **The backup couldn't be completed on sis-t.** With comandes' form, with the guide's exact minimal fields, and with the mobile added, Bizum's test host answers its first-factor request at once with a redirect back, and Redsys ends the try with 9475 (SIS0475, «El idOperación de la respuesta de la petición de Autenticación de PPII es nulo» [monei-errors]). It's sis-t's backup simulator, not the form: the guide's own fields fail the same way. comandes' part is tested against the fake (Workers pool and the local fake page). To check on the live terminal, or ask Redsys.
- **sis-t's Bizum page never returns to the shop**: after «Continuar amb la compra» it lands on `controlAutenticacionPpii`, which only runs `window.close()`. The payment is authorised (`F`/`0000`), and comandes' polling and return pay the order; the review capture goes to the try's `…/return/{ref}/ok` from there, as Redsys's live page does.
- **Notifications can't reach a laptop**, so locally the query (`Monitor`) and the polling carried every result. On staging and production Redsys notifies (the Cloudflare rule of 14 Dec lets it through), and the polling is the fallback.
- The V2 key probe: a V2-signed refund of 1 cent of `0000v2probe` gets `SIS0054` with the right key and `SIS0042` with a wrong one.

## The banks around Begur

No bank-by-bank list of request-to-pay support is published (Bizum's own list of banks loads by script and was empty when fetched; its list of banks for online shops returned 404). «Push» below means the bank describes approving an online Bizum purchase with a notification in its app, which is the request-to-pay experience. **comandes doesn't depend on this table:** each payment asks Bizum about that number, and every answer has its way forward (above).

| Bank | Presence in Catalonia, Girona | Bizum | Online shops | Push in the app | Sources |
|---|---|---|---|---|---|
| CaixaBank | 39.2 % of Catalan branches; Begur, Palafrugell | Yes | Yes | Yes (news; no official page found) | [acco] [bizum-banks] [tododisca] |
| imagin (CaixaBank) | Online | Yes | Yes | Likely («Autoritzar compres Bizum») | [imagin] |
| BBVA | 18.9 %; Palafrugell, Pals | Yes | Yes | Yes, then an SMS code | [bbva] |
| Banc Sabadell | 15.9 %; Begur, Palafrugell | Yes | Yes | Yes, then the digital signature | [sabadell] |
| Santander | About 12 %; Palafrugell | Yes | Yes | Yes, with an SMS code (the Bizum code ended on 7 Oct 2025) | [santander] |
| Caixa d'Enginyers | Small | Yes | Yes | Unknown (an old page describes the Bizum code) | [cde] |
| Caixa Guissona | Small | Yes | Yes | Unknown | [bizum-banks] [verkami] |
| ING | Online | Yes | Yes | Likely (Validación móvil, biometrics) | [ing] |
| Openbank | Online | Yes | Yes | Likely | [openbank] |
| Bankinter (EVO since July 2025) | Small | Yes | Yes | Likely | [bankinter] |
| Ibercaja | Small | Yes | Yes | Yes | [ibercaja] |
| Cajamar | Small | Yes | Yes | Yes, then the Firma Móvil PIN | [cajamar] |
| ABANCA | Small | Yes | Yes | Yes | [abanca] |
| Kutxabank | Small | Yes | Yes | Yes | [kutxabank] |
| Unicaja | Minimal | Yes | Yes | Yes, with an SMS code | [unicaja] |
| Arquia | Small | Yes | Yes | Yes, with an SMS code | [arquia] |
| Deutsche Bank | A branch listed in Palafrugell | Yes (DB Pay) | Yes | Unknown | [db] |
| MyInvestor | Online | Yes (2025) | Yes | Yes | [myinvestor] |
| Revolut | Online, over 7 M customers in Spain | Yes (Spanish IBAN) | Yes | Yes | [revolut] |
| N26 | Online | Yes (Spanish IBAN) | Yes | Likely | [n26] |
| bunq | Online | Yes (May 2025, paid plans) | Unknown | Unknown | [bunq] |
| Trade Republic | Online | Person to person | Probably not | Unknown | [trade-republic] |
| Triodos | Barcelona office | **No** | No | No | [triodos] |
| Wise | Online | **No** (Belgian IBAN) | No | No | [wise] |

Not verified: CaixaBank's own page on Bizum purchases; current flows at Caixa d'Enginyers, Caixa Guissona, Deutsche Bank, bunq and Trade Republic; per-bank shares for Girona and the Baix Empordà (in the ACCO report's PDF, which couldn't be read).

## API and contract (additive only)

### Contract (`packages/contract`)

| What | Change |
|---|---|
| `RedsysPublic` (on `PublicEvent.redsys`) | New optional field **`bizumRequest: boolean`**: whether customers can pay with Bizum from your own page. comandes always sends it; absent reads as `false`. |
| `Payment` (`customerPhone`) | New optional **`bizumRequest: boolean`**: `true` for a Bizum request to pay. Bizum waits 4 minutes from `createdAt`. |
| New component **`BizumRequestInput`** | `{ phone: string (1–30), returnUrl?: ReturnUrl }`. |
| New component **`BizumRequest`** | A union on `outcome`: `sent` (`paymentId`, `amountCents`, `currency`, `expiresAt`), `redirect` (`reason`: `noRequestToPay`, `backup`, `unavailable`; `redirect: PaymentRedirect`), `notBizum`. |
| New operation **`requestBizumPayment`** | `POST /events/{eventId}/orders/{orderId}/bizum-request`, customer auth, Idempotency-Key. Problems: the payment redirect's (`invalidTransition`, `amountTooLow`, `eventNotOpen`, the Idempotency-Key ones, `paymentProviderChanged`, `featureDisabled`) plus `validation` and `rateLimited`. Client: `payments.requestBizum`. |
| New operation **`requestPayLinkBizumPayment`** | `POST /events/{eventId}/pay/{payToken}/bizum-request`, public (the pay token), `{ phone }`. Client: `payments.requestPayLinkBizum`. |

- **No closed enum gains a value,** no problem changes shape, no stream message gains a type, and the new operations aren't in quina's subset (`quina: true` isn't set). `openapi.json` only adds: nothing removed or narrowed, and no `required` list changes.
- **quina is unaffected:** it doesn't copy `PublicEvent.redsys`, and it strips unknown keys of `Payment` (plan-redsys.md › What quina sees). It gets the openapi diff after staging, as usual.

### How quina's player could use it later

The same as the customer app: when `event.redsys?.bizumRequest`, place the order with `paymentProvider: 'redsys'` and a `returnUrl`, don't follow its `redirect`, and `POST …/bizum-request` with the phone and the same `returnUrl`. `sent`: show «Accepta el Bizum» with the 4 minutes and watch the order (its stream carries the payment once it's paid; a `GET` of the order every few seconds shows a rejection, since the customer stream doesn't carry payment tries). `redirect`: `location.assign(redirect.url)`, then the usual `payment=ok|ko` return. `notBizum`: another number or the card. A single endpoint, nothing quina-specific.

### API (`apps/api`)

- **`integrations/redsys/bizum.ts`:** the start, `POST {rtp host}/sis/rest/RTP/trataPeticionREST` (`REDSYS_TEST_HOSTS.rtp`, `REDSYS_LIVE_HOSTS.rtp`), signed like any REST call, with order, merchant, terminal, currency, amount, type 0, `PAYMETHODS` `z`, the notification URL, the mobile (E.164), the payment id as merchant data and the description; 15 s timeout. Its answer is read as `sent`, `backup` (with `Ds_Bizum_IdOper`), `noRequestToPay`, `notBizum` or `refused`; an `errorCode` is a refusal by the terminal; anything unclear throws `unclear`.
- **`features/payments/bizum.ts`:** the commands `payments.requestBizum` and `payments.payLinkBizum`. `prepare` checks the order (its own customer or pay token, it owes ≥ 0,50 €, the event pays on Redsys and Redsys works), the number (`bizumPhone`), the limits, reserves the request, makes the try's row and calls Redsys. `run` records the limits' row and the try. A request that went out is recorded whatever happened to the order meanwhile (the customer may approve it; the racing-payments rule refunds what goes beyond what it owes, as `overpaid`).
- **The try is a Redsys try like any other:** a `redsys_refs` row (migration 0013 adds `bizum` `page|request`, `bizum_phone` sealed, `bizum_id_oper`), a `PaymentDoc` with `provider: 'redsys'`, its `redsysOrder` and `bizumRequest: true`, `payments.redsysUpdated` for the notification, the return and the polling, and type-3 refunds with its own order number. The new try supersedes any pending one, as `…/payment-redirect` does.
- **comandes' page (`/v1/redsys/pay/{ref}`)** posts, for a Bizum try: `PAYMETHODS` `z` and the mobile (`page`), or `PAYMETHODS` `z` and `DS_MERCHANT_BIZUM_IDOPER` with the same order number (`request` backed up). A request to pay that wasn't backed up never posts. Its heading is «Obrint Bizum…».
- **Polling:** Bizum's tries are asked at 6, 12, 20, 30, 45, 60, 90 s, 2, 3, 4½, 15 and 30 min (others keep 30 s, 2, 5, 15, 30 min). At 4½ min a try Redsys still calls unfinished fails with «Bizum: no s'ha acceptat a temps»; an OK later still wins.
- **Config:** `REDSYS_BIZUM_REQUEST` (`on` by default, `off` leaves Bizum on Redsys's page only), not in wrangler.jsonc: a var to add only to switch it off. A terminal that refuses a request itself (`SIS0xxx`) is left alone for 10 minutes per isolate.
- **The local fake** answers by the number's last digit: 1 rejected, 2 never answered, 3 no requests to pay, 4 the backup, 9 no Bizum, anything else approved 5 s later (`.dev.vars.example`). Its page shows Bizum alone for a Bizum try.

### The customer app (`apps/customer`)

- `components/payment/BizumPay.svelte`: the form above. `RedirectPay.svelte` gains a secondary style and its own line, for «Pagar amb targeta».
- `CartPage.svelte`: Bizum first while `event.redsys.bizumRequest`; the card below.
- `OrderPage.svelte`: the waiting card, the countdown, «No m'arriba», the lapsed state, and Bizum again after a failure. The customer stream doesn't carry payment tries (`payment.*` entries are members-only), so while a request waits the page reads the order every 4 s and when it's shown again (back from the bank's app); the payment itself arrives on the stream.
- `PayPage.svelte` (a member's pay QR): the same, through `…/pay/{payToken}/bizum-request`; the pay token's stream is opened again every 5 s while it waits.
- `lib/bizum.ts`: the number kept on the phone, the request's state, what to do with each answer.
- Animations: the cart's card slides in (220 ms), the message slides (180 ms), the ringing phone, the overlay's scale (260 ms, `backOut`); none with reduced motion. Haptics: a tick on the tap, success when paid, a warning for no Bizum or too many tries, an error when it fails. The first-load bundle is 119.9 KB of its 120 KB budget.

## Abuse limits

A request pushes a payment request, with the association's name, to whatever number was typed. So (`BIZUM_LIMITS`, domain):

- **Only for an order waiting for its payment,** by its own customer or its pay QR, while it owes at least 0,50 €, on an open event that pays on Redsys.
- **Per order: 3**, whatever came of them (a typo, the right number, a resend).
- **A resend for the same order only 20 s after the last**, while that one still waits in the app.
- **Per customer** (their token, or a pay QR's): **8 an hour**.
- **Per number, whoever asks: 4 in 15 minutes, 15 a day**, per event.
- Every request counts, even «no Bizum»: asking also tells whether a number has Bizum.
- Refused with `rateLimited` (429) and `retryAfterSeconds`. No gateway documents such limits; Redsys lets merchants send as many as they like [redsys-portal-manual], so these are ours, sized after Twilio Verify's defaults for SMS (5 per number per 10 minutes) [twilio-verify].
- **Where they're kept:** the room's `bizum_requests` (one row per request: when, the order, the customer's key, `sent`, and an HMAC of the number with the session pepper, never the number), swept by the alarm a day later. Requests on their way are reserved in memory before any network call, so two at once can't both pass.

## Privacy

- **The number goes to Redsys (Banc Sabadell) and Bizum,** so the customer's bank can ask them. The privacy policy (`legal.ts`, updated 14 Dec) says so: «El mòbil de Bizum, si pagues amb Bizum aquí: l'enviem al Banc Sabadell (Redsys) i a Bizum…», and lists «Bizum i el teu banc» as independent controllers. «No et demanem… ni telèfon» is gone.
- **comandes keeps:** an HMAC of the number for 24 hours (the limits); the number itself, sealed, only on a try that opens Redsys's page on Bizum, cleared when the page opens or the try expires. Nothing in the order, the log, the member app or the reports.
- **The phone keeps it for the night** (12 hours), said next to the field, with «Oblida'l». A preference the customer sets, kept a few hours, with a note by the control (Article 29 Working Party, Opinion 04/2012 [wp194]; the EDPB on localStorage [edpb]); it never leaves the phone except to pay.

## The live terminal's two keys (`REDSYS_SECRET_KEY_SHA512`)

Canales › «Ver clave de firma» on the live terminal shows a 16-character «SHA-512» key and the 32-character «SHA-256» (3DES) one. `REDSYS_SECRET_KEY` keeps the SHA-256 key (V1 and the query); the new optional secret `REDSYS_SECRET_KEY_SHA512` (16 printable characters) signs `HMAC_SHA512_V2`: the form, REST refunds, Bizum's requests and V2 notifications. Without it, V2 signs with `REDSYS_SECRET_KEY`'s first 16 characters, as on test terminals [firmar]. The probe also checks the V2 key with a V2-signed refund of 1 cent of `0000v2probe`, an order number comandes can never make (ours are capitals): `SIS0042` makes Redsys unavailable while the version is V2. Production goes back to `HMAC_SHA512_V2` in the same change: **set `REDSYS_SECRET_KEY_SHA512` on production before it deploys** (docs/ops/secrets.md).

## Left out, and why

- **Bizum's backup on our own page** (the template or HTML integration: an SMS code typed on comandes' page, `respaldarUsuarioRTP` and `validarRespaldoUsuarioRTP` [guide §9.2]). The redirect backup is Redsys's «simplest» [redsys-bizum], reuses comandes' page and the return, and leaves the code's screen, resends and errors to Bizum. Backups are rare (`BIZ00233` only), so two more REST calls and an OTP screen buy little.
- **A lookup first** (above).
- **Our own Bizum logo:** its colours aren't theme tokens; the word «Bizum» and a phone icon say it.
- **A manager's switch per event:** the provider choice already exists; `REDSYS_BIZUM_REQUEST=off` covers turning requests off everywhere.
- **Customer-stream entries for payment tries:** a new log entry type is a new value in a closed field of quina's stream copy. The order page reads the order while a request waits instead.
- **Bizum request to pay in person** (members asking for Bizum at the bar): another flow, not asked for.
- **Remembering the number beyond the night:** a longer keep would need consent, and the Quina is one night.

## For Sabadell's support (the live terminal)

To paste into an email, in Spanish:

> Buenos días. Para nuestro TPV Virtual Redsys (terminal 1), queremos ofrecer Bizum desde nuestra propia web mediante la operativa REST de «Request to Pay» (RTP), tal como describe la Guía de Integración Bizum de Redsys (v2.6, puntos 4 y 9). En el entorno de pruebas ya funciona. Para el terminal real, ¿pueden confirmar o activar lo siguiente?
> 1. Bizum activado como método de pago en el terminal real.
> 2. Las operaciones Bizum por REST con «Request to Pay»: `/sis/rest/RTP/trataPeticionREST` con `DS_MERCHANT_PAYMETHODS=z` y `DS_MERCHANT_BIZUM_MOBILENUMBER` (y, si hace falta, la consulta `/sis/rest/RTP/checkRtpUsuario`).
> 3. El respaldo por redirección (`DS_MERCHANT_BIZUM_IDOPER`) cuando Bizum responde `BIZ00233`.
> 4. Las peticiones por redirección con `DS_MERCHANT_PAYMETHODS=z` y el teléfono del cliente informado.
> 5. ¿Qué nombre de comercio verá el cliente en la notificación de su banco («Compra Bizum de … EUR en …»)? Querríamos que fuera reconocible para los asistentes al evento.
> 6. ¿Hay algún importe máximo por operación Bizum, o algún límite de operaciones, en el terminal?
> 7. En el entorno de pruebas, el respaldo (importes entre 75 y 80 €) termina siempre con el código 9475 (SIS0475, «idOperación de la respuesta de la petición de Autenticación de PPII es nulo»), también con los campos mínimos del ejemplo de la guía. ¿Es un problema conocido del entorno de pruebas?
> Gracias.

## Tests

- **Domain** (`packages/domain/test/bizum.test.ts`): the number (Spanish with and without prefix, signs and spaces, `700 000 000`, abroad, refusals), its format, the 4 minutes, and every limit with its wait.
- **API, Workers pool** (`apps/api/test/redsys-bizum.test.ts`, against the fake): sent, paid by the notification and by the polling within seconds, rejected then retried, lapsed at 4½ min with a late OK still paying, an unclear answer, a replayed key, a refund with the request's own order number; no requests to pay (a new order number, the page's form with `z` and the number, the number cleared on open and on expiry), the backup (the same order number, `IDOPER`, no number), no Bizum, a terminal refusal left alone; a bad number, someone else's order, a paid order, an event switched to Stripe; 3 per order and the 20 s resend, 4 per number across customers, the sweep a day later; the pay QR (sent, and back to the pay page from Redsys's); what stays (a request with no provider pays with Stripe; Redsys's page as before). `redsys.test.ts`: the SHA-512 key (config, V2 with it, V1 and the query with the 3DES key, notifications), the V2 probe, the RTP REST call's fields and answers.
- **Customer app** (`test/bizum.test.ts`, `test/bizum-pay.test.ts`): when Bizum comes first, the number kept and forgotten, the states and the clock, the answers; the form (the field's attributes, a bad number, no Bizum, one tap with the number kept, «Canviar», «Oblida'l», Redsys's page, blocked).

## References

- [guide] Redsys, «Guía de Integración BIZUM comercios SIS» v2.6, 25 Aug 2026: https://pagosonline.redsys.es/download/2053/
- [redsys-bizum] Redsys, «Operativa Bizum»: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/operativa-bizum/
- [firmar] Redsys, «Firmar una operación»: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/firmar-una-operacion/
- [redsys-portal-manual] Redsys, «Solicitud de pago Bizum en el TPV Virtual» (via Cajamar): https://www.cajamar.es/storage/documents/16476/manual-de-como-utilizar-la-funcion-solicitud-de-pago-bizum-en-el-tpv-virtual.pdf
- [bizum-rules] Bizum Rules v1.4 (via Global Payments): https://docs.globalpayments.es/wp-content/uploads/2024/06/BIZUM-RULES_v1.4.pdf
- [bizum-shop] Bizum, «Online shop»: https://bizum.com/es/en/individuals/online-shop/
- [cajamar-infographic] Cajamar, Bizum online purchase: https://www.cajamar.es/storage/documents/4717/infografia-pago-compras-online-bizum.pdf
- [stripe-bizum] Stripe, Bizum: https://docs.stripe.com/payments/bizum.md
- [checkout-bizum] Checkout.com, Bizum: https://checkout.com/docs/payments/add-payment-methods/bizum/api-only
- [monei-errors] MONEI, Redsys error codes: https://monei.com/blog/redsys-errors-codes/
- [twilio-verify] Twilio, preventing toll fraud: https://www.twilio.com/docs/verify/preventing-toll-fraud
- [wp194] Article 29 Working Party, Opinion 04/2012: https://ec.europa.eu/justice/article-29/documentation/opinion-recommendation/files/2012/wp194_en.pdf
- [edpb] EDPB, Guidelines 2/2023 on Art. 5(3) ePrivacy: https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf
- [forbes-2025] https://forbes.es/economia/858792/bizum-supera-los-1-237-millones-de-operaciones-en-2025-un-132-mas/
- [acco] ACCO, bank concentration study: https://acco.gencat.cat/web/.content/80_acco/documents/arxius/actuacions/20260309-estudi-concentracio-bancaria-esp.pdf
- [sucursales] https://www.sucursales.org/es/c2739-begur/
- [bde-bizum] Banco de España: https://clientebancario.bde.es/pcb/es/blog/puedes-llevarte-el-bizum-de-viaje-.html
- [ecd] https://www.elconfidencialdigital.com/articulo/dinero/bizum-da-paso-decisivo-europa-prepara-cambio-que-afectara-millones-usuarios-2026/202602032033021001714.html
- [bizum-banks] https://bizum.com/es/actualidad/bancos-compatibles-bizum/
- [tododisca] https://www.tododisca.com/caixabank-incorpora-novedad-bizum-clientes/
- [imagin] https://www.imagin.com/en/mobile-payment/bizum
- [bbva] https://www.bbva.es/finanzas-vistazo/ef/banca-digital/compra-online-bizum.html
- [sabadell] https://www.bancsabadell.com/bsnacional/en/personal/bizum/shop-online-with-bizum/
- [santander] https://www.bancosantander.es/en/particulares/banca-online/pagos/bizum/
- [cde] https://www.caixaenginyers.com/es/ingenieros-pay
- [verkami] https://ayuda.verkami.com/article/390-como-aportar-con-bizum
- [ing] https://www.ing.es/pago-con-movil/bizum
- [openbank] https://www.openbank.es/en/pay-with-bizum/online-purchases-with-bizum/
- [bankinter] https://www.bankinter.com/blog/noticias-bankinter/bankinter-compras-online-bizum
- [ibercaja] https://www.ibercaja.es/particulares/blog/consejos-utiles/pagar-compras-online-con-bizum-ventajas-y-dudas/
- [cajamar] https://www.cajamar.es/es/comun/te-ayudamos/infografias/app-wefferent/ayuda-pago-compras-bizum/
- [abanca] https://www.abanca.com/es/ayuda/puedo-pagar-con-bizum-en-comercios-electronicos/
- [kutxabank] https://portal.kutxabank.es/cs/Satellite/kb/es/particulares/productos/pagos-digitales-/pago-movil-bizum/pys
- [unicaja] https://www.unicajabanca.es/en/particulares/cuentas-y-tarjetas/pagos/bizum
- [arquia] https://www.arquia.com/particulares/servicios/bizum
- [db] https://www.deutsche-bank.es/es/particulares/cuentas-tarjetas/servicios/db-pay.html
- [myinvestor] https://www.helpmycash.com/blog/myinvestor-adopts-bizum-instant-payments/
- [revolut] https://help.revolut.com/en-ES/help/transfers/bizum-payments/making-bizum-payments/
- [n26] https://n26.com/es-es/bizum
- [bunq] https://press.bunq.com/250451-bunq-integra-bizum-para-sus-usuarios-en-espana/
- [trade-republic] https://www.rankia.com/blog/cuentas-corrientes/6891370-trade-republic-bizum
- [triodos] https://www.helpmycash.com/cuentas/triodos-bank/cuenta-corriente-triodos/
- [wise] https://financer.es/opiniones/transferwise/
