# A card is typed on our own page, in Redsys's frame

Leaving the app to type a card on Redsys's page, and coming back, is the slowest step of a first order. The user asked for the card form on our own page, with our look: a frame that still looks like Redsys's would be worse than going to its page (23 Dec 2026).

So while the event's `redsys.cardForm` is on, «Targeta» shows one box of ours with the number, the expiry and the CVV. The three fields are **Redsys's inSite**, one frame in its compact layout, painted with our colours. The label, the border, the ring, the errors and the button are ours. The frame gives our page an operation id for the card, and comandes pays with it over the same REST calls as a kept card (ADR 0020). The card's number never reaches comandes or quina.

- **One frame, not three.** An iPhone fills a saved card in one tap only when the fields share a frame. With three frames the expiry never fills (tried on a real iPhone, docs/research/2026-12-23-card-form-on-our-page.md).
- **Without Redsys's script.** The frame's address and its few messages are all we need (docs/spec/api.md › The card form), so no script of theirs runs on our pages, and the CSP opens only `frame-src`.
- **The payment first, then the charge.** The room records the payment as being charged, and only then does comandes ask Redsys, once per try. Until Redsys's word is known the payment is *unresolved*, and no other phone payment starts on that order: not another card, Bizum, Redsys's page or Stripe. The customer sees «Confirmant el pagament…» meanwhile. How that ends is below, under «When the answer is lost». Kept cards (ADR 0020) charge the same way since this ADR; until then they were charged before anything was recorded.
- **The low-value exemption** is asked for up to 30 € when the card isn't kept and Redsys says the terminal may (`Ds_Excep_SCA`). It doesn't wait for `REDSYS_LOW_VALUE_EXEMPTION`, which is for Redsys's page, where nothing can be asked first.
- **Keeping the card** («Recorda-la») works as before, and always gets the bank's check.

## The bank's check is ours to run

A kept card goes to Redsys's page for its check (ADR 0020). A typed card can't: that page would ask for it again. So comandes does the three steps. Our page `/v1/redsys/pay/{ref}` posts the customer to their bank's screen, the bank posts its answer to `/v1/redsys/check/{ref}`, and a third REST call ends the payment. The answer comes through the customer's browser and proves nothing by itself: Redsys asks the bank (a made-up one gets `SIS0593` on sis-t).

Before that call the room decides, in one step. The try must be in time (15 minutes at most), its payment still pending, and **the order must still owe the money**: a member may have taken cash while the customer was at their bank. Then it marks the payment as being charged, so an answer posted twice charges once, and the second one waits with the first. If any of that fails, or the room can't answer, nothing is charged and the customer goes to their order.

While the check is open, a refusal from Redsys's query or notification doesn't fail the payment. We don't know what Redsys's query says of a payment waiting for its bank, and an approval may still be on its way. Only the call that ends the check says, or the try's end. A check nobody finishes is ended by the room's alarm, which also clears what D1 kept for it.

The check takes the whole page, not a frame: bank apps open from it and come back to it more reliably, and our own return already handles it.

## When the answer is lost

Redsys may have taken the money, so nothing is assumed:
- its notification settles it, usually within seconds;
- the room asks Redsys's query at 20 and 45 seconds, then at 80, past the longest its two calls can take (75 s, counted from when Redsys is asked). If Redsys still doesn't have it finished by then, it never will, and the payment fails;
- if the query can't be reached either, the order is let go after 5 minutes;
- a charge that fails before Redsys is asked is let go at once. The same request sent again gets `validation`: start another payment.

Failed or let go, it's still asked about as any payment, until 30 minutes. A success that comes late counts, and whatever is too much goes back (`overpaid`).

**The lock runs out by the clock too**, at 6 minutes. The alarm is what settles a charge, but it asks Redsys about one payment at a time, up to 10 seconds each, and an order mustn't wait for an alarm that's late.

**What happens to the order meanwhile:**
- its 15 minutes don't end while its card is being charged. They end as soon as that's settled, or with the lock;
- switched to pay at handover, it's placed, and still waits for the charge;
- cancelled, or expired as the event closes, nobody waits any more and the lock goes. Money that was taken is found by the polls, and goes back;
- a member can't cancel the payment itself (`conflict`): that wouldn't stop the charge.

## When it can't be used

The app goes to Redsys's page by itself, as before this ADR, when:
- the frame doesn't load or answer, or the bank doesn't list our site (`msg18`);
- the card has no 3-D Secure 2, or its bank refuses the exemption (`0195`). Redsys drops the typed card with any refusal (`SIS0508` on sis-t), so typing it again can't be avoided there;
- too many cards were refused: five in an hour for one customer, whatever the order, or forty in ten minutes at the event, which stops it for everybody for the next ten. Meanwhile the event doesn't offer the form (`redsys.cardForm`) nor hand it out, so nobody types a card just to be sent elsewhere, and the log says when it starts. A form that answers yes or no at once is what someone with stolen numbers looks for. There's no limit by address: everyone at the venue shares one.

## Why not the alternatives

- **Our own inputs, sending the number ourselves:** needs a PCI DSS certification, and Sabadell's test terminal refuses it (`SIS0252`).
- **Three separate frames** look the same, but the expiry doesn't fill on iPhones.
- **Redsys's ready-made form** looks like Redsys's.
- **Stripe's form** already does all this in our page, at a higher fee. It stays as the fallback.

## Consequences

- **The bank lists the sites:** `REDSYS_CARD_FORM` is `on` in production since 24 Dec 2026, when both sites, comandes' and quina's, went into the live terminal's «Dominios inSite permitidos». A new address needs listing first. On Sabadell's test terminal the list is empty, so staging always falls back to Redsys's page.
- **PCI:** a form in the processor's frame is usually SAQ A, like a redirect, but sources disagree. Asked, the terminal's support said on 24 Dec 2026 that listing the sites needs no PCI validation from us.
- **Our box crops Redsys's layout** (its empty header and its footer), so a change of theirs could shift the fields. Turning `REDSYS_CARD_FORM` off brings back Redsys's page in both apps, with a deploy and no release.
- **quina's player** gets the same operations in its subset, additively, and its own box.

Decided on 23 Dec 2026, by the user.
