# Our name and logo in customers' bank apps

Researched on 15 Dec 2026. No single company gives every bank the logo.

- **The name** is the bank's that takes the payment: Sabadell sets it on each terminal (physical and virtual), Stripe in its Dashboard. Visa makes that bank correct a name that confuses cardholders [visa, 1.5.1.12]. We want `BARRAKUDES BEGUR` everywhere. comandes sends Redsys no name, so the terminal's is used; PAYCOMET gets `BARRAKUDES BEGUR`.
- **The logo** is the choice of the customer's bank, which usually buys the data. Redsys has no field for one.
- **The rules:** Mastercard already makes Spanish banks show the trading name, location, contact details and logo, when available [mastercard, 6.2 Europe]. Visa asks for the name, address, phone and website from 23 Jan 2027, not the logo [visa, 4.1.8.9].

| Bank | Where it gets the data | Our way in |
|---|---|---|
| Sabadell | Snowdrop (Jan 2025): name, logo and map [sabadell]. Snowdrop uses Google Places [snowdrop] | Snowdrop, and the Google listing |
| BBVA | Google Places (2022), physical terminals only: a photo, not a logo [bbva] | The Google listing |
| Santander | A map of purchases; its supplier isn't public | The bank |
| CaixaBank, imagin, N26 | Nothing public found | The bank |
| Revolut | Unclear | The customer: «Improve merchant info» on the payment |
| Wise | Its own team, which added our logo (Dec 2026). Past payments don't change | Done; a new payment on the physical terminal isn't checked |

- **Google's listing** is found from the card text as it is (`BARRAKUDES BEGUR BEGUR ES` opens it, 15 Dec). **Verified on 17 Dec** (after the video Google asked for), so since 18 Dec it's public as «Barrakudes Begur», the card's name: an app that shows Google's name shows ours. It has our logo and photos (the public panel shows the map instead), and no phone or hours.
- **Ethoca** (Mastercard): our logo is approved since Sep 2024, but it doesn't reach our customers' banks.
- **Brandfetch:** claimed and verified. None of these banks is known to use it, and its Transaction API didn't match our card text on 15 Dec.
- **Bizum:** not known what the bank apps show for a shop.
- **Apple:** our brand is verified in Apple Business and linked to Stripe's Tap to Pay, so that payment's screen shows our logo [apple-pay]. On 15 Dec it was still named «Barrakudes», with no location, and Maps didn't find us. We add no location: Apple wants a place the public can visit, and the association's address is only a legal one (the user, 15 Dec). Apple doesn't say how Wallet picks the logo for other terminals; users say it comes from Maps [apple-brand].
- **Tapix** (Dateio) names Revolut, ING and bunq as clients [tapix], so it's the way in for those three.

## Who to write to

| Who | Address | Where it's published |
|---|---|---|
| Tapix (Revolut, ING, bunq) | info@dateio.eu | Its website |
| CaixaBank and imagin, app | info.app.caixabank@caixabank.com | App Store and Google Play |
| BBVA, app | bbvabancamovil@bbva.com | Google Play |
| Santander, app | apps_movilidad@gruposantander.es | App Store and Google Play |
| N26 | support@n26.com | Google Play |

**Snowdrop added us (16 Dec, a day after its contact form):** its QA says our details are in its data and «should now be returned». So Sabadell's app should show our name and logo on new payments; nobody has seen it yet. It didn't say which other Spanish banks use it.

Asked on 15 Dec, no answers yet: Tapix, CaixaBank, BBVA, Santander and N26. The banks were also asked which company supplies their data: write to that one next.

The physical terminals (three) have a merchant number of their own, different from the virtual terminal's (Sabadell, 15 Dec; the user has both). Anyone asked for our logo needs both numbers: those asked on 15 Dec got only the virtual one, and need a follow-up.

Sabadell sent the question of the name and the logo on to PAYCOMET's terminal support (serviciotpv@paycomet.com), which answered on 16 Dec that it only does technical support for the virtual terminal and doesn't know about the app's logo. It said nothing of the name. The logo was then asked of Sabadell's own app team, app@bancsabadell.com (the address on the app's store pages), and PAYCOMET's support was asked again who sets the name the card gets, both on 16 Dec.

Sabadell's App Store screenshots show what we're after: a payment's detail with a map, the shop's logo and its name, and logos in the list.

The name set in the admin module («Barrakudes Begur») doesn't reach the card: on 14 Dec Wise received `BARRAKUDES BEGUR` from the live virtual terminal. Sabadell was asked for the spelling without capitals; if it agrees, change `STATEMENT_NAME` in `apps/api/src/integrations/paycomet/payments.ts` too.

## References

- [visa] https://corporate.visa.com/content/dam/VCOM/download/about-visa/visa-rules-public.pdf (24 Oct 2026)
- [mastercard] https://26201168.fs1.hubspotusercontent-eu1.net/hubfs/26201168/mastercard-rules.pdf (3 Jun 2025, a vendor's copy)
- [sabadell] https://thepaypers.com/fintech/news/banco-sabadell-partners-with-snowdrop-to-enhance-app-experience
- [snowdrop] https://cloud.google.com/customers/snowdrop
- [bbva] https://www.bbva.com/es/bbva-integra-en-su-app-en-espana-google-maps-platform-para-ofrecer-mas-informacion-sobre-pagos-en-comercios/
- [apple-brand] https://support.apple.com/guide/business/add-a-brand-abcba97d099e/web
- [apple-pay] https://support.apple.com/guide/business/display-your-brand-during-payment-abcbd58ead6b/web
- [tapix] https://www.tapix.io/
