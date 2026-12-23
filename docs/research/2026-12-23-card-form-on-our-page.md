# The card form on our own page (Redsys inSite)

Asked on 23 Dec 2026: can the card form be in our page, without going to Redsys's? Yes for the page, no for Redsys: the fields are Redsys's own frames inside ours, and Redsys still takes the payment. Not built.

## What was tried (sis-t, Redsys's public test terminal)

- `getInSiteFormJSON` draws the form in a frame on a page of ours: number, expiry and CVV, in one box, with the browser's card autofill (`cc-number`, `cc-exp`, `cc-csc`). Redsys's own page also asks for the holder's name.
- It hands our page an operation id (`idOper`). `iniciaPeticionREST` and `trataPeticionREST` take it in place of the card, as `cards.ts` already does with a kept card's reference.
- An unsaved card with the low-value exemption: paid (`0000`), without leaving the page.
- A card to keep (`IDENTIFIER` `REQUIRED`): the bank's check (`ChallengeRequest`), as on Redsys's page.
- The older `getInSiteForm` with positional arguments drew nothing.

## What it needs

- **The bank:** each site's domain among the terminal's «Dominios inSite permitidos». Sabadell's test terminal refuses to be framed from any other (`frame-ancestors 'none'`). Two domains: comandes' and quina's player's. Reports differ on whether the merchant can edit the list or has to ask.
- **The bank's check, taken by us.** On a challenge there's no going to Redsys's page as a kept card does: the card would have to be typed again. So: post the bank's challenge form, take its answer on a URL of ours, and finish with a third REST call.
- **Both apps:** the form in comandes' customer app and in quina's player, and Redsys's script and frame in their CSP.
- **PCI:** still no card number on our side. Card fields of our own, sent over REST, need a PCI DSS certification (Sabadell › Integración REST), so that's out.
- **Redsys's page stays** as the way out when the frame doesn't load.

## Sources

- Redsys › inSite: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-tipos-de-integracion/desarrolladores-insite/
- Redsys's REST manual v4.0.1 (17 Oct 2025): https://pagosonline.redsys.es/download/1738/
- Sabadell › Integración REST: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/instalacion/integracion-rest
- The allowed domains: https://sis-d.redsys.es/websantander/conexion-insite.html, https://www.enriquejros.com/redsys-integrado-woocommerce/
