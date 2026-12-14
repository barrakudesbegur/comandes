# Finding any order, and what's going on with it: the plan

Asked by the user on 14 Dec 2026. They couldn't find order 2 on the bar's tablet. Members at the bar or the tables sometimes need to check a past order, or see exactly what's happening with one. They asked for a way to find an order by number, table and/or time, and to think about what else that needs. This plan was written and built the same day, by one agent. Its decisions are in `docs/plan.md` › Decisions log, 14 Dec, tag `find`.

**Reviewed by the user the same day: "other than that LGTM", with three changes, built in a second round** (below, «After the review»): one focus ring on the search box, tapping a table on the map to see its orders and history, and sorting and grouping. The research was redone more deeply for them; its sources are under «Research».

## Why order 2 was hard to find

The bar view only shows what the station still has to do:
- **«Per fer»** holds the tickets still to prepare.
- **«Prestatge»** holds what's ready and waiting.
- **«Cobrades»** holds the station's last 60 orders that took money.

So an order goes missing from the tablet when it is any of these:
- handed over unpaid;
- paid online with nothing for this station;
- a custom amount;
- cancelled or expired;
- older than the last 60 paid.

The phone's «Comandes» lists open orders, and «Tancades» lists closed ones, but neither can be searched. Nothing in the app looked an order up by its number, table, customer, time, amount, payment reference, or who handled it.

## What members can do now

- **Find any order of the event** from one box, whatever its state:
  - placed, ready, on its way, handed over, cancelled or expired;
  - paid or not, refunded or not;
  - at any station.
- **See where it is now** in one sentence, on every result and at the top of its detail. This is what answers «on és la meva comanda?»:
  - «Es prepara a Barra · fa 6 min»
  - «Llesta a Barra, per recollir · fa 3 min»
  - «La porta Pau · fa 2 min» (its pill already says «De camí · Pau»)
  - «Lliurada a les 21:14 · Laia»
  - «Rebutjada a les 21:09: Sense gel»
- **Open it and act.** A result opens the order's detail as it exists today, with every action:
  - «Cobrar», «Lliurar», «Llest» and «Desfer» per station;
  - «Portar-la», «Retornar», «Treure línia», «Invitar línia», «Rebutjar», «Cancel·lar».

  On a shared tablet each action asks «Qui ets?» first, and a manager's PIN where it always did. The history now also says how long after placing each step came («+6 min»).
- **Come back to the last orders opened on this device** («Vistes fa poc»), before typing anything.

## Where it is

**Phone: «Comandes».** A magnifier comes first in the filter row, as in «Nova». Tapping it does three things:
- The filters give way to the search box, «Número, taula, nom o hora», with «Tancar» («Tancar la cerca») next to it, in words. The box's own ringed ⓧ only empties it («Esborrar el text»). Android's back also closes the search.
- The list gives way to the finder (below).
- The box is focused. On an iPhone the keyboard opens on its numbers and punctuation (`numbers-and-punctuation`), with the letters one tap away.

A result opens `comandes/[orderId]`, inside the tab. Going back brings back the search as it was.

**Bar view: «Cercar».** It's a new header button, the first of the tools (an icon on a phone-width bar view). It opens a new screen, «Cercar comandes» (`/[eventId]/cercar`), pushed over the bar.
- **On a tablet** the search box sits over a number pad, because most questions are a number («la 23?»):
  - Two taps find it, with no system keyboard covering the results.
  - A digit joins the number being typed, after a space if a word is there. ⌫ takes one back.
  - The box isn't focused at first, following Apple's search-field guidance for an iPad with only the on-screen keyboard. On the web it is, so a laptop types straight in.
- **On a phone-width bar view** it's the box alone, focused.
- A result opens `order/[orderId]`. Its back button says «‹ Cercar», and back again returns to «‹ Barra».

**The finder** is shared by both. From the top:
- **The filters**, one at a time: «Totes» (the default), «En curs», «Sense pagar», «Lliurades», «Cancel·lades» (expired orders included). A new search always starts on «Totes» and the filter is never kept: Toast's own help names a filter left on as the commonest reason an order «goes missing». When the filter hides matches:
  - «2 més a Totes» widens it;
  - with nothing left showing, the no-results view offers the same button.
- **With nothing typed:**
  - «Vistes fa poc»: the last 6 orders opened on this device, as big numbers, with «Esborrar».
  - «Les últimes»: the orders in the filter, newest first, 30 at a time, then «Veure'n més».
- **With something typed:**
  - the matches, best first, under «3 comandes»;
  - or «Cap comanda amb «xyz»», with the hint «Prova el número, la taula, un nom, l'hora (21:15), l'import (7,50) o la referència del pagament.»
- **Each result shows:**
  - the number, big («—» for a sale on the spot);
  - the status and payment pills;
  - where it goes, and the customer's name;
  - the sentence for where it is now;
  - its lines;
  - when it was placed;
  - why it matched, when the row doesn't already show it: «Lliurada per Pau», «Cobrada per Laia», «Ref. 2412AB34CD56», «7,50 €», «Feta a les 21:13». Shopify POS shows match reasons the same way.
- **Enter** opens the first result.
- **Status lines**, when they apply:
  - «Carregant les tancades…» until the full list has come;
  - «Sense connexió: cerco entre les que té aquest aparell.» while offline;
  - «No s'han pogut carregar les tancades…» when it fails.

## After the review: tables, sorting and grouping, the focus ring

### Tap a table on the map to see its orders and history

The user: "most softwares like this let the waiter tap a table from the map to see its order/s and history, but without cluttering the UI."

- **Where the map is:** it's part of grouping by table. «Ordena i agrupa» › «Per taula» puts the event's venue map above the list, in «Comandes» and in «Cercar» (phone and tablet), and each table's group gets a header, «Taula 12 · 3 comandes ›». Grouping by table already meant «show me the tables», so the map takes no control of its own. A member who works by table sets it once; the choice is kept on the device.
- **What the map shows:** one state per table, the one a member acts on first, and «€» while something's owed. Nothing else: times, amounts and orders are in the sheet. Toast hides timers on small tiles, Lightspeed caps a tile at three fields, Odoo keeps one corner badge, and OpenTable found heavy overlays slowed hosts down; a phone-size map can carry even less.
  - «Llesta» (something ready that nobody carries): solid dark green. The state to act on first.
  - «Es prepara»: light grape, with a solid edge.
  - «De camí» (everything ready is on its way): butter, with a dotted edge.
  - «Servida» (it had orders tonight, all done): white, with a faint line.
  - «Sense comandes»: white, with a dashed edge (Toast draws empty tables dotted).
  - The colours are the order screens' own (ok, info, warn), so they mean the same everywhere. The edges tell the states apart without colour, even in greyscale (WCAG 1.4.1). A legend under the map names each, and screen readers hear «Taula 12, Llesta, falta cobrar 7,50 €».
- **Tapping a table** (on the map, on its group's header, or on «Taula 12» above search results) opens its sheet, over the map at 60 % height, as Toast's and Tableo's side panes do:
  - «Taula 12», then «2 en curs · falta cobrar 7,50 € · última a les 21:40»;
  - «Ara»: what's being prepared, ready, on its way, or handed over but still owing, newest first;
  - «Abans»: what it had earlier tonight, handed over or cancelled, newest first. The whole night, not a day's window: it's a one-night event.
  - Each row is a «Cercar» result («Lliurada a les 21:14 · Ona»); a tap closes the sheet and opens the order's detail.
- **Search names a table:** «taula 12», or a lone word that is a table's label («B3», «🌵»), puts a «Taula 12» button above the results that opens the same sheet. Odoo's «Jump» goes to a table the same way. A lone number doesn't: it's an order's number first, and every number typed would offer a table.
- **Data:** the same orders the finder holds (open, owing, and every order of the event), so the history is there offline too. A pickup whose customer said where they'd be counts at that table. Nothing new on the API.
- **The map is the event's own** (here, the Quina's: A1–E5 in five long tables, «Premis», «Escenari», «Barra»). It fits the width it's given, as the Quina map was drawn to, every table 44 pt or more on a 360 pt phone, and no taller than 60 % of the screen (a tablet). It scrolls sideways only when fitting would make a table smaller than a finger, and then says so under it («Llisca per veure tot el mapa ↔», with the scroll bar). The checkout's table picker is the same view, so it fits the same way (`selling/checkout/map-layout.ts`, tested).
- **Labels never sit under tables:** an area's name goes to the first of its corners (or just above it) that no table covers, or isn't drawn on the map at all. «€» sits inside its table's corner: long tables touch end to end, so outside it would sit on the next.
- **The dev fake serves the Quina map itself** (`packages/domain/src/quina-venue.ts`, moved there from the API's seed so both import one map; the API's script and test import it from the domain, unchanged in what they do). Its tables take the fixtures' ids (A1 is `tb001`… E5 `tb025`), and the fake's orders carry the map's labels, so «taula C2» and the table sheets read as at the Quina.
- **Left out:** a sheet that stays open while you tap another table (ours is modal; Tableo and Toast swap the pane's content), a side panel on the tablet instead of the sheet, pinch-zoom (a map that can't fit scrolls sideways instead, so a table is never under 44 pt), timers on tables, members' colours or initials on tables (everyone serves every table), and «Nova comanda» from a table.

### «Ordena i agrupa»

The user expected to sort and group orders by fields.

- **One control**, ⇅, at the start of the filter row, after the magnifier, in «Comandes» and in «Cercar» (phone and tablet). The row scrolls sideways on a phone, so the end of it would be out of sight. At the default it's a quiet icon; once something else is chosen it's a grey chip saying what, «⇅ Per taula · Espera més», so the list's order is never a surprise (NN/g: active state must be visible). It's grey and flat, never grape like a picked filter: sorting and grouping aren't filters.
- **Its sheet:** «Ordena» and «Agrupa», one choice each, as radio chips, applied at once (VA.gov's design system found an apply button easily missed); «Per defecte» puts the default back.
  - **Ordena:** «Més noves» (the default, as Square's and SumUp's lists; with something typed, the best match first), «Més antigues», «Número», «Espera més» (open orders waiting longest first, as a kitchen display runs, then the closed ones), «Import» (biggest first).
  - **Agrupa:** «Sense grups» (the default), «Per taula» (with the map), «Per estat» (es preparen, llestes, de camí, lliurades, cancel·lades), «Per estació» (an order with lines at two stations is under both), «Per membre» (who placed it, customers' own orders last; «Meves» stays a filter), «Per pagament» (per cobrar, pagades, amb retorn, res a cobrar).
- **Kept on the device**, as Lightspeed's order screen, Square's ticket groups and Toast's device settings are: a tablet at the bar and a phone on the floor each keep their own. Filters are never kept (Toast warns that a filter left on hides checks), and sorting or grouping never hides an order.
- **«Per taula» left the filters:** it was a grouping in the filter row. It's now «Agrupa › Per taula», which also shows the map. The filters are only filters: «Totes», «Meves», «Sense pagar», «Tancades».
- **Left out:** sorting by customer name (most bar orders have none), a second sort key, and sorting the bar's queue (it stays oldest first: that's how a kitchen display works).

### One focus ring, and «Tancar» beside the search box

- **The bug:** the browser drew its own blue ring around the input inside the search box, on top of the box's own focused border. The input styled `outlineWidth: 0`, but Chrome's `:focus-visible { outline: auto }` ignores a width with an `auto` style.
- **The fix, in the shared fields** (`ui/TextField.tsx`, so «Nova», the table picker and every text field benefit): the input never shows the browser's ring (`outlineStyle: 'solid'` with width 0 overrides it). The field draws one indicator on its own edge: its border turns `focus` and a 2 pt ring of the same token sits just outside, 4 pt in all. It shows whenever the field has focus, as browsers do for text fields. `focus` contrasts well over 3:1 with the page in both themes (WCAG 2.4.7, 1.4.11, 2.4.13), and an outline doesn't move the layout.
- **Buttons had the same double ring** on the web after a keyboard step (a sheet closed with Esc gives focus back to the ⇅ chip): the browser's blue box inside, our grape ring outside. `PressableScale`, under every button and chip, now hides the browser's and keeps its own, for keyboard focus only.
- **Found while fixing it:** a web input won't shrink below its own width, so in a narrow toolbar the box's magnifier (and in «Nova» its ⓧ) was squeezed to nothing. The input now has `minWidth: 0` and the magnifier never shrinks.
- **Two ✕ side by side:** the box's clear button is now a ringed ⓧ, «Esborrar el text», and the way out beside the box is the word «Tancar» («Tancar la cerca»), in «Comandes» and in «Nova». NN/g: a bare X is ambiguous, so say «Tancar». Material puts a back arrow there and iOS the word «Cancel·lar»; «Cancel·lar» next to orders could read as cancelling one, so «Tancar».

## What matches what

The rule is the domain's (`packages/domain/src/order-search.ts`, tested). The app only describes each order to it (`features/orders/find.ts` › `searchableOrder`). Every part of what's typed must match, as in the member picker. Accents and case don't count.

| Typed | Matches |
|---|---|
| `23` | Order 23 (whole numbers only: «2» never finds 20–29), then table «23», then, from 4 digits, a payment reference containing it |
| `#23`, `comanda 23`, `núm. 23` | Only order 23 |
| `taula 12`, `mesa B3` | Only that table (whole label first, then labels starting with it) |
| `7,50`, `7.5`, `7 €`, `12€` | The order's total, or a payment or refund of exactly that |
| `21:15`, `21h15` | Placed (or handed over) within 15 minutes of it, nearest first. Minutes of the day, so `00:10` is near `23:55` |
| `21h`, `21:` | The whole hour |
| Words | The start of a word of the customer's name, the table label, the place, a member's name, or a line (line names in both forms, product, variant, options, notes, a custom amount's description). From 3 letters, also anywhere inside one. From 4 characters, part of a payment's reference (Redsys's order, PAYCOMET's, Stripe's `pi_…`), or the order's id |

- **Members** count by what they did: placed it, charged it, carried it, handed it over, refunded it, gave a line away, received a give-away (a member or a collaborator), or cancelled it.
- **Ranking:**
  - by how well it matched: the number or the customer's name best, then a table, place, reference or amount, then a member or a line, then a match inside a word;
  - then open orders before closed ones (numbers come round again after 99, and the open one is the one asked about);
  - then newest first.

## Where the data comes from, and why on the device

- **The search runs on the device** over every order it holds, merged, newest copy of each:
  - the open orders (live from the socket);
  - the handed-over orders still owing;
  - **every order of the event** (`GET …/orders` with no filter), which «Tancades» and «Cobrades» already used.
- **Why on the device:**
  - Results come with each key, with no request.
  - It keeps working on a weak signal, or none, over what's cached (ADR 0007: the cache is persisted for a day).
  - A night is a few hundred orders, so it's cheap. Descriptions and folded texts are kept per order object, and the list updates through `useDeferredValue`, so typing stays quick on an old tablet.
- **Every-order list, now incremental** (`apps/member/src/api/every-order.ts`). It used to be refetched whole each time «Tancades» or «Cobrades» opened. Now:
  - it's fetched whole once;
  - after that, each refetch asks only for `updatedSince` the newest change already fetched, minus a minute of overlap;
  - copies are merged by `seq` (then `version`, so an optimistic change on screen isn't undone);
  - how far the fetches got is kept beside the list and persisted with it.
- **The socket keeps the list live meanwhile** (`placeInOrderLists`). Its snapshot after a reconnect holds only open orders, so the catch-up each time «Cercar» opens is what brings closed orders that changed during a drop. Opening «Cercar» again during a busy night costs a few kilobytes, not every order again.
- **No API or contract change.** `updatedSince` and member reads of the list already existed (quina uses `updatedSince` with its key). quina is unaffected, and openapi.json doesn't change.

## Shared tablets and permissions

- Looking changes nothing, so it needs nobody picked: «Ningú» can search and read, as «Cobrades» and an order's detail already allowed.
- Every action is the detail's, behind the same acting gate («Qui ets?») and the same approvals (a manager's PIN for refunds, cancelling a paid order…).
- «Vistes fa poc» is the device's own memory. On a shared tablet it's the bar's, whoever is using it, kept in the device's storage per event and checked with Zod on every read.
- The bar's five-minute idle rule is unchanged: the bar view stays mounted under «Cercar».

## Motion, haptics, accessibility

- **Motion:**
  - New results rise in with the list spring (`listItem`), and leaving ones fade. The first render doesn't animate.
  - The search box and the status lines fade in.
  - The detail's «now» sentence fades in anew only when the order moves on (ready, on its way…), not as the minutes tick.
  - With reduced motion, all of it follows the system (the presets' `ReduceMotion.System`).
- **Haptics:** a selection tick on the magnifier, the filters, the pad's keys, a result and «Vistes fa poc» (the app's controls do it).
- **Accessibility:**
  - Every control is labelled. The box reads «Cercar una comanda: número, taula, nom, hora, import o referència».
  - The filters are a radio group, and the pad is a labelled group.
  - A result reads as one sentence: «Comanda 23. Llesta a Barra, per recollir, fa 3 min. Taula 10, Carla. Gintònic, Tall de pizza.»
  - The count is announced once typing settles (0.7 s), not at every key (WCAG 4.1.3, status messages).
  - Targets are 44 pt or more (the pad's keys are 64). Text scales.

## Left out, and why

- **A server-side search endpoint.** Not needed at a few hundred orders. It would also lose the offline search and the per-key speed, and change the contract quina reads.
- **Inline actions on result rows** («Lliurar», «Retornar» from the list). The detail is one tap away and holds every action, with its acting gate and approvals. Repeating them in a dense list adds mis-taps at a busy bar.
- **Recalling a handed-over order to the queue** (KDS «recall»). The API has no way back from a handover (ADR 0010), on purpose. What exists stays:
  - «Desfer» on a ready ticket sends it back to «Per fer», from the detail;
  - the bar's 5-second «Desfer» before a handover is sent.
- **Card's last 4 digits.** Not stored: Stripe's Terminal gives them, but the contract doesn't carry them. With Apple Pay or Google Pay they'd be the wallet's number, not the card's. The provider's reference covers lookups from a receipt.
- **«Darrera hora» and other time presets.** None of the systems surveyed has them. «Les últimes» is newest first, and a time («21h», «21:15») does the rest.
- **Scanning the customer's order QR.** It needs the camera and a QR on the customer's order page, a feature of its own.
- **Folding «Cobrades» into «Cercar».** «Cobrades» is the refund tool the bar knows, eight days before the rehearsal. «Cercar» sits next to it.

## Research (14 Dec 2026)

Square, Toast, Lightspeed K-Series, Shopify POS, Clover, Loyverse, SumUp, TouchBistro, Revel, Oracle Simphony, Fresh KDS, Glownet, Billfold and Weezevent, from their help centres. Where a page didn't load, the agent's report says so.

- **One box, digits first.** Digits match the check or table number and letters match names: Toast's All Checks (support.toasttab.com › Check-Status-and-Sorting-Checks). Square, Clover and Shopify search receipt or order number, customer, card last 4 and item (squareup.com/help › 5145; help.shopify.com › search-orders). Toast's advanced search adds amount, employee, payment reference and date (doc.toasttab.com › adminSearchingGuestChecks).
- **Match reasons on results:** Shopify POS.
- **Filters reset**, not sticky: Toast's help names sticky filters as the reason checks "seem missing".
- **An activity log per order:**
  - Square's order timeline (squareup.com/help › 6923);
  - Toast's View Update History (who, device, operation);
  - Fresh KDS's per-order timeline of every screen and step (fresh.technology › performance-analytics).
- **KDS recall:**
  - a 3–5 s undo, then a time-limited «recently completed» list (Square KDS 8171; Toast's adminRedisplayingTickets; Lightspeed KDS 2.0);
  - here, the bar's 5 s «Desfer» and the ticket's «Desfer».
- **Event POS.** Weezevent added "every transaction in a session… reviewed in seconds… in the event of a dispute" (weezevent.com, March 2026). Glownet's staff history is newest first, with a search.
- **Search UX:**
  - Apple's HIG on search fields: start searching as people type; recent items before typing; default to the broader scope; don't focus at once on an iPad with only the on-screen keyboard (developer.apple.com/design/human-interface-guidelines/search-fields).
  - WWDC26 «Design intuitive search experiences»: a no-results view that repeats the text.
  - NN/g: scoped search defaults to «all», with one tap to widen (nngroup.com/articles/scoped-search); no-results pages keep the query and suggest next steps (nngroup.com/articles/search-no-results-serp).
  - Material 3: full-screen search on phones, docked on tablets.
  - WCAG 4.1.3: result counts are status messages.

### Research for the review round (14 Dec 2026)

Two research passes read the vendors' help centres and docs, and the standards, not marketing pages. Where a page wouldn't render and only a search excerpt was read, it says «[excerpt]».

**Tapping a table, table history, and the map's states:**
- **Toast:** tapping a table opens "Check Details" in a side pane (items, totals, check number), «Update» opens the order. Tiles show guests, a timer since open, total spend and the server's initials, and zooming out leaves only guests, timer and spend. Colours: red held, yellow sent, green fulfilled, dotted border empty. No per-table history: «All checks» searches by table number. support.toasttab.com/en/article/New-POS-Managing-Tables · …/Creating-Service-Areas-and-Table-Setup-1493049150430 · …/Check-Status-and-Sorting-Checks
- **Square for Restaurants:** a tap opens the table's check; tiles can show time since open, turning yellow then red past thresholds. squareup.com/help/us/en/article/8146 · …/6429 · …/8152
- **Lightspeed K-Series:** the whole tile changes colour (grey free, green occupied, orange printed), with one to three fields you pick (covers, course, total, timer); server badges can be turned off. k-series-support.lightspeedhq.com/hc/en-us/articles/360050328494 · …/43162671781659
- **Lightspeed L-Series:** none, green, orange (ready to serve), red (printed, unpaid); tap-and-hold a table for its receipts of the last 24 h, the only system found that opens a table's own history from the map. resto-support.lightspeedhq.com/hc/en-us/articles/226306187 · …/226306367
- **Oracle Simphony:** section colour, a status "decorator" and timers that reset on every action; a Dining Table Status panel for the selected table (checks, covers, amounts, course history). docs.oracle.com/en/industries/food-beverage/simphony/19.7/sipou/c_tms_table_status.htm · …/19.8/sipou/c_tms_host_dining_table_status.htm
- **Odoo POS:** the table's number and colour, one badge in the corner (items not sent yet), a «Jump» box to go to a table by number; history is the global orders list. odoo.com/documentation/19.0/applications/sales/point_of_sale/restaurant.html · github.com/odoo/odoo/blob/18.0/addons/pos_restaurant/static/src/app/floor_screen/floor_screen.xml
- **SumUp POS:** white free, blue in progress, green pre-bill printed, grey locked. help.sumup.com/en-GB/pos/articles/75000023480
- **TouchBistro, Revel, Clover** [excerpt]: server-coloured tables with order number, guests, time seated and total (TouchBistro); grey, green, blue, and a "stale" outline past a set time (Revel); red after 90 minutes (Clover).
- **Tableo and OpenTable:** states shown with "text, symbols and borders alongside colour", details only when a table is selected (over the map on a phone, a side panel on a tablet); OpenTable's designers found an overlay that hides the floor plan "feels heavy". tableo.com/product-news/new-restaurant-floor-map/ · opentable.design/article/designing-for-hospitality-and-performance
- **Accessibility:** colour alone fails WCAG 1.4.1, so a second cue (edge, icon, text). thewcag.com/criteria/1.4.1 · developer.apple.com/design/human-interface-guidelines/accessibility

**Sorting and grouping:**
- **Toast:** nine sorts (amount due, check number, customer, most recent, oldest, quoted time, tab name, table number, total), one at a time, in a «Sort and filter» pane with Reset; filters stay until changed, and "if you don't see a check you expect to see, your filters may be hiding it". doc.toasttab.com/doc/platformguide/platformCheckManagement.html · support.toasttab.com/en/article/Finding-Checks
- **Square:** Orders sort by time created, fulfilment time, customer or total, newest first by default; Square for Restaurants sorts checks by name, time, total or server, and groups «Your checks» and «Other checks». squareup.com/help/us/en/article/6923 · …/8454
- **Lightspeed K-Series:** tap a column header to sort, filters by type, user, status, payment, floor; "unique to each device". k-series-support.lightspeedhq.com/hc/en-us/articles/360050328594
- **Loyverse:** open tickets sort by name, amount, last change or employee. support.loyverse.com/en/articles/1033308
- **Oracle Simphony:** open checks by open time (the default), table, or service time. docs.oracle.com/en/industries/food-beverage/simphony/19.6/sipou/c_checks_open_check_slu_sort_options.htm
- **Kitchen displays:** oldest first, left to right (Toast KDS, Lightspeed KDS 2.0); Square KDS's ticket order is per device. support.toasttab.com/en/article/Get-Started-With-the-Kitchen-Display-System · squareup.com/help/gb/en/article/8168
- **Odoo, SumUp:** no sort on the POS screen; newest first. odoo.com/documentation/19.0/applications/sales/point_of_sale/use.html · help.sumup.com/en-GB/pos/articles/75000116177
- **Guidance:** Apple's pull-down button and menus («Sort by» with a checkmark on what's in effect, a useful default); NN/g on data tables (sort and filter are different, active filters must be visible); VA.gov's Sort component (a default people expect, applied at once, kept across pages). developer.apple.com/design/human-interface-guidelines/pull-down-buttons · …/menus · nngroup.com/articles/data-tables/ · design.va.gov/components/sort/

**Focus, clear and close:**
- WCAG 2.4.7 Focus Visible, 1.4.11 Non-text Contrast (3:1), 2.4.11 Focus Not Obscured, 2.4.13 Focus Appearance (a 2 px perimeter at 3:1). w3.org/WAI/WCAG22/Understanding/focus-visible.html · …/non-text-contrast.html · …/focus-not-obscured-minimum.html · …/focus-appearance.html
- Browsers show focus on a text field however it got focus. developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible
- react-native-web has no `:focus-visible` state for styles (necolas/react-native-web#1849), and Chrome's `outline: auto` ignores a zero width: the inline style must set the outline's style. github.com/necolas/react-native-web/issues/48
- Clear and close: iOS's search bar has a ringed clear button inside and «Cancel» beside it; Material's search view a trailing clear and a leading back arrow; NN/g: "use Close instead of X". developer.apple.com/documentation/uikit/uisearchcontroller/automaticallyshowscancelbutton · github.com/material-components/material-components-android/blob/master/docs/components/Search.md · nngroup.com/articles/cancel-vs-close/

## Files

- **Domain:** `packages/domain/src/order-search.ts`, with tests in `packages/domain/test/order-search.test.ts`; `packages/domain/src/quina-venue.ts`, moved from `apps/api/src/seed/` (the API's script and test import it from the domain).
- **Member app, new:**
  - `src/api/every-order.ts`;
  - `src/features/orders/find.ts`, `Finder.tsx`, `FindScreen.tsx`, `FoundRow.tsx`, `recent.ts`;
  - after the review: `arrange.ts`, `arrange-store.ts`, `ArrangeControl.tsx`, `Grouped.tsx`, `tables.ts`, `Tables.tsx`;
  - `src/app/(app)/[eventId]/cercar.tsx`;
  - tests in `test/orders-find.test.ts`, `test/every-order.test.ts` and `test/orders-arrange.test.ts`.
- **Member app, changed:**
  - `src/api/queries.ts` and `keys.ts` (the incremental list and its `listSync` key);
  - `features/orders/OrdersScreen.tsx`, `OrderDetailScreen.tsx` and `strings.ts`;
  - `features/bar/BarHeader.tsx`, `BarView.tsx` and `strings.ts` («Cercar»);
  - `src/ui/back.ts` and `src/strings.ts` («‹ Cercar»);
  - `src/platform/storage.ts` (the keys for «Vistes fa poc» and «Ordena i agrupa»);
  - `src/ui/TextField.tsx`, `PressableScale.tsx`, `Glyph.tsx`, `index.ts` (one focus ring on fields and buttons, the ringed ⓧ, «Tancar», the ⇅ glyph);
  - `features/orders/model.ts` («Per taula» left the filters);
  - `features/selling/checkout/TablePicker.tsx` (the map can paint each table, `look`; it fits its box and places area names clear of tables, with `map-layout.ts` and `test/map-layout.test.ts`) and `features/selling/menu/MenuGrid.tsx` («Tancar» beside Nova's search);
  - the event layout (the route);
  - the dev fake API: `updatedSince`, a station that matches the contract, and two closed orders from earlier in the night (the 2, collected 40 minutes ago, and the 5, rejected), so «Cercar» has something to find.
