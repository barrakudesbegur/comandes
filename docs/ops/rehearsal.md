# L'assaig: the rehearsal script (Tue 22 Dec 2026)

A joint rehearsal of Comandes and quina on **production, in Stripe live mode**, on a separate event, "Assaig". Real payments of €0.50–€1, all refunded at the end. The night's runbook is [runbook.md](runbook.md); run its setup checklist first, in a shortened form.

Mark each scenario pass or fail in the results table at the end, with a note. Anything that fails becomes an issue before 24 Dec.

## Before starting

- **The event:** an admin creates "Assaig" copied from the Quina event (menu, stations, venue map), so the same table QRs work. A manager sets a few entries to test prices: one drink at €0.50, one food at €1.00, one alcoholic drink at €0.50, one entry "Limitat a 2". Opens it.
- **People and devices:**
  - **M1, M2:** members with personal phones, one iPhone and one Android (the Play build).
  - **MG:** a manager, with a phone.
  - **The bar tablet,** enrolled as a shared device for the bar.
  - **C1, C2:** two phones acting as customers. One iPhone with Apple Pay, one Android with Google Pay.
  - **Tech** with the laptop: Cloudflare, Stripe Dashboard (live), `wrangler tail`.
  - **quina:** the player app, and quina's console pointed at the Assaig event.
- **Money:** a €20 float in the bar's box, and €10 with M1. A Sabadell terminal.
- Floor members get their assigned tables (M1: tables 1–5).

Each scenario says who does what, and what should happen.

## 1. Payment methods

**1.1 Customer app, pay now (Apple Pay and Google Pay)**
1. C1 scans table 3's QR (Comandes' own link `comandes.barrakudesbegur.org/<slug>/t/<tableId>`), orders the €0.50 drink, "Recollir a la barra", pays with Apple Pay.
2. C2 does the same with Google Pay, and then once with the card form.
- Expect: each order rings on the bar view with its number; C1 and C2 see "Rebuda"; Stripe shows the payments with the order's metadata.

**1.2 Tap to Pay** (each platform where it's on)
1. M2 (Android, Play build): "Nova" › the €1.00 food › "Ara" › "Cobrar ara" › "Tap to Pay". C2 taps a card.
2. The same on M1's iPhone, if iPhone Tap to Pay is approved.
3. Optional: a payment above the contactless limit, so the card asks for a PIN on the phone. Refund it at once.
- Expect: success screen and haptic; the order handed over on the spot; the payment in Stripe as `card_present`.

**1.3 Stripe's own Terminal app** (only if iPhone Tap to Pay isn't approved)
1. M1 places an order in Comandes, "Cobrar després", and notes its number.
2. In Stripe's Terminal app (Terminal Operator role), M1 charges €0.50 and types the order number as the note.
3. Repeat with a wrong number in the note.
- Expect: the first payment attaches itself to the order. The second shows in the unmatched card payments list, and MG attaches it to the right order.

**1.4 Datàfon (external terminal)**
1. M1: an order for €1.00 › "Cobrar ara" › "Datàfon". Charge €1.00 on the Sabadell terminal, then confirm in the app.
- Expect: the order is paid with an `externalTerminal` payment; nothing in Stripe.

**1.5 Cash with change**
1. On the bar tablet, "Venda": the €0.50 drink ×3 (€1.50) › "Efectiu" › amount given €5.
- Expect: change €3.50 shown big, with the notes and coins to give; the bar's box expected rises by €1.50.

**1.6 QR per pagar**
1. M1: an order at table 2, "Cobrar després". Open it › "Cobrar" › "QR per pagar". C1 scans it and pays with Apple Pay.
- Expect: the QR screen turns to success on M1's phone; the order is paid; the pay link no longer works.

**1.7 Give-away and custom amount**
1. M1: one drink as "Invitació" with reason "member".
2. M1: "Import lliure" €0.70, description "Prova", paid in cash.
- Expect: the give-away owes nothing and isn't a payment; the custom amount shows its description in the order and the report.

**1.8 Split payment**
1. M2: an order of €1.50 › "Cobrar ara" › "Efectiu" €0.50, then "Tap to Pay" (or "Datàfon") for the €1.00 left.
- Expect: after the first payment, €1.00 stays shown as owed; after the second, paid. Paying more than what's owed is refused (cash above the price comes back as change).

## 2. Refunds

**2.1 By line, card** — MG opens 1.1's Apple Pay order › refund the line › reason.
- Expect: Stripe shows the refund; C1's order shows refunded.

**2.2 By amount, cash, on the shared tablet with a PIN** — on the bar tablet, acting member M2, open 1.5's sale › refund €0.50.
- Expect: the PIN pad asks for a manager's PIN; MG types it; the refund records MG as approver; the bar's box expected drops by €0.50.

**2.3 Datàfon** — MG refunds 1.4's order.
- Expect: the app says to refund it on the terminal; refund €1.00 on the Sabadell terminal; the refund is recorded.

**2.4 Customer cancel** — C2 places a paid order and cancels it from "Les meves comandes" before it's ready.
- Expect: refunded automatically; the ticket leaves the bar view; the order shows "Cancel·lada" with the reason.

**2.5 Manager cancel of a paid order** — MG cancels a paid order after the bar marked it "Llest".
- Expect: only a manager can; refunded by the original method.

## 3. Sold out

1. The "Limitat a 2" entry: C1 orders 1, M1 orders 1.
2. C2 tries to order it.
3. MG sets another entry "Esgotat" by hand, then back to "Disponible".
4. MG sets an entry to "Limitat a 6" and M1 sells one.
- Expect: after step 1 it shows "Esgotat" everywhere (member grid greyed, customer menu greyed, the quina player too); step 2 is refused with how many are left; step 3 shows and clears at once on every screen; step 4 sends MG the "5 left" push.

## 4. A delivery to a table, with the ID check

1. C1 at table 4 (scan its QR): the alcoholic drink and the €1.00 food, "Portar-m'ho", "Pagar quan m'ho portin".
2. The bar marks it "Llest".
3. M1 (table 4 is assigned to M1) gets the push "La comanda N de la taula … està llesta". In "Per portar", M1 selects it › "M'ho emporto".
4. M2 checks "Per portar": the order shows as taken by M1. C1 sees "De camí".
5. At the table, M1 sees "Demana el DNI", taps "No ha passat el DNI", then "Cobrar" › "Efectiu" for what's left.
- Expect: the alcohol line is removed with reason `idCheckFailed` (no PIN needed); what's owed drops; the cash payment marks the order delivered; C1 sees "Lliurada".

Repeat once with a delivery to a typed place ("Un altre lloc": "al costat de l'escenari").

## 5. A brief drop

1. M2 turns on airplane mode for 45 seconds. Meanwhile M2 places an on-the-spot order and takes it in cash, then marks another order "Lliurat".
2. Airplane mode off.
3. The bar tablet: Wi-Fi off for 30 seconds while C1 places two orders. Wi-Fi back on.
4. C2 locks the phone for two minutes while their order is prepared, then unlocks it.
- Expect: the offline banner shows at once and clears on reconnect; M2's actions reach the server once each (one order, one payment, the bar's box and M2's box right); the tablet catches up with both orders and rings; Tap to Pay and phone payments say they need a connection while it's missing; C2's order screen catches up with the status it missed (and the push arrived if it was allowed).

## 6. The shared tablet: acting member and manager PIN

1. On the bar tablet, tap the acting member chip › pick M1 › a counter sale in cash.
2. Switch to M2 › mark a ticket "Llest", then "Desfer", then "Llest" again.
3. As M2, toggle "Comandes de clients" off: it asks for a manager PIN. MG types a wrong PIN once, then the right one. Toggle it back on.
4. C1 tries to order while it's off.
5. On M1's phone: the profile (the photo at the top right) › "Fet al teu nom".
- Expect: the sale and the "Llest" are recorded in M1's and M2's names (identified as `selected`); the wrong PIN is refused and logged; the approval shows MG; C1 is told ordering is paused; M1 sees the counter sale listed.

(Five wrong PINs lock that member's PIN until they log in again on their own phone. Test that with a spare member account only.)

## 7. quina, end to end

With quina's person, on the player app:
1. A player phone scans table 5's quina QR (`quina.barrakudesbegur.org/26/t/<tableId>`).
2. It orders a drink and a «Cartró normal», delivery to the table, and pays on the phone.
3. The bar marks it "Llest"; M1 takes it and delivers it.
4. quina's cloud starts a round: «Cartró normal» becomes unavailable in the player app and in the member app. At the end of the round it sells again at the next round's price.
5. MG overrides «Cartró especial»'s price in the member app.
6. The player places an unpaid order and cancels it.
- Expect: the table label shows in the player app; the webhooks `order.placed`, `order.ready`, `order.taken`, `order.handed_over`, `order.cancelled` and `order.payment_updated` reach quina (Admin › API clients › quina › deliveries all 2xx); the player gets quina's pushes at ready and on its way; the card prices and availability follow the rounds, with each change in the price history; MG's override wins until quina's cloud next sets it.

## 8. The ready board, the rush and the guard

1. Open `https://comandes.barrakudesbegur.org/<slug>/llestes` on a spare screen. Five pickups go "Llest", then are collected one by one.
2. **A rush:** everyone with a phone (players included) orders at once for three minutes.
3. Tech, while the event is open: `npm run deploy:guard`.
- Expect: the board shows each number, the newest highlighted with a chime, and drops it once collected. During the rush nothing is refused except by the customer limits (one open unpaid order of up to €30); Workers Metrics show no errors. The guard refuses and names Assaig.

## 9. Plan B drill

1. The duty manager calls plan B. For 10 minutes, the bar works on paper: slips `P1`, `P2`…, two sales by card on the Sabadell terminal and two in cash (runbook.md › Pla B).
2. Two members enter the slips afterwards, as the runbook says.
- Expect: four orders named `Paper P1`…; the bar's box expected includes the paper cash; "Datàfon" in the metrics equals the terminal's total for the drill.

## 10. Refund everything, then close

1. **Before closing,** MG refunds every payment still standing: card ones through the app (by amount), "Datàfon" ones on the terminal, cash ones from the box (hand the coins back).
2. Stripe Dashboard: every Assaig payment refunded. (Stripe keeps its fees: a few cents each.)
3. MG runs "Tancar l'esdeveniment": leftover orders, count the bar's box and M1's box, the final report.
4. Check the Google Sheet (in the shared drive, named after Assaig), the CSV, and that the counts and differences match what was counted.
5. Tech: `npm run deploy:guard` now passes.

## Results

| # | Scenario | Pass? | Notes |
|---|---|---|---|
| 1.1 | Pay now: Apple Pay, Google Pay, card | | |
| 1.2 | Tap to Pay: Android, iPhone, PIN | | |
| 1.3 | Stripe's Terminal app, note matching | | |
| 1.4 | Datàfon | | |
| 1.5 | Cash with change | | |
| 1.6 | QR per pagar | | |
| 1.7 | Give-away, custom amount | | |
| 1.8 | Split payment | | |
| 2.1–2.5 | Refunds | | |
| 3 | Sold out | | |
| 4 | Delivery, ID check | | |
| 5 | Brief drop | | |
| 6 | Shared tablet, PIN | | |
| 7 | quina end to end | | |
| 8 | Ready board, rush, guard | | |
| 9 | Plan B drill | | |
| 10 | Refunds and closing | | |
