# Payment providers in Spain: alternatives to Stripe (1 Dec 2026)

Research for after the Quina (27 Dec 2026). Nothing here changes the plan for the Quina, which stays on Stripe.

## What we want

- Tap to Pay that comandes starts with the amount and gets the result back, on **iPhone and Android**.
- A standalone backup app from the same provider, for when our app fails.
- Online: Apple Pay and Google Pay buttons in our own cart that open the system sheet in one tap, with a card form as fallback.
- Cheaper than Stripe at our size: about 200 card payments of ~€15 per event.
- Accepts a Spanish *asociación sin ánimo de lucro*.

Stripe today: Tap to Pay 1.4% + €0.20, online 1.5% + €0.25 (EEA consumer cards). That is about €82 in person and €95 online per 200 × €15.

## Shortlist

| | Tap to Pay in comandes | Backup app | Own-cart Apple Pay / Google Pay | 200 × €15 in person | 200 × €15 online | Associations |
|---|---|---|---|---|---|---|
| Stripe | In-app SDK, iPhone and Android | Stripe Terminal and Dashboard apps (Android Tap to Pay in Spain still preview) | Yes | €82 | €95 | Yes |
| SumUp | In-app SDK, iPhone and Android (Android Tap to Pay SDK from a private repo, on request) | SumUp Business app, "Cajero" role | Yes (direct Apple Pay, Google Pay `gateway: sumup`) | €45 (1.49%), or €25/month flat to €2,500 | €59 (1.95%) | Yes per a third-party site; not on an official page |
| MONEI | iPhone in-app SDK; Android app-to-app (MONEI Pay / CloudCommerce); Expo module (app-to-app) | MONEI Pay, Cashier role | Yes (PaymentRequest component) | ~€22 (0.25% + Interchange++ ~0.4–0.5%) + €0.15/day | ~€90 (0.90% + €0.25 + Interchange++) | Unclear (legal forms: freelance, company) |
| Comercia (CaixaBank) | App-to-app, iOS deep link and Android service (signing hash allowlisted) | Smartphone TPV app | Apple Pay in their JS cashier only; Google Pay not found | ~€45 (0.9%, min €0.05, + €6–18/month) | ~€38 (0.9%, min €0.19) | Not stated |
| Viva.com | App-to-app on both (URL schemes) | Viva Terminal app | Google Pay yes; Apple Pay on own web page not documented | ~€51 (1.69%) + plan | ~€114 | Not found |

Android-only options, useful only alongside another provider: Sipay (Madrid; 0.70% in person, 0.70% + €0.10 online, €15/month per terminal; own-cart Apple Pay and Google Pay), Tapaya (Expo wrapper; 0.90% + €0.10 / 0.90% + €0.20 API pricing), Mollie (Android app-to-app; accepts `es-asociacion`; 1.20% Spanish cards in person, 1.20% + €0.25 online), Getnet, BBVA, Redsys SmartphonePOS, Paylands, myPOS.

Ruled out: Banco Sabadell / Paycomet (no SDK for its terminals; Google Pay only inside its hosted form; TPV-PC needs a Windows DLL), Revolut Business (associations unsupported in Spain), Adyen (aimed at large merchants), Square (Tap to Pay SDK in beta, no SDK listed for Spain).

## Open questions to ask before choosing

1. Do they accept a Spanish *asociación sin ánimo de lucro*?
2. Is selling bingo cards at our events allowed, or is it a restricted business (games of chance)?
3. SumUp: access to the Android Tap to Pay SDK.

## Sources

- Apple, Tap to Pay on iPhone providers by country: https://developer.apple.com/tap-to-pay/regions/
- SumUp: https://developer.sumup.com/terminal-payments/sdks/ · https://developer.sumup.com/online-payments/apm/apple-pay/ · https://developer.sumup.com/online-payments/apm/google-pay/ · https://www.sumup.com/es-es/precios/ · https://help.sumup.com/es-ES/articles/5J2FW1bTUbBFCRKVyzrTc-gestion-de-equipos · https://finantres.com/sumup-asociaciones/ (third-party)
- MONEI: https://docs.monei.com/monei-pay/in-app-tap-to-pay/overview.md · https://docs.monei.com/monei-pay/app-integration/getting-started.md · https://docs.monei.com/monei-pay/app-integration/react-native.md · https://docs.monei.com/manage-account/monei-fees.md · https://docs.monei.com/integrations/express-checkout.md · https://docs.monei.com/apis/graphql/types/enums/legal-form.md
- Comercia Global Payments: https://docs.globalpayments.es/en/docs/pos-integrated-payments/payment-integrated-with-smartphone-pos/ · https://globalpayments.es/pagos-presenciales/smartphone-tpv-ios/ · https://globalpayments.es/pagos-online/tpv-virtual/
- Viva.com: https://developer.viva.com/apis-for-point-of-sale/card-terminal-apps/ios-app/ · https://developer.viva.com/apis-for-point-of-sale/card-terminal-apps/android-app/ · https://www.viva.com/en-es/pricing
- Mollie: https://docs.mollie.com/docs/mobile-solutions · https://www.mollie.com/es/pricing · https://docs.mollie.com/reference/common-data-types
- Sipay: https://developer.sipay.es/docs/documentation/pcp/taptophone/ · https://sipay.es/precios/
- Tapaya: https://docs.tapaya.com/in-store/integration/sdk_integration · https://tapaya.com/en/pricing
- Stripe: https://stripe.com/en-es/pricing · https://docs.stripe.com/no-code/in-person · https://docs.stripe.com/terminal/payments/ready-made-apps
- Banco Sabadell / Paycomet: https://www.bsdev.es/es · https://docs.paycomet.com/en/recursos/espec/googlepay · https://docs.paycomet.com/en/recursos/espec/applepay
- Revolut: https://help.revolut.com/en-ES/business/help/setting-up-an-account/is-my-business-eligible/what-types-of-business-entities-are-supported/
