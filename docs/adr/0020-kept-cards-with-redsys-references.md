# A customer can keep their card, and later card payments are one tap on our own page

Typing a card on the bank's page for every round is slow, and the bank doesn't offer Apple Pay or Google Pay (its answer of 18 Dec, although its sites say it does). What it offers instead is Redsys's **pay-by-reference** (tokenization): Redsys keeps the card and gives the merchant a reference to charge it again. The bank switches it on per terminal, at the branch's request.

So a customer paying by card on Redsys's page can tick **«Recorda-la per a la propera»** (`saveCard`, never ticked to start with). That payment asks Redsys for a reference (`DS_MERCHANT_IDENTIFIER` `REQUIRED`, as a stored credential's first use: `COF_INI` `S`, `COF_TYPE` `C`). The customer's bank checks it as it would anyway: storing a card needs strong authentication. Redsys's notification brings the reference, the card's expiry and, when the bank sends them, its brand and last four digits. comandes keeps them for that **customer**, which means that phone at that event.

Their later payments are **«Pagar 3,00 € amb ···1234»**: `POST …/saved-card-payment` pays over Redsys's REST service with the reference.
- **Recorded first** (since ADR 0021): the room writes the payment down as being charged before Redsys is asked, so a charge is never lost, nor made twice.
- **Two calls:** `iniciaPeticionREST` gives the card's 3-D Secure version and the exemptions the terminal may ask for. `trataPeticionREST` then carries the browser's data (EMV 3-D Secure 2), plus the **low-value exemption** (`LWV`) up to 30 € where the terminal allows it.
- **No check:** the payment is authorised there and then. The customer never leaves our page.
- **The bank wants its check** (a challenge, or a refused exemption): the customer goes to Redsys's page with the reference. It shows no card form, only their bank's check, and they come back as from any bank page.
- **The card is refused:** they're offered the bank's page. A reference the bank no longer knows, or an expired card, is forgotten.

«Oblida-la» forgets it here and drops it at Redsys (transaction type 44). Closing the event forgets every card.

## Why the reference over REST, and the check on Redsys's page

The other way to do the check is our own: post the bank's challenge form, receive its result on a URL of ours, and finish with a third REST call. That's more code and more state, for the same screen: the challenge page is the customer's bank's either way. Redsys's page with the reference does the whole 3-D Secure flow, the 3DS Method included, and uses the notification and return we already have. Most payments here are small, so with `LWV` most never need the check.

No 3DS Method iframe on our page either. Without it `threeDSCompInd` is `N`, which the manual allows, at the cost of a check being a little likelier.

## Why not the alternatives

- **`DIRECTPAYMENT` (no authentication):** Redsys says one-click payments are customer-initiated and need strong authentication (REST manual p.38). Sis-t refuses them with `0195` («Emisor exige autenticación»).
- **Redsys inSite** (card fields in our page): every payment still types the card.
- **Wallet buttons on our page:** not offered by this bank (18 Dec). For next year: docs/plan.md › Later.
- **Keeping every card, with no box to tick** (the user asked, 18 Dec): consent is the only lawful ground to keep a card for later purchases (EDPB Recommendations 02/2021), it can't be presumed from a payment or given by a ticked box (CJEU, Planet49), and Visa's and Mastercard's stored-credential rules ask the cardholder's express consent before the first storage. So the box stays, as light as it gets: one line on «Targeta»'s panel.

## Consequences

- **Production is off until the bank says yes:** `REDSYS_SAVED_CARDS` is `off` in production, `on` on staging and locally. Turning it on is one var and a deploy.
- **PCI scope doesn't change** (SAQ-A): no card number reaches comandes or quina. The REST calls carry only Redsys's reference, which our terminal's key alone can use (Sabadell: «no tendrás que preocuparte de cumplir PCI-DSS para almacenar las referencias»).
- **Fraud on an exempted payment is ours, not the issuer's** (REST manual p.36). That's acceptable for drinks under 30 €.
- **Kept per customer, so per phone and event.** A customer who clears the phone, or comes to another event, keeps the card again. That's simpler than accounts, and the privacy policy can say «fins que tanqui l'esdeveniment».
- **quina's player** gets the same three operations in its subset, additively.

Decided on 18 Dec 2026, from the bank's answer and the user's «let's do what they suggest».
