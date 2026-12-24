# The card form on our own page (Redsys inSite)

Asked on 23 Dec 2026: can the card form be in our page, without going to Redsys's? Yes for the page, no for Redsys: the fields are Redsys's own frames inside ours, and Redsys still takes the payment. Built the same day: ADR 0021.

## The one to build: one box, one frame

Card autofill decides it. On a real iPhone (Safari, 23 Dec, with a test card):

| Layout | Autofill |
|---|---|
| Three separate fields (below) | The number and the CVV fill, one tap each. The expiry never does, though Safari offers it: not with a hint in the field, nor as month and year apart |
| One frame with the three fields | One tap fills everything |

Chrome's own autofill fills both layouts (its DevTools `Autofill.trigger`), so this is Safari's. So: Redsys's one-frame form in its compact layout (`estiloInsite` `inline`, `ocultarBoton`), which has no labels or card logos, inside a box of ours:

| comandes, light | comandes, dark | quina |
|---|---|---|
| ![Light](2026-12-23-card-form/one-light.png) | ![Dark](2026-12-23-card-form/one-dark.png) | ![quina](2026-12-23-card-form/one-quina.png) |

- **Ours:** the label, the border, the corners, the focus ring, the background, the text's colour, size and weight, the errors and the button. In dark it takes `--card-face`, so the brand's mark reads.
- **Redsys's:** the three small icons (the first turns into the card's brand) and the thin lines between the fields. Its help line and logo are below the part our box shows.
- **How:** `styleBox` makes the group two 52 px rows (`display:grid`), and the frame sits 20 px up, past its header. `!important` on the font beats the Roboto it forces. Our button posts `payFromModule`; the frame answers `merchantValidation`, and our page replies `{ validation: 'OK' }`; then comes the `idOper` or an error code (`msg16`: the number).
- **Checked on sis-t:** paid (`0000`) in the three looks, and a wrong number refused.
- **To mind:** the box crops Redsys's layout, so a change of theirs could shift it. Redsys's page stays one tap away.
- **To check on an iPhone:** this compact layout. The one that filled was Redsys's roomier one (`twoRows`), with the same fields in one frame.

## Tried first: separate fields

The all-in-one form looks like Redsys's, which is worse than going to its page (the user, 23 Dec). Its script also draws each field alone (`getCardInput`, `getExpirationInput`, `getCVVInput`), a plain input that takes the CSS we send. So everything around it is ours. The first field in each picture is a real one of ours, to compare:

| Light | Dark | A wrong number |
|---|---|---|
| ![Light](2026-12-23-card-form/light.png) | ![Dark](2026-12-23-card-form/dark.png) | ![Error](2026-12-23-card-form/error.png) |

The same fields in quina's player, inside its real components (the drawer, the folder tabs, the switch, the notice and the button; a test page, not its app):

| Filled in | A wrong number |
|---|---|
| ![quina](2026-12-23-card-form/quina.png) | ![quina, error](2026-12-23-card-form/quina-error.png) |

- **Ours:** the box, the label, the focus ring, the error and its words, and the button. Redsys's own button is hidden and ours calls the script's `payFromModule()`. Redsys's guide doesn't mention that function; without it, its button frame takes our colours.
- **Redsys's:** the digits as they're typed. Its page allows no font of ours, so they use the phone's (a rounded one on iPhones).
- **Checked on sis-t:** our button paid (`0000`) in light and dark, and quina's too; a wrong number came back as an error code for our own message.
- **Why not plain inputs of ours:** the card number would pass through our page and API. Sabadell's terminal refuses that (`SIS0252` on its test one) without a PCI DSS certification.
- **To check on real phones:** card autofill across the three fields (Chrome fills frames of one origin together; nothing found for iPhones), the keyboard, and how screen readers name the fields.
- **PCI:** sources disagree on whether separate fields count as SAQ A, like the redirect, or as SAQ A-EP, which asks for more. Sabadell decides: ask before it goes live.

## The all-in-one form (sis-t, Redsys's public test terminal)

- `getInSiteFormJSON` draws the form in a frame on a page of ours: number, expiry and CVV, in one box, with the browser's card autofill (`cc-number`, `cc-exp`, `cc-csc`). Redsys's own page also asks for the holder's name.
- It hands our page an operation id (`idOper`). `iniciaPeticionREST` and `trataPeticionREST` take it in place of the card, as `cards.ts` already does with a kept card's reference.
- An unsaved card with the low-value exemption: paid (`0000`), without leaving the page.
- A card to keep (`IDENTIFIER` `REQUIRED`): the bank's check (`ChallengeRequest`), as on Redsys's page.
- The older `getInSiteForm` with positional arguments drew nothing.

## What it needs

- **The bank:** each site's domain among the terminal's «Dominios inSite permitidos». Sabadell's test terminal refuses to be framed from any other (`frame-ancestors 'none'`). Two domains: comandes' and quina's player's. Reports differ on whether the merchant can edit the list or has to ask.
- **The bank's check, taken by us.** On a challenge there's no going to Redsys's page as a kept card does: the card would have to be typed again. So: post the bank's challenge form, take its answer on a URL of ours, and finish with a third REST call. Redsys's script has helpers for it (`init3DS`, `set3DSResult`), not tried.
- **Both apps:** the form in comandes' customer app and in quina's player, and Redsys's script and frame in their CSP.
- **PCI:** still no card number on our side. Card fields of our own, sent over REST, need a PCI DSS certification (Sabadell › Integración REST), so that's out.
- **Redsys's page stays** as the way out when the frame doesn't load.

## Sources

- Redsys › inSite: https://pagosonline.redsys.es/desarrolladores-inicio/documentacion-tipos-de-integracion/desarrolladores-insite/
- Redsys's REST manual v4.0.1 (17 Oct 2025): https://pagosonline.redsys.es/download/1738/
- Sabadell › Integración REST: https://www.bsdev.es/es/venta-a-distancia/pasarela-pagos/tpv-virtual-banco-redsys/instalacion/integracion-rest
- The allowed domains: https://sis-d.redsys.es/websantander/conexion-insite.html, https://www.enriquejros.com/redsys-integrado-woocommerce/
