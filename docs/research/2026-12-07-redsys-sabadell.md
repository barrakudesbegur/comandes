# Redsys through Banco Sabadell: what it is, how it works, what to ask (7 Dec 2026)

Asked by the lead after the user's call with Banco Sabadell on 7 Dec 2026: Sabadell says it can set up a TPV Virtual **on Redsys** for the association. The user wants Redsys as a third online provider, and the default, with PAYCOMET and Stripe kept. This note checks what Sabadell offers on Redsys and how a Cloudflare Worker integrates it. The decision and the plan are in ADR 0017 and `docs/plan-redsys.md`.

Sources are primary: Redsys's developer portal and manuals, Sabadell's own pages and its developer portal (bsdev.es), and Redsys's own code. Claims are marked:
- **checked**: re-read on the source by the lead;
- **[sandbox]**: seen in signed calls to Redsys's public test environment (sis-t, merchant 999008881) on 7 Dec;
- **unverified**: no primary source found.

Downloaded copies are in the session's scratchpad, not in the repo.

## What Sabadell offers on Redsys

**The 4 Dec note was half right.** It said Sabadell's TPV Virtual is PAYCOMET, not Redsys, and that Redsys's docs don't apply. The truth has two sides:
- **Legally, every Sabadell terminal is PAYCOMET's.** In October 2023 Sabadell carved its card-acquiring business out into PayComet S.L.U. (BORME-C-2023-6373, https://www.boe.es/diario_borme/txt.php?id=BORME-C-2023-6373). Since January 2024 every Sabadell TPV, physical or online, is a PAYCOMET product sold by the bank. The footer of every bsdev.es page says the service is provided by PAYCOMET S.L.U. and sold by Banco de Sabadell. The sale of 80% to Nexi, announced in 2023, never closed (press reports from November 2025 onwards; no primary filing found).
- **Technically, Sabadell sells two gateways.**
  - The marketing page (https://www.bancsabadell.com/bsnacional/es/empresas/tpv/tpv-virtual/) describes only PAYCOMET's own gateway (iframe, JET, full screen, web service). That's what the 4 Dec note read.
  - Sabadell's developer portal (https://www.bsdev.es/es, linked from that page's «Consulta la documentación técnica de tu TPV») lists a separate **«TPV Virtual Redsys»**: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/introduccion. It's documented in the present tense, with a procedure for new contracts (checked: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/que-necesito). You apply at the branch, get a welcome email, Sabadell's technical support reviews the website, and then emails the terminal's configuration data.
  - Its pages use Redsys's own endpoints (`sis.redsys.es`, `sis-t.redsys.es:25443`) and a Sabadell-branded Redsys admin module, at https://sis-t.redsys.es:25443/canales/bsabadell/ for test and https://canales.redsys.es/admincanales-web/index.jsp#/login for live.
  - Support for «productos Redsys» is PAYCOMET's: serviciotpv@paycomet.com, 902 365 650 (option 2) (https://www.bsdev.es/es/soporte).
  - An older Sabadell-branded Redsys integration manual (2015) is still served from Redsys under Sabadell's folder: https://canales.redsys.es/canales/bsabadell/ayuda/documentacion/Manual%20integracion%20para%20conexion%20por%20Redireccionmodificado%20bs.pdf
- **Sabadell is a Redsys shareholder**, with 9.9% (Redsys › Sobre nosotros, https://redsys.es/en/sobre-nosotros; list of partners, https://redsys.es/documents/d/guest/socios-redsys/).

**So the bank's answer holds.** Ask for the **«TPV Virtual Redsys»** by name: a branch may default to the PAYCOMET gateway, the only one the marketing page shows.

What was right on 4 Dec and stays:
- PAYCOMET's gateway, its prices, and everything about its API;
- Sabadell's 0.40% + €0.06 rate (now read on the page itself, checked);
- the ask for relaxed per-IP filters.

## Methods on a Sabadell Redsys terminal

- **Cards**, with EMV 3-D Secure handled by Redsys's page: «si estás realizando una integración por redirección, nosotros nos ocupamos de todo el procedimiento» (https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/autenticacion-reforzada-sca-y-normativa-psd2/).
- **Bizum.**
  - It shows on Redsys's page once the bank enables it, as a button or as a phone field. The Bizum guide v2.6 (https://pagosonline.redsys.es/download/2053/) has the setting «Bizum en pantalla de pago».
  - Sabadell's page says the Bizum button shows by default, but needs its own Bizum contract (https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/aspectos-operativos/integracion-bizum).
  - `Ds_Merchant_PayMethods = "z"` goes straight to Bizum. Upper-case `Z` fails with `SIS0231` [sandbox].
- **Apple Pay and Google Pay on Redsys's page: no work for us.**
  - «no requiere de ningún desarrollo técnico ni configuración por tu parte, y simplemente debes solicitar el alta de este método de pago a tu entidad bancaria» (https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-apple-pay/). Google Pay is the same (https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-otros-metodos-de-pago/otros-metodos-de-pago-google-pay/).
  - Apple Pay shows only on devices that support it. The page uses Redsys's own Apple merchant (`merchant.es.redsys.ecom` [sandbox]), so there's no domain file for us to host.
  - `xpay` forces the wallets.
  - Whether Sabadell enables them on a Redsys terminal isn't written anywhere (unverified). Sabadell's 2026 blog names «Bizum Pay, Apple Pay, Samsung Pay» for its TPV Virtual without naming the gateway. Ask.
- **What the notification says was used:** `Ds_ProcessedPayMethod`, where 68 = Bizum, 71 = Google Pay, 72 = Apple Pay, and 78–81 = card with 3-D Secure (parameters page, https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/parametros-de-entrada-y-salida/).
- **Amazon Pay** is documented on Sabadell's Redsys pages. PayPal and Click to Pay aren't (unverified on Redsys).

## Fees

Sabadell's TPV Virtual page (checked, read with curl because WebFetch gets a 403) doesn't say which gateway its prices are for. No separate Redsys tariff is published, so whether these apply to a Redsys terminal is unverified. Ask for them in writing.

**Per operation:** 0.40% + €0.06, no maintenance fee.
- **Minimum €0.12** per operation for Spanish and European personal cards (footnote 3).
- Spanish business cards: 0.80% + €0.06.
- Non-European cards, JCB, Diners and CUP: 1.80% + €0.45 (minimum €0.50).
- Bizum: 0.40%, minimum €0.15.
- Fraud scoring: €0.02 per operation.

**Flat rate:** €17 a month up to €2,000, then 1.10% + €0.06.

**Fee for an idle terminal:** €9 a month, unless it has 20 operations or €4,000 that month (https://www.bancsabadell.com/bsnacional/es/empresas/tpv/, footnote 3).

**Third-sector terms** (brochure «Sabadell Instituciones Religiosas y Tercer Sector», edition 09-23, https://www.foment.com/wp-content/uploads/2025/03/Folder_IIRR_CAS.pdf, for in-person or remote terminals):
- 0.30%, minimum €0.07;
- first TPV free;
- **no inactivity fee**;
- extra TPVs €6 a month.

They date from 2023: confirm they're current, and that they cover a TPV Virtual Redsys.

**Stripe:** 1.5% + €0.25 for standard EEA cards (https://stripe.com/es/pricing).

**What it costs, at an average online payment of €12** (the 4 Dec model):

| | per €12 payment | €1,000 online (83 payments) | €3,000 online (250 payments) |
|---|---|---|---|
| Stripe | €0.43 | €36 | €108 |
| Sabadell, published (card) | €0.12 minimum + €0.02 scoring = €0.14 | €12 | €35 |
| Sabadell, third sector (card) | €0.07 minimum (+ €0.02 if scoring applies) | €6–8 | €18–23 |
| Sabadell, Bizum | €0.15 minimum | €12 | €38 |

- Redsys and PAYCOMET cost the same as far as the page says. The choice between them is technical, not about price.
- At these amounts the per-payment minimum decides the price, not the percentage.
- The €9 idle fee is what can tip a year: the third-sector terms waive it.
- Interchange is capped by Ley 18/2014, art. 11 (debit 0.2%, at most €0.07; credit 0.3%; 0.1% and 0.2% at €20 or less: https://www.boe.es/buscar/act.php?id=BOE-A-2014-10517), but the merchant's rate is negotiated.

## How Redsys works, for a Worker that sends customers to the bank's page

### The redirect: a form POST

- **Endpoints:** `https://sis-t.redsys.es:25443/sis/realizarPago` (test) and `https://sis.redsys.es/sis/realizarPago` (live). Source: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/autorizacion/, and the redirection manual v4.2 (https://pagosonline.redsys.es/download/1735/).
- **It has to be a form POST.** It's sent from the customer's browser, in UTF-8.
  - A GET is refused: «SIS0114 Se está realizando la llamada por GET, la tiene que realizar por POST» (parameters page).
  - So a plain link to Redsys can't work.
  - The only per-payment link Redsys offers is PayGold (`TransactionType 15` over REST, returning `DS_URLPAGO2FASES`). The bank has to switch it on: «es posible que debas solicitar su activación a tu entidad bancaria» (https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-tipos-de-integracion/desarrolladores-paygold/).
- **The form's three fields:**
  - `Ds_SignatureVersion`;
  - `Ds_MerchantParameters`: a minified JSON, as Base64 URL-safe with no padding in V2;
  - `Ds_Signature`.
- **Field names** may be upper case or CamelCase. Values are sent as JSON strings.
- **The parameters** (parameters page; length and type):

| Parameter | Length / type | Notes |
|---|---|---|
| `DS_MERCHANT_AMOUNT` | 12 / N | In cents, no decimals |
| `DS_MERCHANT_ORDER` | 12 / A-N | See «The order number» below |
| `DS_MERCHANT_MERCHANTCODE` | 9 / N | The merchant's code (FUC) |
| `DS_MERCHANT_CURRENCY` | 4 / N | 978 for the euro |
| `DS_MERCHANT_TRANSACTIONTYPE` | 1 / N | 0, a payment |
| `DS_MERCHANT_TERMINAL` | 3 / N | Usually 001 |
| `DS_MERCHANT_MERCHANTURL` | 250 / A-N | Where the notification goes. Sent per request, but HTTP notification must be on in the admin module |
| `DS_MERCHANT_URLOK`, `DS_MERCHANT_URLKO` | 250 / A-N | Override the admin module's |
| `DS_MERCHANT_CONSUMERLANGUAGE` | 3 / N | See «Language» below |
| `DS_MERCHANT_PRODUCTDESCRIPTION` | 125 / A-N | Shown to the payer. «Se recomienda no utilizar tildes, diéresis, 'ñ', 'Ñ', ni c con cedilla» |
| `DS_MERCHANT_MERCHANTNAME` | 25 / A-N | Optional. The admin module's name otherwise |
| `DS_MERCHANT_MERCHANTDATA` | 1024 / A-N | Echoed back in the notification |
| `DS_MERCHANT_PAYMETHODS` | 1 / A | `z` Bizum, `xpay` wallets, `C` card only. Optional: without it the page shows every method the terminal has |
| `DS_MERCHANT_EXCEP_SCA` | 3 / A-N | `LWV`, `TRA`…. «Requiere activación por parte de la Entidad» |

### The order number (`Ds_Merchant_Order`)

- **Characters:** 4 to 12 of `[0-9A-Za-z]`: «SIS0075 … tiene menos de 4 o más de 12 posiciones» (parameters page).
- **The first 4 should be digits:** «Se recomienda … que los 4 primeros dígitos sean numéricos». The 2016 manual made it mandatory.
- **Never reuse one.** «SIS0051 Número de pedido repetido».
  - The manual v4.2 (p.20) says it happens when a merchant reuses order numbers of attempts «que han quedado incompletas o interrumpidas».
  - Its advice: «Generar siempre números de pedido únicos… también para aquellas que no hayan finalizado correctamente».
  - Reuse needs a special configuration, and then allows one authorised payment a day.
- **No notification for a bad request.** For a refused request (a repeated number, a bad signature) Redsys only shows the customer an error: «Nuestro servidor no enviará una notificación en caso de que se produzca un error con los parámetros de entrada» (authorisation page).

### The signature

**There are three versions; `HMAC_SHA512_V2` is the current one.**
- Manual v4.2, p.10: «Actualmente, se utiliza el identificador HMAC_SHA512_V2 como referencia estándar para todas las solicitudes». Its change log: v4.0, 20 Mar 2025, SHA-512; v4.1, 24 Sep 2025, «HMAC SHA512 V2».
- The «firmar una operación» page describes only V2 (checked, https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/firmar-una-operacion/).
- `HMAC_SHA256_V1`, the 3DES one, is still documented in the REST manual v4.0.1 of 17 Oct 2025, annex 2 (https://pagosonline.redsys.es/download/1738/). sis-t still accepts it [sandbox].
- No end date was found for any version.
- One key serves every version. «Ver clave de firma» in the admin module shows it (admin module manual, https://pagosonline.redsys.es/download/2060/).

**HMAC_SHA512_V2**
1. Take the key's first 16 characters as text (right-padded with `0` if shorter).
2. Encrypt `Ds_Order` with AES-128-CBC, a zero IV and PKCS#7 padding.
3. Base64 the result.
4. HMAC-SHA512 the `Ds_MerchantParameters` string, exactly as sent, keyed with **the Base64 text** of step 3 (24 ASCII bytes, as Redsys's own PHP code does: `Libreria-de-firma-para-PHPv2.zip`, https://pagosonline.redsys.es/download/1700/).
5. Base64URL, no padding.

**WebCrypto does all of it** (AES-CBC pads with PKCS#7 itself), checked: with the public test key, order `1234567890` gives the derived key `RWt3/IPTzYRMXsQtkiGRKg==` and the signature `Vjo02eSWq249IeZZp3R-ArFnGLhKY0OuzDDlx1BuVtZDC2yhczA7_11uZhsYzLZBCMFAz8u8uzGDX3AErHKmmw`, exactly as the manual and the «firmar una operación» page print.

**HMAC_SHA256_V1**
1. Base64-decode the key (24 bytes).
2. 3DES-CBC encrypt the order with a zero IV, NUL-padded to a multiple of 8.
3. HMAC-SHA256 the parameters with those raw bytes.
4. Base64. Requests use the standard alphabet; notifications use the URL-safe one with `=` kept.

**WebCrypto has no 3DES, but workerd's `node:crypto` does.**
- Checked in workerd 1.20261127.1 with `nodejs_compat`: `getCiphers()` lists `des-ede3-cbc`, and it returns the same bytes as Node's OpenSSL.
- Cloudflare: «All `node:crypto` APIs are fully supported in Workers» apart from a short list that doesn't include ciphers (https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/).
- With it, the REST manual's V1 example reproduces exactly (checked): order `06080232580` → `GmHwTovthyrztLs7D77GflclBzsANderHe3zFF6JiZQ=`.
- So no 3DES code of our own is needed.

**Notifications come signed with the request's algorithm:** «Esta notificación de respuesta se recibirá firmada con el mismo algoritmo con el que originalmente fue firmada la petición original» (manual v4.2, p.26).

### The notification (`Ds_Merchant_MerchantURL`)

- **An HTTP POST with the same three fields** (manual v4.2, p.15).
  - Redsys's examples read it from `$_POST`, so it's a form POST; the content type isn't stated.
  - SOAP variants exist as admin-module options. We don't use them.
- **What's inside**, for example (authorisation page): `Ds_Date "10%2F12%2F2019"`, `Ds_Hour "09%3A41"`, `Ds_Amount`, `Ds_Currency 978`, `Ds_Order`, `Ds_MerchantCode`, `Ds_Terminal`, `Ds_Response`, `Ds_MerchantData`, `Ds_TransactionType`, `Ds_AuthorisationCode`, `Ds_Card_Brand`, `Ds_ProcessedPayMethod`.
  - Values may be URL-encoded inside the JSON.
  - New fields can appear («Ds_Control_…»).
  - Key casing varies: Redsys's own receiver reads `Ds_Order` or `DS_ORDER`.
- **To verify it:** sign the `Ds_MerchantParameters` string as received, with the key derived from its `Ds_Order`, and compare with `Ds_Signature` («firmar una operación» page).
- **`Ds_Response` codes** (parameters page):
  - **0000–0099**: a payment authorised.
  - **0400**: a cancellation authorised.
  - **0900**: a refund authorised.
  - Denials to know: 0101 expired card, 0116 not enough money, 0129 wrong CVV, 0172–0174 «Denegada, no repetir», 0184 cardholder authentication failed, 0190 refused by the issuer, 0195 «Requiere autenticación SCA», 0913 repeated order, **9915 the customer cancelled**.
- **Refused payments are notified too:** «Tras la autorización o denegación al titular de la tarjeta se informará al comercio».
- **Delivery.**
  - With «Sincronización: Asíncrona» the notification «se añade a una cola que garantiza que la misma se envía siempre» (admin module manual, p.7).
  - Retry counts, timeouts and the expected answer aren't documented (unverified). Any 2xx is assumed to be enough.
  - The same order can be notified more than once (manual v2.1, p.37, a Redsys document hosted by Cajamar: https://www.cajamar.es/storage/documents/2364/tpv-virtual-manual-integracion-redireccion-v2-1.pdf), so the handler must be idempotent.
- **Another card after a refusal.** If the bank sets «Permitir Repetir Pedido = SI, con reintentos», the page lets the customer try again after a refusal (same manual, §9.3). Then one order number can get a KO and then an OK. That's PAYCOMET's «an OK wins» rule again.

### The return (`UrlOK`, `UrlKO`)

- **A browser GET.**
  - With «Enviar parámetros en las URLs = SI» it carries the same three signed fields as the notification (manual v4.2, p.17).
  - Redsys calls it cosmetic: «Nunca utilices los datos enviados vía HTTP GET para validar tu pedido». Since 2025, Redsys's own shop modules also validate orders from the signed GET parameters (release notes, https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/area-de-descargas-y-documentacion/notas-de-cambios-de-la-version-de-los-descargables-ofrecidos/).
  - The signature is the same as the notification's, so a valid one is as good as one. We treat it as an early copy and keep the POST as the source of truth.
- **The receipt screen.** By default Redsys shows its own receipt with «Continuar» first; «No mostrar recibo» sends the customer straight back.
  - Sabadell: ask serviciotpv@paycomet.com to remove the intermediate screen (https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/instalacion/integracion-redireccion/descripcion-del-flujo).

### Asking for a payment's state: «Consulta SOAP»

- **There's no query on the REST API**: none in the REST manual or the parameters page.
- **The query is a SOAP service.** Sabadell documents it with its endpoints (checked: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/aspectos-operativos/consulta-soap-xml-de-transacciones/wsdl-del-servicio).
  - Endpoints: `https://sis-t.redsys.es:25443/apl02/services/SerClsWSConsulta` (test) and `https://sis.redsys.es/apl02/services/SerClsWSConsulta` (live).
  - Redsys's live WSDL (checked, https://sis.redsys.es/apl02/services/SerClsWSConsulta?wsdl): namespace `http://webservices.apl02.redsys.es`, operation `consultaOperaciones`, one string `cadenaXML`, the answer in `consultaOperacionesReturn`.
- **The request**, from the manual RS.TE.CEL.MAN.0021 v1.4 (a Redsys document; a copy is at https://github.com/Metadrop/redsys-query-php, and Sabadell's pages above carry the same content):
  ```xml
  <Messages><Version Ds_Version="0.0"><Message><Monitor><Ds_MerchantCode>…</Ds_MerchantCode><Ds_Terminal>…</Ds_Terminal><Ds_Order>…</Ds_Order></Monitor></Message></Version><Signature>…</Signature><SignatureVersion>HMAC_SHA256_V1</SignatureVersion></Messages>
  ```
  - `Monitor` lists every operation on one order: the payment, its refunds.
  - `Transaction` asks about one type.
- **It's signed in V1 only.**
  - The signature is HMAC-SHA256, with the 3DES key from `Ds_Order`, over the whole `<Version …>…</Version>` element; the manual: «SignatureVersion … actualmente es constante: HMAC_SHA256_V1».
  - Checked: the manual's example (order `5799L`) gives `1KoxTgTakbTprzJ2N/e9JJ8yw/C3QzeNafbUMCNGSFM=`.
  - `HMAC_SHA512_V2` is refused (`XML0030`) [sandbox]. So the Worker needs 3DES anyway, for this.
- **The answer:** `Ds_Amount`, `Ds_Order`, `Ds_Response`, `Ds_TransactionType`, `Ds_AuthorisationCode`, `Ds_State`, and more.
  - `Ds_State` is S requested, P authorising, A authenticating, F finished, T technical error, W at a wallet.
  - A refused payment came back `F` with `0195`. An attempt opened but never finished came back `S` with no response [sandbox].
  - `XML0024`: no operations for that order. `XML0023`: bad signature. `XML0041`: «el comercio no puede utilizar la consulta SOAP», so it may need switching on.
- **A newer query API** (`apis.redsys.es/…/operation/search`) is in Redsys's PHP library 2.0.1 (https://pagosonline.redsys.es/download/3214/). Its guide says query calls «no están soportadas aún». Not usable yet.

### Refunds

- **REST:** `POST https://sis-t.redsys.es:25443/sis/rest/trataPeticionREST` (test) or `https://sis.redsys.es/sis/rest/trataPeticionREST` (live).
  - The body is JSON with the three fields and `Content-Type: application/json`.
  - `DS_MERCHANT_TRANSACTIONTYPE` is `3`, with the **original** `DS_MERCHANT_ORDER` and the refund's amount (https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-operativa/devolver-o-anular-un-pago/).
  - V2 signing works here [sandbox], and the answer comes signed in the request's version.
- **Partial and several refunds** are allowed up to the amount paid.
  - [sandbox] €3 and then €1 on a €10 payment both answered 0900; going over answered `SIS0057`.
  - Refunds are possible for 365 days.
- **The answer:**
  - Success is `Ds_Response 0900`.
  - A failure is unsigned JSON, `{"errorCode":"SIS0xxx"}`, with HTTP 200.
- **There's no idempotency key.**
  - [sandbox] The same refund sent again within about 10 s was refused with `SIS0295` («Error de duplicidad de operación»), but **after about 11 s it went through again: refunded twice**.
  - Redsys says refunds may be retried after a timeout (REST manual, p.51, «timeout de 30 segundos … establecer un timeout mayor (unos 40 o 50 segundos)»).
  - So, as with PAYCOMET: record that a refund is being tried, and ask the query whether it already happened before trying again.
- **Bizum refunds** use the same type 3 (Bizum guide §2.3; 0900 [sandbox]).
- **Codes:**
  - `SIS0054`: no such order.
  - `SIS0056`: not authorised.
  - `SIS0057`: more than paid.
  - `SIS0214`: refunds not allowed.
  - `Ds_Response 950`: a refund not allowed.

### Language, currency, amounts

- **Catalan is 3** (`003`), Spanish 1, English 2: «Castellano-001, Inglés-002, Catalán-003…». Source: the 2016 migration guide, https://canales.redsys.es/canales/ayuda/documentacion/Guia%20migracion%20a%20HMAC%20SHA256%20-%20conexion%20por%20redireccion.pdf, p.41. Redsys's PHP library maps `ca` to `3`.
- **Euro is 978, in cents**: 12,49 € is `1249`.
- **No minimum amount is documented.** Bizum's limits aren't documented either (unverified).

### Styling the page

There are three levels, each validated by the bank before it's published:
1. colours and buttons;
2. a logo of at most 30 kB;
3. our own CSS file.

Source: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-tipos-de-integracion/desarrolladores-redireccion/; manual: https://pagosonline.redsys.es/download/2061/.

The tool may need the bank to switch it on. Two looks can be active, chosen per payment with `Ds_Merchant_PersoCode`.

### Limits that matter

- **Sabadell's default «velocity checks» break an event.** Checked, https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/medidas-de-seguridad/velocity-checks:
  - More than **3 authorised payments from one IP in 24 h** block that IP for 24 h, and the same goes for 3 refused ones.
  - The same per **card**.
  - **€1,500 per IP or per card** in 24 h.
  - Cards from outside Spain are blocked when their country differs from the payment's.
  - Changes go through the account manager.
  - At the Quina phones pay on mobile data (the venue has no Wi-Fi), behind carriers' shared IPs, and a customer pays several rounds with one card. **These must be lifted before the event.**
- **Sabadell's website requirements.** The bank reviews the site before sending the configuration data (https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/que-necesito/requisitos):
  - a test purchase possible;
  - a legal notice with the association's name, NIF and address;
  - a returns policy and contact channels;
  - the merchant's address and country visible during payment;
  - payments only from the website named in the contract.
- **Page lifetime:** `SIS0142` («Tiempo excedido para el pago») exists, but no duration is documented (unverified).
- **The test environment's port.** The test host answers on port 25443. Workers use custom ports in `fetch` from compatibility date 2024-09-02 (`allow_custom_ports`), for hosts not behind Cloudflare (https://developers.cloudflare.com/workers/configuration/compatibility-flags/). Checked: `sis-t.redsys.es` is Redsys's own address, and `sis.redsys.es` is on Akamai.
- **No Referer check is documented**: none of the published SIS errors mentions it.

### Testing before Sabadell's terminal

- **Redsys's public test terminal:** FUC `999008881`, terminal `001`, key `sq7HjrUOBfKmC576ILgskD5srU870gJ7` (https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/tarjetas-y-entornos-de-prueba/; the REST manual, p.45).
  - The same key signs every version.
  - It's public, so it may sit in test fixtures and `.dev.vars.example`.
- **Sabadell also publishes its own generic test merchant**, `327234688`, terminal 001 (https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/entorno-de-pruebas-tpv-virtual). Its own test FUC has to be asked for.
- **Test cards** (expiry 12/49, CVV 123):

| Card | Number |
|---|---|
| Visa, 3DS 2.2 | 4548810000000003 |
| Mastercard | 5576441563045037 |
| Visa frictionless | 4548814479727229 |
| Visa challenge | 4548817212493017 |

  - CVV 999, or an amount ending in ,96, is refused in the page's authentication simulator.
  - Bizum: phone `700000000` succeeds, `ko@ko.ko` fails (Bizum guide §3).
- **Notifications from sis-t.** Whether they reach any public URL isn't documented (unverified). Staging is the test.

## Other findings

- **Stripe forbids games of chance and lotteries.** Its restricted-businesses list (checked, last updated 22 Sep 2026, https://stripe.com/legal/restricted-businesses) prohibits «Games of chance including gambling…» and «Lotteries». It supports charity raffles only in eight countries, Spain not among them.
  - comandes sells the Quina's cards («Cartrons») through Stripe today.
  - Whether a charity *quina* counts is a question for the association, not settled here.
  - **Settled, 9 Dec:** the user says Stripe is okay with it. The cards stay on Stripe, as the fallback and for Tap to Pay.
  - PAYCOMET's high-risk list puts remote games of chance (MCC 7995 and others) under a Visa and Mastercard registration of USD 500 a year per scheme (https://www.paycomet.com/files/PAYCOMET_Productos_Comercios_Alto_Riesgo.pdf).
  - Tell the bank exactly what's sold.
- **PAYCOMET and Redsys come from the same bank and the same support team.** A second Sabadell terminal costs €3 a month (€6 on the third-sector terms).

## Sabadell's answers (9 Dec)

From PAYCOMET's support (Necomplus), which answers for Sabadell's Redsys terminals too, and Sabadell's WhatsApp assistant:
- **Apple Pay and Google Pay aren't available with Sabadell**, on Redsys or PAYCOMET (PAYCOMET's partners team: not before Q1 2027). Card and Bizum only.
- **Bizum** needs a Bizum contract signed at the branch; then support switches it on.
- **Credentials:** the FUC, the terminal and Canales access come once the terminal is registered. The SHA-256 key is read in Canales › Comercio › «Ver clave de firma» (shown for 10 seconds).
- **Settings:** notification, synchronisation and the URL parameters are set by us in Canales. REST refunds, the SOAP query and `HMAC_SHA512_V2` are asked for by email to serviciotpv@paycomet.com once the terminal exists.
- **Velocity checks:** changed through the branch once the terminal is active. An IP can also be whitelisted, but the venue has no Wi-Fi (the user, 10 Dec): customers pay on mobile data behind carriers' shared IPs, so the per-IP limit has to go entirely.
- **Fees, MCC, merchant name:** from the branch, not from support.

## What to ask Sabadell, and what to switch on

Written in Catalan, to be read out or sent as is. The technical terms are Redsys's own, in Spanish, so the bank's staff and PAYCOMET's support will recognise them.

1. **El producte.** Volem el **«TPV Virtual Redsys»** de Banc Sabadell, no la passarel·la PAYCOMET. Integració per **redirecció** (`realizarPago`), i **REST** només per a les devolucions. Ens confirmeu qui signa el contracte de comerç (PAYCOMET S.L.U.?), a quin compte s'abonen els cobraments i en quin termini?
2. **Les dades del comerç**, per escrit:
   - el **codi de comerç (FUC)**, de 9 xifres;
   - el **número de terminal**;
   - la moneda EUR (978);
   - la **clau secreta de signatura** (SHA-256), una per a l'entorn de **proves** i una altra per al **real**.

   Per quin canal ens les envien?
3. **Entorn de proves.** Donar d'alta el nostre FUC i terminal a **sis-t**, amb la seva clau de proves, i un usuari per al mòdul d'administració de proves (`https://sis-t.redsys.es:25443/canales/bsabadell/`).
4. **Mòdul d'administració real (Canales).** Un usuari amb **perfil administrador**, que pugui fer devolucions i consultar operacions.
5. **Notificacions.** Configureu el terminal així:
   - «Notificación online»: **HTTP**;
   - «Sincronización»: **Asíncrona**;
   - «Enviar parámetros en las URLs»: **Sí**;
   - **sense pantalla de rebut** de Redsys (que torni directament a la nostra web).

   Enviarem la URL de notificació (HTTPS) i les URL OK i KO a cada petició (`Ds_Merchant_MerchantURL`, `Ds_Merchant_UrlOK`, `Ds_Merchant_UrlKO`). Ens confirmeu que el terminal les accepta per petició?
6. **Operacions.** Habiliteu:
   - el pagament (tipus 0);
   - les **devolucions totals i parcials per REST** (tipus 3, `trataPeticionREST`);
   - la **«Consulta SOAP» d'operacions** (`SerClsWSConsulta`).

   Té cost cada devolució?
7. **La signatura.** Ens confirmeu que el terminal accepta la signatura **HMAC_SHA512_V2**, a més de la HMAC_SHA256_V1?
8. **Bizum.**
   - Contracte Bizum i activació al terminal, amb el botó a la pàgina de pagament.
   - Preu (la web diu 0,40 %, mínim 0,15 €).
   - Les devolucions Bizum per REST.
   - Import mínim i màxim per pagament.
9. **Apple Pay i Google Pay a la pàgina de pagament de Redsys.** Activeu-los al terminal. Té cost? També, si n'hi ha: PayPal, Click to Pay.
10. **«Velocity checks»: és el més important.** El dia de l'acte molts clients pagaran des de la mateixa wifi o la mateixa IP de l'operador, i una mateixa persona pagarà diverses vegades amb la mateixa targeta. Demanem que s'apugin molt, o es treguin:
    - el límit de **3 operacions per IP i per targeta en 24 h**;
    - el límit de **1.500 € per IP i per targeta en 24 h**;
    - el **bloqueig de targetes no espanyoles**.
11. **Les comissions, per escrit, per al TPV Virtual Redsys.**
    - Les condicions **Tercer Sector**: 0,30 %, mínim 0,07 €, primer TPV gratuït i **sense quota per inactivitat**.
    - Si no s'apliquen:
      - el preu per operació (0,40 % + 0,06 €, mínim 0,12 €);
      - si es cobra el «fraud scoring» de 0,02 €;
      - si es cobra la quota de 9 €/mes els mesos sense activitat.
    - El preu per a targetes d'empresa, estrangeres i Amex.
    - Els costos d'alta i de baixa.
12. **L'activitat.** Venem consumicions i **cartrons d'una quina benèfica** per internet. Està permès? Amb quin codi d'activitat (MCC) ens doneu d'alta? Si fos joc (7995), s'aplica la quota d'alt risc?
13. **La web.** Els dominis que hi haurà al contracte:
    - `comandes.barrakudesbegur.org`, la pàgina de comandes;
    - `quina.barrakudesbegur.org`, la de la quina.

    Revisareu la web abans de donar-nos les dades: digueu-nos què hi ha de constar (avís legal, NIF, adreça, política de devolucions, contacte).
14. **El nom al rebut i a l'extracte.** Quin nom de comerç veurà el client a la pàgina de pagament i a l'extracte del banc?
15. **Terminis.** Necessitem l'entorn de proves com més aviat millor. Volem fer un cobrament real de prova el **20 de desembre**, i cobrar de veritat el **22** (assaig) i el **27 de desembre** (la Quina).
16. **PAYCOMET.** També teníem demanat el TPV Virtual PAYCOMET. Si fem servir Redsys, el necessitem? Què costa tenir els dos?
17. **Suport tècnic.** Ens confirmeu el contacte: serviciotpv@paycomet.com, 902 365 650 (opció 2)?
