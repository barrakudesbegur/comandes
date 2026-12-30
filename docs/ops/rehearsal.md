# L'assaig: the rehearsal script

**2026 live integration checks.** For training the bar team, use [Bar practice without real payments](bar-practice.md).

**There's no rehearsal on 22 Dec** (the user, 17 Dec). The rehearsal is the one by video call on Thu 17 Dec, and some checks can be done in the venue on the morning of Sun 27 Dec. So the scenarios below are split over three moments, and nothing that can be proven earlier waits for that morning.

Everything runs on **production, with live payments** (Redsys's live terminal, the bank's, and Stripe's live mode). Customers pay on Redsys's page by default, with the switch to Stripe and back drilled in 10 (ADR 0015, 0017). Real payments of €0.50–€1.50, all refunded. The night's runbook is [runbook.md](runbook.md).

Mark each scenario pass or fail in the results table at the end, with a note. Anything that fails becomes an issue before 24 Dec.

## Which check, when

| When | Event | What |
|---|---|---|
| **Thu 17 Dec, by video call** | «Assaig 17 desembre» | In the members' guide: 1.2 (0,50 € on an iPhone and an Android, refunded), 1.4, 1.5, 1.6's screen without paying, 1.7, 4 without the ID check, 7, and a test push on each phone («Prova els avisos»). Besides: a real Bizum from quina's player, refunded from the order's detail (2.1), and the bank's page opened from a Spanish connection, to see whether it offers Bizum |
| **The same night, once the call ends** | the same, before closing it | 10 in short: «Pagaments en línia» › «Stripe», one real phone payment with Apple Pay or Google Pay, back to the bank, both refunded. Then 13: refund, count, close, and read the Google Sheet |
| **At home, 18–24 Dec** | «Assaig 17 desembre» reopened, or a throwaway copy of «Quina Musical»; closed after each session, since an open event blocks deploys | 2.1b, 2.4, 2.5, 3, 5, 6, 8 without the rush, 10 whole (the late payment included), 11 and 12. Two phones and a tablet are enough. 1.1's step 4 (five payments with one card) only once the bank confirms the limits are lifted |
| **In the venue, the morning of Sun 27 Dec** | «Quina Musical» itself | Only what needs the place: the runbook's setup checklist (runbook.md › Muntatge), with the network at the bar and the farthest tables, the real tablets, terminals and printed table QRs, and one order from a table QR, paid and refunded |

9 (plan B on paper) is explained on the call; the bar can practise it any day, with no event open.

**Cut down on 17 Dec, after the call** (the user): what's left to do is one real Bizum and one real card payment, refunded (status.md › Start here). Tap to Pay and Stripe's Terminal app (1.2, 1.3) won't be used, for Stripe's fees. The rest of the «At home» row is optional.

## Before: a live 1 € test with each provider (by Sun 20 Dec)

Once the bank's live terminal is set up (infra.md › Redsys), on production, so the rehearsal starts from something known to work.

1. An admin makes a throwaway event (a copy of «Quina Musical», as «Prova producció» on 4 Dec), with one entry at €1.00, and opens it. A manager sets «Pagaments en línia» › «Banc Sabadell».
2. A phone orders it in the customer app, «Pagar ara», and pays on the bank's page with a real card.
3. A manager refunds it from the order's detail.
4. «Pagaments en línia» › «Stripe». Another phone orders it and pays with Apple Pay or Google Pay. The manager refunds it.
5. Close the event: an open event blocks deploys.
- Expect: the first comes back to its order with «Confirmant el pagament…», then its number; the bank's panel shows the payment, then the refund. The second is in Stripe's Dashboard, paid and refunded. Each order shows «Retornada».

## Before starting

For a full run with a team. A session at home takes from it what its scenarios need.

- **The event:** an admin creates "Assaig" copied from the Quina event (menu, stations, venue map), so the same table QRs work. A manager sets a few entries to test prices: one drink at €0.50, one food at €1.00, one alcoholic drink at €0.50, one entry "Limitat a 2". Sets «Pagaments en línia» › «Banc Sabadell». Opens it.
- **People and devices:**
  - **M1, M2:** members with personal phones, one iPhone (the TestFlight build) and one Android (the Play build). Both on the new builds, on our update server: `node scripts/member/update.ts status --channel production` lists them.
  - **MG:** a manager, with a phone.
  - **The bar tablet,** enrolled as a shared device for the bar.
  - **C1, C2:** two phones acting as customers. One iPhone with Apple Pay, one Android with Google Pay.
  - **Tech** with the laptop: Cloudflare, Stripe Dashboard (live), the bank's panel (the live terminal), `wrangler tail`, and `.secrets/` with the production update key (for 11).
  - **quina:** the player app, and quina's console pointed at the Assaig event.
- **For the phone drills (11–12):** a harmless, visible text change committed on main and not yet published, one that can stay (a label's wording, say); a clean working tree on the laptop.
- **Money:** a €20 float in the bar's box, and €10 with M1. A Sabadell terminal.
- Floor members get their assigned tables (M1: tables 1–5).

Each scenario says who does what, and what should happen.

## 1. Payment methods

**1.1 Customer app, pay now on the bank's page (Apple Pay, Google Pay, card, Bizum)**
1. C1 scans table 3's QR (Comandes' own link `comandes.barrakudesbegur.org/<slug>/t/<tableId>`), orders the €0.50 drink, "Recollir a la barra", «Pagar ara», and pays with Apple Pay on the bank's page.
2. C2 does the same with Google Pay, then once with a card (autofilled), then once with Bizum if a member's phone has it.
3. C2 orders once more, and on the bank's page goes back without paying. Then «Tornar-ho a provar», and pays.
4. On Redsys: C1 pays five €0.50 orders in a row, on mobile data (the venue has no Wi-Fi), with the same card (Sabadell's default «velocity checks» would block the fourth: they must have been lifted).
- Expect: each comes back to its order with «Confirmant el pagament…», then its number; each order rings on the bar view; the bank's panel shows each payment, with the time and amount of its order. Step 3 comes back with «No s'ha pogut pagar», and the second try pays the same order. Step 4: all five pay.
- Stripe's own flow (buttons and card form in the page) is tried in 10, after the switch.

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
1. M1: an order at table 2, "Cobrar després". Open it › "Cobrar" › "QR per pagar". C1 scans it and pays with Apple Pay on the bank's page.
- Expect: C1 comes back to the pay page; the QR screen turns to success on M1's phone; the order is paid; the pay link no longer works.

**1.7 Give-away and custom amount**
1. M1: one drink as "Invitació" with reason "member".
2. M1: "Import lliure" €0.70, description "Prova", paid in cash.
- Expect: the give-away owes nothing and isn't a payment; the custom amount shows its description in the order and the report.

**1.8 Split payment**
1. M2: an order of €1.50 › "Cobrar ara" › "Efectiu" €0.50, then "Tap to Pay" (or "Datàfon") for the €1.00 left.
- Expect: after the first payment, €1.00 stays shown as owed; after the second, paid. Paying more than what's owed is refused (cash above the price comes back as change).

## 2. Refunds

**2.1 By line, card** — MG opens 1.1's Apple Pay order › refund the line › reason.
- Expect: the bank's panel shows the refund; C1's order shows refunded.

**2.1b Part of a payment on the bank's page** — MG refunds €0.50 of an order C2 paid on the bank's page for €1.00 or more.
- Expect: a partial refund in the bank's panel; the order still paid for the rest.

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
6. **Nobody picked:** tap the chip › «Ningú». The queue, the counts and the shelf stay in view. Tap "Llest" on a ticket: «Qui ets?» opens. Pick M2: the ticket is ready at once, with no second tap. Tap "Llest" on another and close «Qui ets?» instead: nothing changes.
7. **A queued change keeps its name:** tablet offline (airplane mode). As M1, mark a ticket "Llest" in the queue, and open a ready order from the shelf › «Lliurar». Then tap the chip › «Ningú». Back online.
8. **Five minutes untouched:** pick M1 and leave the tablet alone for five minutes, nothing open: the chip goes back to «Ningú» by itself, with no toast. Pick M1 again and leave «Venda» open for six minutes: it's still M1's. Close it: five minutes later, «Ningú».
9. **«De camí» for a runner:** C1 orders a delivery to one of M1's tables. When it's ready, on the tablet tap «De camí» on its shelf row: «Qui se l'emporta?» has M1 first («La seva taula»). Pick M1. Do the same on a second delivery and tap «Desfer» within five seconds. Then on M1's phone: «Per portar» › «Les que portes» › hand it over at the table. Mark a third one for M2, and hand it over from the tablet instead: tap its row › «Lliurar».
10. **Leaving tablet mode, on the tablet:** MG taps the chip › «Sortir del mode tauleta» (at the bottom) › «Sortir» › PIN. Then MG enrols it again for the next sections: signs in on the tablet › Perfil › «Mode tauleta» › Barra.
- Expect: the sale and the "Llest" are recorded in M1's and M2's names (identified as `selected`); the wrong PIN is refused and logged; the approval shows MG; C1 is told ordering is paused; M1 sees the counter sale listed. Step 6's "Llest" is M2's. Step 7's "Llest" and handover go out once online and are M1's, not refused. Step 8: the chip shows «Ningú» five minutes after the last touch, never while «Venda» is open, and the next "Llest" asks «Qui ets?». Step 9: the first row reads «De camí · M1» at once and the order is taken in M1's name (`selected`); the second is never sent; M1's phone lists the first as theirs; the third closes from the tablet. Step 10: the tablet lands on the sign-in screen, Persones › Dispositius no longer lists it, and the audit shows `device.revoke` by MG (`pin`).

(Five wrong PINs lock that member's PIN until they log in again on their own phone. Test that with a spare member account only.)

## 7. quina, end to end

With quina's person, on the player app:
1. A player phone scans table 5's quina QR (`quina.barrakudesbegur.org/26/t/<tableId>`).
2. It orders a drink and a «Cartró normal», delivery to the table, and pays on the bank's page, coming back to quina.
3. The bar marks it "Llest"; M1 takes it and delivers it.
4. quina's cloud starts a round: «Cartró normal» becomes unavailable in the player app and in the member app. At the end of the round it sells again at the next round's price.
5. MG overrides «Cartró especial»'s price in the member app.
6. The player places an unpaid order and cancels it.
- Expect: the table label shows in the player app; the player comes back from the bank's page to quina, which says the order is paid once it is; the webhooks `order.placed`, `order.ready`, `order.taken`, `order.handed_over`, `order.cancelled` and `order.payment_updated` reach quina (Admin › API clients › quina › deliveries all 2xx); the player gets quina's pushes at ready and on its way; the card prices and availability follow the rounds, with each change in the price history; MG's override wins until quina's cloud next sets it.

## 8. The ready board, the rush and the guard

1. Open `https://comandes.barrakudesbegur.org/<slug>/llestes` on a spare screen. Five pickups go "Llest", then are collected one by one.
2. **A rush:** everyone with a phone (players included) orders at once for three minutes.
3. Tech, while the event is open: `npm run deploy:guard`.
- Expect: the board shows each number, the newest highlighted with a chime, and drops it once collected. During the rush nothing is refused: unpaid orders above €50 in all wait on hold instead (ADR 0018); Workers Metrics show no errors. The guard refuses and names Assaig.

## 9. Plan B drill

1. The duty manager calls plan B. For 10 minutes, the bar works on paper: slips `P1`, `P2`…, two sales by card on the Sabadell terminal and two in cash (runbook.md › Pla B).
2. Two members enter the slips afterwards, as the runbook says.
- Expect: four orders named `Paper P1`…; the bar's box expected includes the paper cash; "Datàfon" in the metrics equals the terminal's total for the drill.

## 10. The switch drill: the bank → Stripe → the bank

While orders are being paid (runbook.md › Pagaments en línia).

1. **A late payment, first:** C2 orders the €0.50 drink, goes to the bank's page, and leaves it open without paying. Note the time.
2. C1 goes to the bank's page for another order, and waits there. M1's phone, as a customer, has a cart open with «Pagar ara» chosen. quina's player has one too.
3. MG: «Pagaments en línia» › «Stripe».
4. C1 pays on the bank's page. M1's phone and the player tap «Pagar ara» and pay with Google Pay or Apple Pay, now Stripe's. M2 takes a Tap to Pay payment meanwhile.
5. A customer pays with Stripe's card form, and while they type it, MG switches back: «Pagaments en línia» › «Banc Sabadell». They finish.
6. A new order from C1: «Pagar ara».
7. 16 minutes after step 1, C2 pays on that page.
- Expect: the toast and haptic on each switch; after the first, «Pagar ara» shows Stripe's buttons with no reload (or «Paga aquí mateix», if a phone hadn't heard yet); C1's payment on the bank's page counts; every payment is recorded once, in Stripe or Redsys as it was taken; Tap to Pay unchanged; step 5's Stripe payment counts after the switch back; step 6 goes to the bank's page. Step 7: the order had expired, so the payment comes back by itself, whole, as «Pagat de més», and the bank's panel shows the refund. If the bank's page refuses to pay by then (its form expired), note it: the late payment is then covered by the sandbox tests only.

## 11. The hotfix drill, timed

The emergency path for the phones, end to end: does a fix reach every open phone in about 2 minutes, with nobody restarting? (deploy.md › Phone updates.) MG agrees first, as on the night.

1. M1, M2, MG and the bar tablet have the app open on Assaig. Tech: `node scripts/member/update.ts status --channel production` shows each on the same update, marked `← newest`. Note how many phones it lists.
2. Everyone keeps working. M1 has the charge sheet open on an order; M2 is typing a note on a line; the bar marks tickets; MG locks their phone.
3. Tech publishes the text change, and notes the time it prints «Published.»:
   ```sh
   COMANDES_DEPLOY_DURING_EVENT=<Assaig's slug> npm run update:production -- --message "Simulacre: <the change>"
   ```
   The guard names the open events it found: it must be Assaig alone.
4. Tech runs `update.ts status --channel production` every 30 s, and notes when each phone shows the new update.
5. After a minute, M1 closes the sheet and M2 saves the note. After 3 minutes, MG unlocks their phone and leaves it untouched.
6. Then the rollback path, timed the same way: `node scripts/member/update.ts rollback --channel production --platform android`, and once the Android phones are back on the previous update, publish the change again (step 3), so every phone ends on it.

- Expect:
  - a phone left idle (the bar tablet between tickets) runs the change within about 2 minutes, with no restart;
  - M1's and M2's phones show «Hi ha una versió nova», and apply only after the sheet closes or the note is saved and 20 s pass untouched, or at once with «Actualitza». Nothing typed or unsent is lost, and nothing reloads mid-payment;
  - MG's phone applies it about 20 s after being unlocked;
  - `status` shows every phone on the new update within about 3 minutes of «Published.» (it lags by up to a minute), with no `!!!` line;
  - the Android rollback reaches the Android phones the same way, and the iPhones don't move.
- Record: the minutes from «Published.» to the last open phone, to MG's, and for the rollback. A phone missing from `status` is on an old build (made on EAS), which gets no updates: it installs the new one.

## 12. The push drill

Straight to Apple and Google (mobile.md › Push).

1. M1 and M2 lock their phones.
2. C1 orders a drink and a food to table 1 (M1's), «Portar-m'ho». The bar marks the drink «Llest», then, a minute later, the food.
3. C2 orders a drink to a table nobody has. The bar marks it «Llest».
4. M1 taps table 1's notice.
5. M2 takes the unassigned table's order («M'ho emporto»). Then M1 opens the app.
6. MG sets an entry «Limitat a 6», and M1 sells one.

- Expect, each within a few seconds:
  - M1 gets «Part de la N llesta», then «Comanda N llesta», which replaces it: one notice, not two;
  - M1 and M2 both get the unassigned table's notice;
  - the tap opens the order in «Per portar»;
  - once M2 has taken that order, its notice leaves M1's notification centre when M1's app is open;
  - MG gets «Queden poques: …», «En queden 5.»;
  - Tech: no «APNs refused a push» or «FCM refused a push» in the logs.

## 13. Refund everything, then close

1. **Before closing,** MG refunds every payment still standing: card ones through the app (by amount), "Datàfon" ones on the terminal, cash ones from the box (hand the coins back).
2. Stripe Dashboard and the bank's panel: every Assaig payment refunded. (Stripe keeps its fees, a few cents each, and the bank may too.)
3. MG runs "Tancar l'esdeveniment": leftover orders, count the bar's box and M1's box, the final report.
4. Check the Google Sheet (in the shared drive, named after Assaig), the CSV, and that the counts and differences match what was counted.
5. Tech: `npm run deploy:guard` now passes.

## Results

| # | Scenario | Pass? | Notes |
|---|---|---|---|
| Before | Live 1 € test with each provider | | |
| 1.1 | Pay now on the bank's page: Apple Pay, Google Pay, card, Bizum, another try; five from one phone on mobile data and one card | | |
| 1.2 | Tap to Pay: Android, iPhone, PIN | | |
| 1.3 | Stripe's Terminal app, note matching | | |
| 1.4 | Datàfon | | |
| 1.5 | Cash with change | | |
| 1.6 | QR per pagar | | |
| 1.7 | Give-away, custom amount | | |
| 1.8 | Split payment | | |
| 2.1–2.5 | Refunds, a bank's one in part | | |
| 3 | Sold out | | |
| 4 | Delivery, ID check | | |
| 5 | Brief drop | | |
| 6 | Shared tablet, PIN | | |
| 7 | quina end to end | | |
| 8 | Ready board, rush, guard | | |
| 9 | Plan B drill | | |
| 10 | Switch drill, late payment refunded | | |
| 11 | Hotfix drill: minutes to the last open phone, to the locked one, and for the rollback | | |
| 12 | Push drill: replaced notices, tap routing, cleared notice, low stock | | |
| 13 | Refunds and closing | | |
