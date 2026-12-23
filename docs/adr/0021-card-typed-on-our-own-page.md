# A card is typed on our own page, in Redsys's frame

Leaving the app to type a card on Redsys's page, and coming back, is the slowest step of a first order. The user asked for the card form on our own page, with our look: a frame that still looks like Redsys's would be worse than going to its page (23 Dec 2026).

So while the event's `redsys.cardForm` is on, «Targeta» shows one box of ours with the number, the expiry and the CVV. The three fields are **Redsys's inSite**, one frame in its compact layout, painted with our colours. The label, the border, the ring, the errors and the button are ours. The frame gives our page an operation id for the card, and comandes pays with it over the same REST calls as a kept card (ADR 0020). The card's number never reaches comandes or quina.

- **One frame, not three.** An iPhone fills a saved card in one tap only when the fields share a frame. With three frames the expiry never fills (tried on a real iPhone, docs/research/2026-12-23-card-form-on-our-page.md).
- **Without Redsys's script.** The frame's address and its few messages are all we need (docs/spec/api.md › The card form), so no script of theirs runs on our pages, and the CSP opens only `frame-src`.
- **The payment first, then the charge.** The room records the payment as pending, and only then does comandes ask Redsys, once per try. If the answer is lost, the notification or the polling settles it, and no other card payment starts on that order for 75 seconds.
- **The low-value exemption** is asked for up to 30 € when the card isn't kept and Redsys says the terminal may (`Ds_Excep_SCA`). It doesn't wait for `REDSYS_LOW_VALUE_EXEMPTION`, which is for Redsys's page, where nothing can be asked first.
- **Keeping the card** («Recorda-la») works as before, and always gets the bank's check.

## The bank's check is ours to run

A kept card goes to Redsys's page for its check (ADR 0020). A typed card can't: that page would ask for it again. So comandes does the three steps. Our page `/v1/redsys/pay/{ref}` posts the customer to their bank's screen, the bank posts its answer to `/v1/redsys/check/{ref}`, and a third REST call ends the payment. The answer comes through the customer's browser and proves nothing by itself: Redsys asks the bank (a made-up one gets `SIS0593` on sis-t). It's used once, and only while the payment is still the order's.

The check takes the whole page, not a frame: bank apps open from it and come back to it more reliably, and our own return already handles it.

## When it can't be used

The app goes to Redsys's page by itself, as before this ADR, when:
- the frame doesn't load or answer, or the bank doesn't list our site (`msg18`);
- the card has no 3-D Secure 2, or its bank refuses the exemption (`0195`). Redsys drops the typed card with any refusal (`SIS0508` on sis-t), so typing it again can't be avoided there;
- an order has had five refused tries. A form that answers yes or no at once is what someone with stolen numbers looks for.

## Why not the alternatives

- **Our own inputs, sending the number ourselves:** needs a PCI DSS certification, and Sabadell's test terminal refuses it (`SIS0252`).
- **Three separate frames** look the same, but the expiry doesn't fill on iPhones.
- **Redsys's ready-made form** looks like Redsys's.
- **Stripe's form** already does all this in our page, at a higher fee. It stays as the fallback.

## Consequences

- **Production is off until the bank says yes:** `REDSYS_CARD_FORM` is `off` in production, `on` on staging and locally. Sabadell has to list both sites, comandes' and quina's, in the terminal's «Dominios inSite permitidos». On Sabadell's test terminal the list is empty, so staging always falls back to Redsys's page.
- **PCI is a question for the bank.** A form in the processor's frame is usually SAQ A, like a redirect, but sources disagree. Ask before turning it on.
- **Our box crops Redsys's layout** (its empty header and its footer), so a change of theirs could shift the fields. Turning `REDSYS_CARD_FORM` off brings back Redsys's page in both apps, with a deploy and no release.
- **quina's player** gets the same operations in its subset, additively, and its own box.

Decided on 23 Dec 2026, by the user.
