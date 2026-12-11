# Sabadell's review of the website

Before it sends the Redsys terminal's login details, Banco Sabadell reviews the website registered for it, https://comandes.barrakudesbegur.org. This page lists what the bank asks, where the site meets it, and what's left for the user. The association's details are never in this repo: every page reads them from the organization (`GET /v1/organization`), which an admin edits in the member app.

## What the bank asks, and where the site meets it

| Requirement | Where it's met |
|---|---|
| The site is reachable | `/`: the front page, for anyone without a table QR. |
| What's sold complies with the rules in force | `/` › «Esdeveniments» › «Menú»: drinks, food and the event's own items (the Quina's cards), with prices including VAT, and the no-under-18 sign on alcohol. `/condicions` › «La venda» says alcohol isn't sold to minors. |
| Tax details: name, NIF, address, phone | `/` › «Qui ven»; `/condicions`; `/avis-legal`; each event's «Qui ven» (`/<event>/qui-ven`). The phone shows wherever the seller does, once it's set (see below). **They must be the contract's, word for word** (11 Dec): the address the bank has includes «Local Municipal». |
| Returns policy | `/condicions` («Condicions de venda i devolucions» on `/`) › «Cancel·lacions i devolucions»: no right of withdrawal; a paid order cancelled before it's ready is refunded; something served wrong or in bad shape is replaced or refunded; refunds go back the way it was paid. The same text is each event's «Qui ven» and quina's «Qui ven i condicions». |
| Shipping policy | `/` › «Qui ven», and `/condicions` › «Sense enviaments»: nothing is shipped; the order is collected at the bar or brought to the table. |
| The costs of shipping and returns, and the country (11 Dec) | `/condicions`: «Sense enviaments» says there are no shipping or customs costs; «Cancel·lacions i devolucions» says returns cost nothing and are settled at the event, in Spain. |
| The PSD2 notice in the legal notice (11 Dec) | `/avis-legal` › «Pagaments», and the privacy policy (`/privadesa`, each event's, quina's): the connection's data goes to the card's issuing bank to validate the payment, under EMVCo's, Mastercard's and Visa's rules and PSD2 (`PAYMENT_CONNECTION_NOTICE`). |
| A test purchase is possible | See "Test purchase" below. |
| The merchant's address and country during payment | The checkout (`/<event>/cistella`), above «Pagar»: «Ven: name · NIF · address · phone». The same on the pay page of a member's pay QR (`/<event>/pagar/…`). comandes' own page that opens Redsys's (`/v1/redsys/pay/{ref}`) says it under the amount. The order page's footer repeats it. PAYCOMET's flow goes straight to PAYCOMET's page, with no page of ours in between. The country shows once the address carries it (see below). |

## Test purchase

- **Production.** `/` lists the next real event: today the Quina, as a draft («Aviat»), whose menu and prices can be browsed. Orders open when a manager opens the event, and from then on a purchase is real. Nothing is listed after an event closes.
- **Without real money: staging,** https://comandes-staging.barrakudesbegur.org/assaig. It's the same app, and since 10 Dec it pays on Redsys's public test terminal (`redsys: { livemode: false }`; Stripe in test mode is the fallback). «Menú» › add something › «La cistella» › «Pagar» opens Redsys's test page: card `4548 8100 0000 0003`, CVV `123`, expiry `12/49`. Its seller details are staging's placeholders, not the association's.
- **Not the demo event «Demostració».** On production it pays with Stripe in live mode, and once Redsys's secrets are set it would pay on Redsys live by default (ADR 0017): a "test" there charges a real card for an order nobody serves. It's also the app stores' review event (ADR 0009). `/` never lists it. Leave its customer ordering paused.

## Left for the user

- **If the bank wants to test-buy before the Quina opens,** give it staging's address above. Don't open the real Quina early, and don't unpause the demo.

## Done

- **Deployed 9 Dec** (ac417c6, 7c2b3d5): staging API 248635d5, production API 18aed1a3. quina had the shape first; nothing in its subset changed.
- **No event has a reserved slug**, checked on staging and production before the deploy (0 rows). To check again:

  ```sh
  npx wrangler d1 execute DB --remote --env production --json --cwd apps/api \
    --command "SELECT id, slug, status FROM events WHERE slug IN ('condicions', 'privadesa', 'avis-legal', 'galetes', 'v1', 'assets')"
  ```
- **Seen on production:** `/` lists «Quina Musical» («Aviat», Sunday 27 Dec, 20:00), «Qui ven» with the name, NIF, address and email, the no-shipping line and «Condicions de venda i devolucions»; `/condicions` shows the sale and returns terms.
- **The phone and the country, set by the user (seen 10 Dec):** production's `GET /v1/organization` has the phone, and the address ends with «, Espanya», so the seller line shows both wherever it appears.
- **The bank's check started (10 Dec):** PAYCOMET's support, which registers the terminal, asked to confirm the URL (the request still named www.barrakudesbegur.org) and any access details. The user answered the same day: https://comandes.barrakudesbegur.org, public with no login, the staging test purchase above, and links to comandes' and quina's source code.
- **The review's result (11 Dec):** support sent the test terminal and one issue: the address on the site didn't match the contract's. The user gave the contract's, and it's set on production (read back from `GET /v1/organization`). The email's two notes (the PSD2 notice, the costs of shipping and returns) are on the site too. The user replied the same day that it's fixed. Next: the live terminal's registration.
- **A browser that has visited an event** opens that event at `/` on a new visit, as before. A reviewer's fresh browser sees the front page.
