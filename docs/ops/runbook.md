# La nit: the runbook for the Quina Musical

For the night of **Sun 27 Dec 2026**: card sales from 17:00, the start at 18:00, the end about 22:00 (quina's plan). There's no rehearsal on 22 Dec: what's checked on 17 Dec, at home and in the venue that morning is in [rehearsal.md](rehearsal.md). Print this page. Words in quotes are the app's Catalan labels.

**Who does what** (members doing a job, not kinds of member):
- **Tech:** the person with the laptop, logged in to Cloudflare, Stripe and the bank's panel (Redsys's admin module), who can roll back. Not serving.
- **The duty manager:** a manager of the event. Prices, stock, refunds, pausing customer orders, switching the customers' payments between the bank's page and Stripe, the decision to switch to plan B, the cash counts.
- **The bar:** whoever runs each station's tablet (the bar view).
- **The floor:** members delivering to tables and charging there.
- **quina:** the quina-musical session's person, on quina's console.

## Abans: by 20 Dec

- [ ] **Workers Paid on.** On Workers Free, the account's Durable Object quota (100k rows written a day, shared with quina) ran out by 06:50 UTC on 30 Nov, and every `EventRoom` write then fails until 00:00 UTC: on the night, that would stop every order and payment.
- [ ] Production deployed and checked (deploy.md).
- [ ] Every secret set (secrets.md); the live Stripe webhook endpoint created; the Sheets template in the shared drive.
- [ ] Redsys's live terminal (the default, ADR 0017): its three secrets on production (secrets.md › Redsys), and in its admin module HTTP notifications (asynchronous), the parameters in the URLs, no receipt screen, Bizum, Apple Pay and Google Pay, and the velocity checks lifted in writing (infra.md › Redsys). If Sabadell is late, the Quina runs on Stripe and nothing else changes.
- [ ] A live 1 € payment and refund with each provider, by Sun 20 Dec (rehearsal.md › Before: a live 1 € test with each provider).
- [ ] The event exists as a draft: menu with prices and VAT, stations, venue map, managers, members invited.
- [ ] Phones: the new production builds installed, from Play or, on iPhones, [the TestFlight link](#installing-on-iphones-testflight). `node scripts/member/update.ts status --channel production` lists each member's phone. Anyone still on an old build (made on EAS) installs the new one: it gets no updates or pushes. See mobile.md.
- [ ] Production push checked on a phone of each platform, and the push drill passed (rehearsal.md › 12; mobile.md › Push).
- [ ] A real Bizum and a real card payment on production, both refunded (status.md › Start here).
- [ ] If there's time: the switch to Stripe and back with real payments, and the hotfix drill timed (rehearsal.md › 10, 11). Not left for the 27th.
- [ ] **Cards in person go on the Sabadell terminals only.** Members know not to use «Tap to Pay» or «Cobrar amb l'app de Stripe»: Stripe's fees are too high (the user, 17 Dec).
- [ ] From 18 Dec: fixes only, deployed by 24 Dec. **From opening to closing: no deploys, no `secret put`, no phone updates.**

## Muntatge: the setup checklist (the morning of 27 Dec, in the venue)

Phones, sign-ins, PINs, notifications and updates are checked at home by 26 Dec, so the morning is for what needs the place.

**Devices**
- [ ] Every member's phone: the app installed and signed in; a PIN set (managers); notifications allowed; above 80% charge, with a power bank for each member on the floor.
- [ ] Every phone on the newest update: open the app for a minute on a working connection. Tech checks with `node scripts/member/update.ts status --channel production` (each phone on the update marked `← newest`).
- [ ] Bar tablets: enrolled as **shared devices** for their station (any member can: Perfil › «Mode tauleta»); plugged in; auto-lock off; volume up; dark theme if the tent is dark; screen pinning (Android) or Guided Access (iPad) on.
- [ ] Ready-board screens: a browser on `https://comandes.barrakudesbegur.org/<event slug>/llestes`, full screen, sleep off, plugged in. Tap once so the chime can play.
- [ ] Sabadell Smart POS terminals: charged, paper in, signed in. Each takes and refunds (or voids) a €0.50 test.

**The event**
- [ ] Stations, and each menu entry on the right station.
- [ ] The venue map's table labels match the printed QRs. Assigned tables set for each floor member.
- [ ] Menu and prices against the printed price list, VAT per entry, limited stock entered. «Cartró normal» and «Cartró especial» show the prices quina's cloud set (check with quina).
- [ ] **Cash floats:** count each float with two people, note it on paper, and enter it on the box the first time it's used (the bar's box, each floor member's box).
- [ ] **Table QRs:** printed (quina's links, `quina.barrakudesbegur.org/26/t/<tableId>`), one per table. Scan three at random: the right table label shows.
- [ ] **Stripe webhook:** Dashboard › Developers › Webhooks › the Comandes endpoint shows recent deliveries succeeding.
- [ ] **Pagaments en línia:** the provider proved with real payments before the 27th (rehearsal.md), Redsys or Stripe (the profile › «Eines de responsable» › «Pagaments en línia»). It lists those set up on production, Redsys first.

**Network**
- [ ] Mobile data on each carrier, at the bar, at the farthest tables and at the entrance: open `https://comandes.barrakudesbegur.org/v1/health` on a phone. It answers `{"status":"ok",…}` in under a second or two.
- [ ] The venue Wi-Fi, if used: no captive portal (it would cut the tablets' live connection), same check from a tablet.
- [ ] The tablets and the ready boards on the steadiest network. A spare 4G/5G hotspot, charged, at the bar.

**Open the event** (once everything above is ready and nothing is left to deploy)
- [ ] Tech: `npm run deploy:guard` passes (no event open yet) and nothing is waiting to deploy. `npx wrangler deployments list --env production --cwd apps/api` shows the version you expect.
- [ ] quina has started the night's game, and **both cards are on sale in Comandes, «Cartró normal» at 15,00 € and «Cartró especial» at 5,00 €**. Since 17 Dec they read «Ja no es ven», until that game starts.
- [ ] The duty manager opens «Quina Musical». From now on, no deploys and no phone updates.
- [ ] **Don't close it again before the night:** closing ends the tablets' enrolment and writes the final report.

**A test payment and refund, end to end** (live mode)
- [ ] A customer order from a phone, from a printed table QR (quina's player), with the smallest price, paid on the event's provider: by Bizum, or by card on the bank's page and back, or with Stripe's buttons → it rings on the bar view → "Llest" → it shows on the ready board → "Recollida".
- [ ] A manager refunds it from the order's detail. The bank's panel, or Stripe Dashboard › Payments, shows it refunded.
- [ ] **Then pause customer orders until doors:** the duty manager, in the profile › «Eines de responsable», turns off «Comandes de clients», picks «Encara no hem obert», and changes the text to «La barra encara no ha obert. Obrim a les 17:00.» Not from the bar view: its switch says the bar is full. Members can still sell; customers see the menu and that text, in comandes and in quina.

**Plan B kit**, at each station: numbered paper slips `P1`…`P300` (a colour unlike the app's numbers), pens, a printed price list, the Sabadell terminals.

## Abans d'obrir: two hours before doors

- [ ] Tech: the Cloudflare dashboard › Workers & Pages › `comandes` › Observability shows no errors in the last hour, and no «APNs refused a push» or «FCM refused a push» beyond the odd one.
- [ ] Tech: `node scripts/member/update.ts status --channel production` shows no `!!!` line, and every phone on the newest update.
- [ ] The duty manager checks «Cobrar abans de preparar» («Eines de responsable»): «A partir de 50 €» unless decided otherwise.
- [ ] The event is open since the morning (above). If it isn't, run «Open the event» now.
- [ ] **At doors, 17:00:** the duty manager turns «Comandes de clients» back on, and an order from a table QR goes through.
- [ ] A member places a test order on their phone → the bar view rings → "Llest" → cancel it (unpaid, so any member can).
- [ ] quina's console sees the event and the card entries.

## Durant la nit: who watches what

| Who | Watches | Where | Acts when |
|---|---|---|---|
| Tech | errors, latency, the `EventRoom` | Cloudflare › Workers & Pages › `comandes` › **Observability** (Logs, filtered to errors) and **Metrics** (requests, errors, CPU, Durable Objects); or `npx wrangler tail --env production --cwd apps/api --status error --format pretty` | errors keep coming for 2 minutes, or `/v1/health` fails |
| Tech | the webhook to quina and Stripe's webhooks | Stripe Dashboard › Webhooks › the endpoint's deliveries; Admin › API clients › quina › recent deliveries | deliveries fail |
| Tech | members' pushes | Observability › Logs, searching «APNs» and «FCM»; or `npx wrangler tail --env production --cwd apps/api --search APNs --format pretty` (and `--search FCM`) | «unreachable» or «refused» keeps coming, or members say «a punt» notices stopped ([Phones](#phones-push-and-updates)) |
| The duty manager | card payments | Stripe Dashboard (live) › **Payments**: failed and incomplete ones; Terminal › Readers. On the bank's page: its panel's operations, and customers back with «No s'ha pogut pagar» | several failures in a few minutes |
| The duty manager | the queue | the profile (the photo at the top right) › "Xifres": orders waiting, the average time to ready, stock left | the wait passes 15 minutes: pause customer orders |
| The bar | the connection state in the bar view's header, the queue | the tablet | offline for more than a minute |
| quina | quina's console and its webhooks | quina's side | quina reports failures |

**Every 30 minutes, Tech:** `/v1/health`; Workers Metrics; the Stripe webhook deliveries; the Google Sheet refreshed in the last 5 minutes; the tablets' batteries.

**Everyday situations, not plan B**
- **The bar is overwhelmed:** the duty manager turns off "Comandes de clients" (behind a PIN on the tablet), and back on once the queue is down. Member orders still work.
- **Orders to collect before preparing** (ADR 0018): unpaid orders above €50 wait in «Esperen el cobrament» on the bar's tablet, and the floor gets «Cobra la 23 a la taula B3». Whoever goes taps «Hi vaig». A red one has nobody going: send someone, or tap «Preparar igualment» if you know them.
- **An order that looks like a prank:** «Cobrar abans» on its ticket, and somebody goes. Nobody there: «No hi és». Several from the same phone: a manager blocks the customer.
- **Too many pranks, or a free pair of hands:** the duty manager sets «Cobrar abans de preparar» to «Sempre» («Eines de responsable»), and someone walks around with a Sabadell terminal and cash. Too slow: «Mai», or a higher amount.
- **Something runs out:** stock at 0 marks it "Esgotat" by itself; otherwise the duty manager sets it.
- **A customer's phone payment fails:** they try again («Tornar-ho a provar»), or choose «Pagar quan me la portin» on the same order.
- **«Encara no ens ha arribat»** on a customer's order after paying on the bank's page: comandes asks the bank again by itself, at about 2, 5, 15 and 30 minutes. Ask them to wait a couple of minutes. Still unpaid: the duty manager looks for it in the bank's panel, by the time and the amount, or by «Ref. …». Paid there: it reaches the order by itself. Not there: it wasn't charged, and they order again. Several customers at once: [switch to Stripe](#pagaments-en-línia-the-banks-page-or-stripe).
- **A refund nobody asked for, «Pagat de més»:** whatever a phone payment brought beyond what its order owed goes back by itself: all of it if the order had expired, the extra if it was paid twice. Nothing to do.
- **A brief drop** (the offline banner for seconds): keep working. The app queues what you do and sends it once (ADR 0007).
- **Card payments taken in Stripe's own app** whose note didn't match: a manager attaches them from the unmatched card payments list.
- **A drawing or icon needs fixing:** every phone gets the fix within seconds, with no refresh, but only by one of these two routes:
  - **The script.** Put the fixed file in `design/illustrations/` or `design/icons/` under its same name, and Tech runs `node apps/api/scripts/production-data.ts` with an admin's sign-in. It uploads each file under a key carrying the file's hash (`product-xarrup.3f9a1c0b7d22.svg`), then saves every product and category that shows a changed one. That save sends the new URL to every menu that isn't closed as `menu.entry_updated`, and phones swap the image. Watch out: a run also puts back `src/seed/quina.ts`'s prices on everything but the cards. If a price was changed in the app tonight, use the web app instead.
  - **The web app.** On a laptop, Administració › Catàleg › the product › «Canviar» on the drawing, then save the product.

  Never `wrangler r2 object put` over a key that's already there. No menu hears of it, and a hashed key is cached for a year.
- **Something is badly broken after a change:** Tech rolls back (deploy.md › Rolling back). Never deploy during the night unless a rollback can't fix it (deploy.md › Emergencies). A bad phone update: [Phones](#phones-push-and-updates) below.

## Phones: push and updates

Members' pushes go from the API straight to Apple and Google. Updates come from our update server, `comandes-updates`. mobile.md has how both work.

**Pushes stopped** (members get no «a punt» notices, or the logs keep saying «APNs unreachable», «APNs refused a push», «FCM unreachable» or «FCM refused a push»)
1. The floor keeps working from «Per portar», which is live over the socket, not a push. The bar view doesn't need pushes either. Tell the floor in the group chat.
2. Tech checks it isn't one phone: notifications allowed, not in Focus mode, the app signed in.
3. If it's a whole platform, or everyone: Tech reads why in Workers Logs. If Apple or Google itself is down (their status pages), wait: there's no other way to the phones. If they refuse our key, a new one (secrets.md › `APNS_PRIVATE_KEY`, `FCM_SERVICE_ACCOUNT`) is a `secret put` while the event is open, so the apps reconnect once (ADR 0007): only if the duty manager agrees.

**The update server is down** (`curl -s https://comandes-updates.barrakudesbegur.org/manifest` doesn't answer `400` with `badHeaders`, or `update.ts status` fails)
- Nothing to do at the event: phones keep running what they have. A failed check is silent, and a cold start opens the update already on the phone.
- What's lost is the fast path for an emergency update.
- If a deploy of the update Worker broke it: `npx wrangler rollback --env production --cwd apps/updates`. It has no Durable Object, so this is allowed while the event is open. Otherwise check Cloudflare's status.

**A bad update** (phones misbehave right after one, or `update.ts status` shows a `!!!` line)
1. Tech rolls it back, one platform per command:
   ```sh
   node scripts/member/update.ts rollback --channel production --platform android
   node scripts/member/update.ts rollback --channel production --platform ios
   ```
   Or `rollback-to-embedded`, to send phones back to their build's own bundle. These don't need the guard's override.
2. Open phones take the rollback within about 1–2 minutes, at a safe moment, like any update. Members don't restart.

**Who runs what:** `node scripts/member/update.ts status --channel production`. For each platform: the phones on each update, `← newest` on the one served, and when each was last seen. It lags by up to a minute, and lists only phones on the new builds.

## Installing on iPhones: TestFlight

Members install «Comandes Barrakudes» on iPhones from TestFlight's public link (mobile.md › 5b): https://testflight.apple.com/join/3SDTK6Nu
1. On the iPhone, open the link. It offers **TestFlight** from the App Store first: install it.
2. Open the link again › «Accept» › «Install». «Comandes» appears on the home screen.
3. Open it and sign in with their Barrakudes account.

- **The organizer's ad hoc build** (installed from Expo before the link worked): install from the link over it, same as above. It gets no updates any more.
- **It asks for a code** («Redeem»): they opened TestFlight instead of the link. Open the link itself.
- **Updates** arrive by themselves, as on Play. A new build shows in TestFlight; TestFlight's automatic updates install it, or «Update» there.

## Stripe Terminal app on iPhones

**Not used at the Quina** (17 Dec): Stripe's fees are too high in person. Kept for later.

Apple granted Comandes Tap to Pay on iPhone for publishing on 9 Dec (mobile.md › 5d): an iPhone on a TestFlight build with it charges in Comandes, with «Tap to Pay en iPhone». Stripe's own Terminal app is the fallback: for an iPhone still on an older build, or one Comandes can't take Tap to Pay on, and Comandes links each payment to its order by itself.

**Before (Tech or an admin, by 20 Dec)**
- **Production has the Stripe live keys and the live webhook** (secrets.md). Without them the payments land in Stripe, but Comandes never hears of them and the orders stay unpaid.
- **The event's Location exists** (Muntatge, above): Comandes knows a payment's event only by its Location.
- **Each iPhone member is a Stripe team member with the Terminal Operator role, and nothing more:** Stripe Dashboard › Settings › Team › Invite, their email, role **Terminal Operator**. It takes payments in the Terminal app, but can't refund and can't open the Dashboard. Stripe emails the invitation.
- **They install «Stripe Terminal»** from the App Store (not the «Stripe Dashboard» app), sign in with that invitation, and pick the Barrakudes account and **the Location with the event's name**.
- **Apple's terms** (**accepted 1 Dec**, with the association's Apple Account): the first Tap to Pay on iPhone for the Stripe account asks to accept Apple's terms with an Apple ID linked to the business. It's once per Stripe account, and an admin does it first: on the web, from a link Tech makes (`stripe post /v1/terminal/onboarding_links --live -d link_type=apple_terms_and_conditions -d "link_options[apple_terms_and_conditions][merchant_display_name]=Barrakudes de Begur"`, then open its `redirect_url`), or on their own iPhone.
- **Comandes only offers its «Cobrar amb l'app de Stripe» button once production has Stripe on** (the live keys): before that, nothing would link the payment to its order.

**Charging an order**
1. In Comandes: "Cobrar ara" (or "Cobrar" on an order) › **"Cobrar amb l'app de Stripe"**, where Tap to Pay would be. It sends the order if it isn't yet, and shows the amount and the number for the note, big. "Obrir Stripe Terminal" goes through the store page: tap "Obre" there (or switch to the app yourself).
2. In Stripe Terminal: type that amount, write **the order number in the note** (nothing else before it), and the customer taps their card. Stripe's app can't be filled in from Comandes: Stripe offers no link for it.
3. Comandes marks the order paid by itself: the first whole number in the note names the order, if it still owes at least that much. Back in Comandes the sheet turns to "Cobrat". Otherwise the payment waits in "Eines de responsable" › "Pagaments amb targeta", and the duty manager attaches it to the right order.
- **A sale "Ara" (on the spot) has no number**, so the button is off for it: pick "Recollida" or "A taula" before "Cobrar ara", or charge it with "QR per pagar" or "Datàfon".
- The button shows only where Comandes can't take Tap to Pay. A phone that fails Stripe's own checks (rooted, Android before 13, no NFC) can't charge in Stripe's app either.

**Don't, so nothing else breaks**
- Make, rename or delete Terminal Locations in Stripe: a Location Comandes didn't make belongs to no event, and its payments are ignored.
- Give these members any role but Terminal Operator (never Administrator or Developer).
- Change the Terminal configuration, above all the **capture method**: it must stay automatic. With manual capture the payments never complete, and Comandes never links them.
- Refund in the Stripe app: the duty manager refunds in Comandes, so every refund is in one place (a refund made in the Dashboard is still recorded, as an amount off the order).
- Touch webhooks or the payment method configuration (`pmc_`): quina shares the Stripe account.

To try it first: [rehearsal.md](rehearsal.md) › 1.3.

## Pagaments en línia: the bank's page or Stripe

The customers' payments on their own phone go through the event's online provider (ADR 0015, 0017): the bank's page (Redsys, the default), or Stripe in the app's page. Switching it is a setting, not a deploy, so it's allowed while the event is open. It changes only those payments: comandes' customer app, its pay page («QR per pagar») and quina's player app once it uses the bank's page (until then quina pays with Stripe anyway). Tap to Pay, Stripe's Terminal app, «Efectiu» and «Datàfon» don't change.

**When to switch to Stripe** (the duty manager decides, with Tech):
- several customers come back with «No s'ha pogut pagar» within a few minutes, and nothing is wrong with their cards (on Redsys, a customer's fourth payment of the night, or one from a shared Wi-Fi, may be Sabadell's «velocity checks» if they weren't lifted);
- or several wait on «Encara no ens ha arribat» while the bank's panel shows them paid: its notifications aren't arriving;
- or the bank's page doesn't load.

comandes already pays an order with Stripe by itself when the bank can't start it (and when Redsys refuses our key): the customer sees Stripe's buttons, with «Paga aquí mateix». Switching makes Stripe the way for everyone.

**How** (the duty manager)
1. The profile › «Eines de responsable» › «Pagaments en línia» › «Stripe» › «Sí, canviar». On a shared tablet it asks for a manager's PIN. The toast says «Ara es paga amb Stripe».
2. Tell the bar, the floor (the members' group chat) and quina's person.
3. Tech: Stripe Dashboard (live) › Payments shows the next phone payments.

**What customers see**
- The next «Pagar ara», in the customer app, on a pay QR or in quina's app, shows Stripe's Apple Pay and Google Pay buttons and the card form, on the same page. No reload.
- A phone that read the event before the switch is told by the API to pay with Stripe, and does, with «Paga aquí mateix».
- Someone already on the bank's page can finish there: that payment counts as usual.
- Someone who comes back with «No s'ha pogut pagar» and taps «Tornar-ho a provar» pays with Stripe, on the same page.

**What happens to the bank's payments in flight**
- They still count. The bank's secrets stay set, so its notifications keep arriving, and comandes keeps asking the bank about pending ones for 30 minutes.
- A success still counts toward its order. What goes beyond what the order owes goes back by itself through the bank, as a refund «Pagat de més»: all of it if the order expired (15 minutes unpaid), the extra if the order was also paid another way (with Stripe after the switch, say). Nothing to do.
- **Don't** switch by removing the bank's secrets: each `secret put` is a new version (no deploys while open), and the payments in flight would never be recorded.

**Checking the bank's panel** (Tech or the duty manager, signed in)
- **Redsys:** the admin module (https://canales.redsys.es/admincanales-web/index.jsp#/login) › Consulta de operaciones: the night's payments, refusals and refunds. Search by the time and the amount, or by the payment's Redsys order number (`redsysOrder` on the order's payment, «Ref. …» under it in the order's detail).
- A payment the bank shows as paid that comandes still hasn't recorded after 30 minutes: tell Tech (the notification and the checks failed), and refund it in the panel. Note it for the report.
- Otherwise refunds are done in comandes, never in the panel, so every refund is in one place.

**Back to the bank:** the same place › «Redsys» › «Sí, canviar». The next «Pagar ara» goes to the bank's page. Payments started with Stripe finish as usual: Stripe stays on for them, and for any app that hasn't moved to the bank's page.

To drill it both ways, before the 27th: [rehearsal.md](rehearsal.md) › 10.

## Pla B: the Sabadell terminals and cash

### When to switch

| What you see | What to do | Who decides |
|---|---|---|
| Customers' payments on the bank's page (Redsys) fail, while Stripe works | **Switch them to Stripe** ([Pagaments en línia](#pagaments-en-línia-the-banks-page-or-stripe)). | The duty manager |
| Tap to Pay and customers' phone payments both fail for 5 minutes, on both providers, while the app otherwise works (check status.stripe.com and the bank's panel) | **Cards on the Sabadell terminals, recorded in the app:** "Datàfon" in the charge sheet records an `externalTerminal` payment at once. Pause customer orders: paying from the phone won't work. | The duty manager |
| The app can't reach the server for more than 3 minutes on every device (offline banner, `/v1/health` fails), or the venue's internet is down | **Paper:** slips, the Sabadell terminals and cash. | The duty manager, with Tech |

Announce it: at each station, to the floor (the members' group chat), and to quina, so the player app can tell players to order at the bar.

### Paper mode
1. Every sale gets the next paper slip: its number (`P12`), what was sold, the total, the method (`E` efectiu, `D` datàfon) and the table for a delivery.
2. Call the paper number out ("la P12"), never an app number.
3. **Card:** charge it on the Sabadell terminal, then write the slip number on the terminal's receipt and keep the receipt with the slip.
4. **Cash:** into the usual box. Write `E` and the amount on the slip.
5. Orders already in the app before the drop: finish them by hand. Mark them in the app once it's back ("Llest", "Lliurat", "Cobrar").
6. Keep the slips in order, per station.

### Entering the paper afterwards
As soon as the app works again, and **before closing the event**. Two people per pile: one reads, one types.
1. For each slip: "Nova" › the products › handover "Ara" › customer name `Paper P12` › "Cobrar ara" ›
   - **Datàfon** for a card slip (an `externalTerminal` payment), or
   - **Efectiu** for a cash slip, with the amount given equal to the total, so there's no change.
2. If the app's price differs from what was charged (a price changed during the night), sell it as "Import lliure" with the slip's total and the description `Paper P12`.
3. **Enter cash slips on the device whose box holds that cash** (the bar's tablet for the bar's box, the member's own phone for their box). Otherwise the box's expected cash is wrong at the count.
4. Tick each slip once entered.
5. Check: the app's "Datàfon" total for the night equals the Sabadell terminals' totals (their partial close report).

## Tancament: closing

1. Turn off "Comandes de clients" 15 minutes before the end, and finish the queue.
2. Enter any paper slips left (Pla B above).
3. Attach any unmatched card payments.
4. Refunds still owed: do them now, while the event is open.
5. The duty manager runs "Tancar l'esdeveniment":
   1. **Leftover orders** close as handed over. Note the unpaid ones the report lists.
   2. **Count each cash box** with two people. Enter what it holds. The difference from expected is recorded; add a note for any difference.
   3. **The final report:** the Google Sheet refreshes one last time, and the CSV and the audit archive are written.
6. **Sabadell terminals:** run each terminal's daily close and keep the receipts. Their total must equal "Datàfon" in the report.
7. **Stripe:** the night's payments in the Dashboard equal Tap to Pay plus the customers' phone payments that Stripe took, refunds included. **Redsys:** the night's operations in its panel equal the phone payments it took (each payment names its provider), refunds included. Together, the phone payments are the report's «Mòbil del client».
8. **Export:** from the profile › "Xifres", open the Google Sheet and download the CSV into the association's shared drive.
9. **Cash** goes to the treasurer with the count sheet. Shared devices end with the event: collect the tablets and chargers.
10. **Tech, the next day:** the Sheet has the final numbers; `npm run deploy:guard` passes again, so deploys are open.
