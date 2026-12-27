# Screens

The screens each app needs, and what's on them. This is the input for the mockups, so it says what each screen does, not how it looks. The UI is in Catalan, informal and natural. Words in quotes are on-screen text, and they're examples only.

**Illustrations** are in the Barrakudes ninos doodle style: round blobby shapes, a flat colour per product, two oval eyes, and the brand people know redrawn in that style (design/illustrations/README.md › Brands). Each is a sticker, an ink drawing with a white die-cut rim, so the same file works on light and dark themes with no plate behind it. The rules for drawing more are in `design/illustrations/README.md`.
- **Where they appear:**
  - large in the customer menu and product sheet;
  - in the member menu grid and product sheet;
  - on cart, checkout and order-detail lines;
  - as small thumbnails on the bar view's tickets.
- **Not** on the ready board.
- The product sheet changes the illustration as the choices change, e.g. Red Bull shows the cubata with its can.
- The starter set is in `design/illustrations/`. Admins replace any of them in the catalog editor.

**Fonts:** Londrina Solid's "×" glyph renders broken, so write "×" in the text font even next to a big Londrina number.

**Light and dark themes:** every app has both.
- It follows the device's setting by default.
- The member app can override it in the profile, and the override is kept per device, so a bar tablet can stay dark in a dark tent.
- All colours come from theme tokens, never hard-coded values.
- Illustrations are the same files in both themes, with no plate. They're drawn to read on both.
- Category icons switch to a light stroke.

**Look:** "Pastel", chosen on 30 Nov 2026 (mockups canvas › Looks).
- Light: soft candy-coloured cards by category on lilac, Bricolage Grotesque for titles, names and prices, Nunito for text, a grape primary, a floating rounded tab bar.
- Dark: the same, on a neutral near-black ground (not purple), with deep versions of the category colours.
- The full definition, with tokens for both themes, is in `design/theme/` (README.md and tokens.css).

**Throughout:**
- Sizable tap targets.
- The fewest possible taps for the common path.
- A clear offline banner (ADR 0007).
- Sounds and vibration for arrivals.

**Sheets** (the member app's bottom sheets, and the bar's modals):
- Dragged down from anywhere on them to close. Content that scrolls goes back to its top first, then the sheet follows. Sideways scrollers, keypads and steppers keep their own gestures.
- A flow inside a sheet goes step by step: every step after the first has a back button before the title, and Android's back, Esc and VoiceOver's escape go one step back. Only at the first step do they close. The close button, the scrim and dragging it down always close the whole sheet.
- A close that needs confirming («Deixar-ho sense cobrar?») asks, and «Seguir cobrant» leaves the sheet fully open, whatever started the close.
- Steps slide forward and back; with reduced motion, sheets and steps only fade.

## Member app (phone)

### Getting in
- **Sign in:** "Entra amb Google" (@barrakudesbegur.org) or "Entra amb el correu" (one-time code), through Access.
- **Event picker:** the open events I can work at. If there's only one, the app skips straight to it.
- **First time:** set a 4-digit PIN. Members who are never managers can skip it.
- **Tap to Pay setup** (native builds, when enabled):
  - an admin accepts Apple's terms;
  - Apple's education screens appear, and can be reached later from the profile (Aquest dispositiu › Tap to Pay);
  - Tap to Pay warms up at launch.

  Apple requires all three.

### Home of an event
Three bottom tabs: «Comandes», the raised «+» for «Nova» in the middle (where an event opens), and «Per portar».

**Headers** (every screen):
- The eyebrow (the event's name and status), then the big title.
- Top right, the **connection badge**: an icon, not words. Wi-Fi arcs in green when connected, turning arrows in amber while it connects again, struck-through arcs in red with no connection (with the count of changes waiting to go). A change pops it and swaps the icon. A tap or a long press says it in words, as a short toast; screen readers read the words.
- Beside it, on the three tabs only, the **profile button**: the member's photo, or their coloured initial. On a shared device it shows the acting member, or an empty face while nobody has picked their name.

**Going back:**
- Every screen that isn't a tab has a back button above its title: «‹ Perfil», «‹ Eines de responsable». It names the screen it goes back to when it knows it, and says «‹ Enrere» otherwise, never another screen's name. Opened from a link or after a reload on the web, with nothing below it, it goes to its usual screen and names that one.
- iOS: the edge swipe goes back on every pushed screen. Android: the back button or gesture goes back a screen; from «Comandes» or «Per portar» it goes to «Nova», and from «Nova» it leaves the app. The web: the browser's back works the same.
- Steps inside a screen (the checkout back to the menu, the close-event steps) keep their own «‹» chip; Android's back takes those steps too while the screen is in front.
- Android's predictive back (the preview of the screen below while swiping) is off for now (plan.md › Decisions log, 3 Dec): the native stack has no predictive animation yet, and with it on, back skipped the app's own handling.

**Nova (new order)**
- The menu grid by category, with search. Sold-out entries are greyed out and limited ones show how many are left. An entry off sale to customers only is on sale here, with a quiet «Clients: Durant la quina» on its card, tile and sheet. Whatever is members only (an entry, a variant or an option, ADR 0019) is sold here like the rest, marked: a crossed-out eye on the tile's top-left corner and on a tray's or sheet's choice, a «Només membres» sticker on its card and pill in its sheet. «Menú» lists say «Amagat als clients» for an entry and «Només membres: Red Bull» for an option. Each card takes its product's own colour, else its category's.
- Three layouts, picked with a toggle (three icons), kept on the device (not per member or event), shown from the first frame, and changed only by the member. A device that never picked one gets «Tauler».
  - **«Tauler»** (the board; docs/research/2026-12-18-fast-order-entry.md): the whole menu on one screen, no scrolling, no category chips.
    - A tile per pick worth a tap: each variant (Refresc → Coca-Cola, «Zero», «Llimona»…), each option of a single required «tria'n 1» group (Xarrup → Ginebra, Rom…), or the entry itself. Tile names drop the words siblings share («Fanta Llimona» → «Llimona»).
    - One tap adds one, with a count badge on the tile. A second required «tria'n 1» group (Combinat's mixer) is a second step: the tile has faint stripes, and a tap opens a tray with the step's choices, always in the same order. A pick the board can't hold (a «tria'n 2», a third group) is one striped tile that opens the product sheet. Optional groups are left out: a long press on any tile opens the product sheet for extras and a note, as does «Més opcions» in the tray.
    - Places never move while the menu doesn't: the menu's order, a family kept on one row (one wider than a row wraps), a category starting a new row, sold-out and unavailable tiles greyed in place. «Import lliure» takes the end of the last row.
    - 5 columns on a phone (≈ 69 pt tiles); the tiles grow to fill the height and never go under 58 pt: below that the board scrolls, keeping the places.
    - The order shows as chips in a row at the top (each line's drawing and «×2»): a tap takes one away. The row scrolls sideways and never wraps, so the board doesn't move.
  - **«Només dibuixos»**: the same board without the names, every tile in the same place.
  - **«Targetes»**: two columns of cards by category, with the chips and the search, as before.
- **The bar's «Venda»** has the same toggle. On the tablet the board has more columns (about 80 pt each), names and prices, and a family with a second step is a table: its tiles down the side, the step's choices across, one tap per drink, in the tray's order, with the catalog's combinations drawn in their cells.
- Tapping an entry opens a **product sheet**: variant, option groups (with min/max checks), quantity, and a note if allowed.
- A "Import lliure" (custom amount) button: a keypad plus a description.
- A cart bar along the bottom shows the total.
- **Checkout:**
  - Handover: "Ara" (on the spot, the default), "A taula" or "Recollida".
  - "A taula" opens a table picker: the venue map, a search by label, or "Un altre lloc" (free text).
  - "Recollida" may take a table too, optionally («On serà?», the same picker): if nobody comes for it, a member brings it there (ADR 0014).
  - With "A taula" or "Recollida": «Ja li dones ara». The member ticks what they hand over from their tray right now (each line, or «Tot»). Those lines never reach the bar; the rest is prepared and brought later (ADR 0010).
  - An optional customer name.
  - Then "Cobrar ara" or "Cobrar després".

**Charge sheet** (reached from checkout or from any unpaid order)
- The amount due.
- The methods, in this order:
  - "Tap to Pay", when available;
  - "Efectiu";
  - "Datàfon";
  - "QR per pagar";
  - "Invitació", which is a give-away.
- **Invitació** asks «A qui?» with four big chips:
  - «Col·laborador»: the event's collaborators, each with «Queden N» from its allowance, and «Nou» to add one there (name and kind). Going past the allowance warns, with the warning haptic, but never stops it.
  - «Membre»: a member's own drink, picked from the roster, the member using the app first.
  - «Client»: a compensation (a mistake, a wait), with an optional note.
  - «Altres»: a short note says why.
- **Efectiu:** keypad for the amount given, quick buttons (€5, €10, €20, €50), the change shown big, and which notes and coins to hand back.
- **QR per pagar:** shows the pay QR full-screen until it's paid, then a success animation.
- **Split payments:** after a partial payment, the remaining amount stays shown.
- **Steps:** the methods come first. «Cobrar una part», Efectiu, Datàfon, QR per pagar, Invitació, «Cobrar amb l'app de Stripe» and Tap to Pay's «s'està preparant» or failure are each a step, with back to the methods. «Rebut» is a step over how the payment went, with back to it. No back while a read card is with the bank, nor on Apple's location pre-alert and How to Tap steps (one button, no way out).

**Comandes (orders)**
- Lists open orders, with filters: «Totes», «Meves», «Sense pagar», «Tancades».
- **«Ordena i agrupa»** (⇅, before the filters, kept on this device): sort by «Més noves», «Més antigues», «Número», «Espera més» or «Import»; group by table, status, station, member or payment. Grouped «Per taula», the venue map shows above the list, each table in its state (ready, preparing, on its way, served, none, and «€» while it owes), and a table (on the map or its group's header) opens its sheet: what's at it now and what it had earlier tonight.
- **«Cercar»** (docs/plan-order-finder.md): a magnifier first in the filters, as in «Nova», turns them into a search box, «Número, taula, nom o hora» (with «Tancar» beside it), over every order of the event, open or closed:
  - by number («23», «#23»), table («taula 12»), customer, place, a member who handled it, a line, an amount («7,50»), a time («21:15», «21h») or a payment's reference;
  - each result says where it is now («Llesta a Barra, per recollir · fa 3 min») and, when the row doesn't show it, why it matched («Lliurada per Pau»);
  - filters «Totes» (always where a search starts), «En curs», «Sense pagar», «Lliurades», «Cancel·lades», with «N més a Totes» when one hides matches;
  - with nothing typed, «Vistes fa poc» (the last orders opened on this device) and «Les últimes»;
  - «Ordena i agrupa» as in the list; a search that names a table («taula 12», «B3») offers its sheet;
  - a result opens its detail; back returns to the search as it was.
- An order's detail shows:
  - under its badges, where it is now, in one sentence: «Es prepara a Barra · fa 6 min», «La porta Pau · fa 2 min» (its pill already says «De camí · Pau»), «Lliurada a les 21:14 · Laia»;
  - its lines, each with where it is: «En preparació», «Llest», «Lliurat 21:14»;
  - «Preparació»: each station's ticket, «En preparació», «1 de 2 llestes» or «Llesta», with «Llest» and «Desfer». These work on any device and follow live, the same as the bar view;
  - its payments and history (each step with how long after placing it came, «+6 min»). A payment on the customer's phone names its provider: «Al mòbil del client · Redsys» (or «· Paycomet»), with the bank's reference under it;
  - its paid or unpaid badge;
  - its handover: «A taula B3», or «Recollida · taula B3» for a pickup that says where the customer will be;
  - actions: "Lliurar" (the whole order, or the lines picked in the handover sheet), "Cobrar", "Treure línia", "Invitar línia", «Rebutjar» (with a reason the customer sees) and "Cancel·lar";
  - «Cobrar» at any moment while it owes, before it's prepared or delivered too;
  - on hold (ADR 0018): «Esperant el cobrament», who goes, «Hi vaig» and «Preparar igualment». Unpaid and not on hold: «Cobrar abans de preparar»;
  - «Canviar destí»: another table or place, or to collect at the bar;
  - on an open pickup, «Portar-la» (ADR 0014): it becomes a delivery and the member takes what's ready, in one tap. With no location, «On és?» (the table picker, or a place) comes first.
- Every order action works from a phone without the tablet. The bar view opens the same detail from a ticket or a shelf row.

**Per portar (ready to take)**
- Ready deliveries grouped by table, with my assigned tables first and then the others. A delivery shows as soon as part of it is ready, with only that part and «Una part».
- Select several, then "M'ho emporto". They show as taken for everyone else.
- In my list, each taken order has:
  - "Lliurat" (prepaid) or "Cobrar" (unpaid). A part that still owes opens the handover sheet: «Lliurar i cobrar»;
  - the table highlighted on the map.
- Push: "La comanda 12 de la taula 🌵 està llesta", or «Part de la 12 llesta» while the rest is prepared.
- **«Ningú l'ha vinguda a buscar»:** pickups with a location that have waited ready 5 minutes or more, each with «Portar-la» (one tap: it becomes a delivery and the member takes it; success haptic). Push to a brought pickup's table: «La 23 va a la taula B3».

**Per cobrar** (in «Per portar», ADR 0018)
- «Cobrar abans de preparar»: the orders on hold whose customer is somewhere on the floor. The ones I'm going to first, then my tables', then the longest waiting; the ones somebody else goes to, quiet («Hi va Marta»).
- Each has its number, where, what, how long it has waited, the amount, and how they'll pay: «Amb targeta», «En efectiu: 50 € · porta 7,50 € de canvi». What's ready to give with it too («Porta-li: 2 Cartrons normals»).
- «Cobrar 42,50 €» opens the charge sheet; paid in full, the bar gets it. «Hi vaig» tells the others. «Preparar igualment» trusts them. «No hi és» rejects it, with a reason the customer reads.
- Push: «Cobra la 23 a la taula B3», and once more to everyone if nobody goes in 4 minutes.
- Someone walking around with the datàfon has «Comandes» › «Sense pagar», by table if they like, with «Cobrar» on each row.

**Handover**
- «Què li dones?»: the lines still to hand over, ticked to start with when they're ready. What's handed over already shows «Ja ho té». What's left unticked stays for later: «Queda per després: …».
- A tick pops with a selection haptic. «Lliurat» or «Lliurar (2)» gives the success haptic.
- With money still owed: «Lliurar i cobrar 7,50 €» hands over what's ticked first, then opens the charge sheet.
- When what's ticked has alcohol, a "Demana el DNI" banner shows.
- "No ha passat el DNI" removes those alcohol lines. If they were paid, it shows how the money goes back.

**Profile** (the profile button; it was the «Jo» and «Més» tabs)
- Pushed like any other screen, with «‹» back to the tab it was opened from.
- Who I am: photo, name and email. On a shared device, the acting member's chip, which opens the name picker.
- My cash box: expected cash so far.
- **Eines:** «Barra» (the bar view, where it can open), metrics, the manager tools (below) for managers, «Mode tauleta» on a wide screen (make this device a station's tablet, the enrolment below), «Administració» for admins.
- "Fet al teu nom", the actions done in my name on shared devices (on a shared device, only while someone is picked).
- **Aquest dispositiu:** the theme, notifications, Tap to Pay's settings (native builds).
- **Compte:** my PIN (not on a shared device), switching events, logging out (on a shared device, «Sortir del mode tauleta», with a manager's PIN).

**Tablet mode offer:** on a wide screen, any member signed in on their own device sees a banner in «Nova» while the event isn't closed: «Aquesta pantalla pot ser la tauleta de la barra», with «Activar» (the enrolment) and «Ara no». «Ara no» hides it on that device for good, and a toast says where it lives: «Ho trobaràs a Perfil › Mode tauleta».

## Bar view (the member app at a station: a tablet, or anyone's phone)

**No device is required.** The bar view is the same screen on a station's shared tablet and on any member's own phone or tablet, so the station's work never waits for its tablet: whoever is free marks a comanda «Llesta» from their phone.
- **A shared device** (a tablet, or a spare phone standing in for a dead one) always opens on its bar view, whole, even with nobody picked (below, Who is acting).
- **On your own phone or tablet:** the profile's «Barra» opens it. It asks «On prepares?» once (skipped when only one station prepares), and «Estació» in the header changes it (shown when more than one does). A station that prepares nothing, such as «Cartrons», is never offered there or on enrolment; a device already at one keeps working. «Sortir», at the top left before the station's name at every width, goes back.
- **Phone layout** (narrower than 760 pt): the header takes two rows (the station, «Sortir» or the acting member, and the connection dot; then the switch and the actions, with «Estoc», «Menú» and «Cobrades» as icons), the queue is one column, and «Per fer», «Recompte» and «Llestes» take turns as tabs. «Venda» stacks its menu over its cart.
- Everything below works on both. A «Venda» from a phone at the bar is done at once for the bar's own lines, as on its tablet (`atStationId`).
- Every change made anywhere shows on every open bar view within a second or two, through the live socket.

**Header**
- The station's name.
- The **acting member** chip («Ara: Pau», or «Ningú» with an empty face), on a shared device. One tap opens the name picker (below). It springs in whenever someone else takes the tablet.
- The "Comandes de clients" switch. A manager on their own device just confirms; anyone else is asked for a manager's PIN.
- The connection state.
- «Cercar»: «Cercar comandes», pushed over the bar, the same finder as the phone's «Comandes» with a number pad beside it on a tablet (two taps for «la 23?»). Looking needs nobody picked; a result opens the order's detail, whose actions ask «Qui ets?» as ever. Back says «‹ Cercar», then «‹ Barra».
- «Estoc» for every member during service. «Menú» (prices and «Esgotat») remains a manager tool. «Cobrades» and «Venda» are available to everyone at the bar.

**Queue**
- One card per station ticket, oldest first, in a **masonry layout**: columns where each ticket goes into the shortest column so far, so long tickets leave no gaps.
- Each card shows:
  - its number, handover kind and table or place;
  - the customer name, if any;
  - its lines, with variants, options and notes;
  - a paid or unpaid badge;
  - an age timer that turns amber and then red.
- Tapping a line strikes it through. "Llest" marks the ticket ready. With some lines struck but not all, «Llestes les ratllades (2)» marks only those ready. The rest stays in the queue, and the ready part goes to the shelf (ADR 0010).
- The ticket's ›, or a shelf row, opens the order's detail.
- A "Desfer" toast offers to undo the last "Llest".
- A new ticket arrives with a sound.

**Sidebar**
- **All-day counts:** units of each entry still to prepare, such as "Cervesa ×14".
- **Ready shelf:** each row's first line is the order's number, its table, place or name, and its price; nothing else goes beside them. Under it, how long it has been ready, what's still to charge («Per cobrar 7,50 €», with the price in the same tone) or «Pagada», and then what can be done and who carries it, on a row of their own. Ready pickups with "Recollida", which hands over the part ready here, and ready deliveries with «Lliurar». A pickup shows how long it has waited, and «Portar-la» (ADR 0014).
- **«Lliurar» on a delivery:** its main action, in one tap, whether or not somebody carries it. It hands over every ready line, in the name of the member using the tablet, with a «Desfer» toast. «Recollida» and «Lliurar» on an order that still owes open the charge sheet first, and hand it over once it's paid.
- **«De camí» on a delivery**, the quieter choice: a delivery with ready lines nobody carries can be marked on its way from the bar, for a runner whose phone is away.
  - On a shared tablet the button reads «De camí» and asks «Qui se l'emporta?»: the same name grid, with whoever has the delivery's table first, marked «La seva taula». It picks the runner, not who uses the tablet, and the take goes in the runner's name (not verified, as any pick on a tablet).
  - On someone's own phone or tablet it reads «M'ho emporto» and takes it as them, as their «Per portar» does.
  - The row reads «De camí · Marta» at once, with the success haptic and a «Desfer» toast: the take is sent five seconds later, as «Recollida» is. Once sent there's no undo, only another take: on a shared tablet, tapping «De camí · Marta» asks «Qui se l'emporta?» again, and the new runner's take moves it to them (as a take on another phone would).
  - The runner's phone then has it under «Les que portes», to hand over at the table. With no phone at hand, «Lliurar» on the row hands everything ready over, whoever carries it.
  - Pickups never get it: one waiting five minutes has «Portar-la», which takes it too.
- **What no station prepares** (a bingo card, from «Cartrons») isn't on the counter, so the shelf lists it under its order's row: each line with its sticker and line name on the cards' rose («2 Cartrons normals»), read as «Per donar: …».
  - It's ready from placing, so a pickup whose only ready part is cards is on the shelf at once (its number is on the ready board), and «Recollida» hands the cards over with whatever is ready here.
  - A delivery lists them too, for whoever takes it, until a member carries them.
  - With several preparing stations, every one lists them, and the first to hand them over clears them everywhere.
  - The queue's tickets don't show them: a ticket holds only what its station prepares.

**On hold** (ADR 0018), a strip above the queue, only while there is one: «Esperen el cobrament · 2»
- A card per order on hold with something to prepare here: its number, table or place, what it has, the amount, and how the customer said they'd pay («En efectiu: 50 €»).
- Its state: «Fa 2 min», «Hi va Marta», «Ve a pagar a la barra» (a pickup that doesn't say where its customer is). With nobody going for 4 minutes it turns red: «Fa 5 min i no hi va ningú».
- «Cobrar 43,00 €» takes the money here, and paid in full it goes to the queue, with the new-order sound. «Preparar igualment» sends it there unpaid, with «Desfer».
- It isn't in the queue, the counts or the shelf.
- **On a ticket that still owes:** one row, the amount in red and «Cobrar abans», which puts it on hold, with «Desfer». Not on one on the spot (that member is at the counter): there, the amount alone.
- A ticket that was on hold counts its age from when it was let through, and says «Demanada a les 21:04».

**Counter sale**
- A "Venda" panel with the same menu grid and charge sheet as the phone.
- **Each line says when it's handed over:** «Ara» or «Després», flipped with a tap. Food starts as «Després», everything else as «Ara»: a beer left as «Després» shows up in the queue, where somebody sees it, but a pizza left as «Ara» would be paid for and never made. «Tot ara» and «Tot després» set them all.
- **«La resta»** shows while something comes later: where it goes. «Cobrar» with nothing said asks it, «On va la resta?», and goes on with the answer. The venue map takes the menu's place, so the cart stays in sight: one tap on a table, «Recollida amb número», or «Un altre lloc» in words.
  - Drinks only: «Cobrar». Drinks now and a pizza to B3: «Cobrar», B3. All of it to the table: «Tot després», «Cobrar», the table.
- Only what comes later reaches the queue. With everything «Ara» it's a sale on the spot.
- **«Cobrar després»** sends it unpaid, only while something comes later: a customer who already has everything could leave.
- Charged, the last screen says what to tell the customer, large: «Taula B3», or «Comanda 47».
- It starts again from zero after each sale: nothing of the last one's table stays.
- Cash goes to the station's box.

**Who is acting** (a shared device)
- **Nobody picked («Ningú») is a normal state**: right after enrolment, after a restart with nothing kept, or when someone frees the tablet. Everything stays in view: the queue, the counts, the shelf, «Cobrades», an order's detail. Lines can be struck (they're the device's own).
- **The name picker** («Qui fa servir la tauleta?», from the chip): the short names, then «Ningú · Deixar-la lliure», which frees the tablet with a toast («Tauleta lliure»). Picking a name shows «Ara: Pau» in a toast, with the success haptic. Its foot holds «Sortir del mode tauleta», apart from the names (below).
- **A change asks for a name first.** With nobody picked, «Llest», «Desfer», «Recollida», «Portar-la», «Cobrar», «Venda» (as it opens), «Retornar» in «Cobrades», «Estoc», «Menú», the «Comandes de clients» switch, and an order's actions opened from the bar, open «Qui ets?» (the names and the same note: not verified, it goes to the history). One tap on a name picks them («Ara: Pau») and the change goes on, with no second tap. Closing it drops the change; nothing is sent. Whatever also needs a manager's PIN asks for it after the name.
- The bar's changes and payments keep who did them, so one queued by Laia is still Laia's when it's sent, whoever is picked by then.
- **Five minutes untouched, it goes back to «Ningú»**, so the next member isn't working in the last one's name. The chip springs back to «Ningú», with no toast. Never mid-flow: while a sheet, a dialog, the PIN pad, «Venda» or a payment is open it waits, and the five minutes count from when the last one closed; a change already started keeps its member. Coming back from sleep or the background after more than five minutes (or a cold start after the system closed the app) clears it at once.

**Leaving tablet mode, on the tablet itself**
- «Sortir del mode tauleta», at the foot of the name picker (and in the shared device's profile, where signing out would be): «Sortir del mode tauleta?» says the tablet goes back to the sign-in screen, then a manager types their PIN.
- The device then ends itself (it's revoked, in the manager's name, verified by the PIN), forgets everything as signing out does, and shows the sign-in screen. Changes still waiting to be sent stop it until they're out. A manager can also do it from another device: Persones › Dispositius › «Treure».

**Manager actions on the tablet**
- These ask for a PIN on a pad, for example refunds and menu changes.
- They show who is approving.

## Manager tools (phone or tablet)

- **The event:**
  - Open and close it.
  - "Tancar l'esdeveniment" walks through what remains: leftover orders, counting each cash box, the final report.
- **Menu:**
  - Entries by category: prices per variant and option, availability ("Disponible", "Esgotat", "Limitat a N"), stock left, options sold out, station, visibility.
  - «Aturar la venda» stops an entry with an optional reason («Motiu», which customers see): «No disponible» for everyone, or «Només per a clients», which members still sell. A stopped one shows why, with «Tornar a obrir» and a switch between the two.
  - "Afegir del catàleg" adds a product from the catalog.
  - Every change asks for confirmation, and the price history is shown.
  - Its «Estoc» section links one variant or option at a time, with how many units each one takes (×1 unless changed).
- **Estoc** (stock items):
  - During an open event any event member can correct existing counts, including the member selected on a shared tablet. Adding items, starting or stopping a count and changing links still need a manager, with a PIN on shared devices.
  - A card per item: its count big, «de N», and where it's sold («Es ven com: Refresc · Nestea, Combinat · Nestea») with «Canviar» («Triar» when it's sold nowhere yet). − and + correct the count; tapping it types the count after counting.
  - «Afegir» starts from the menu: «Què vols comptar?» lists each product's variants (a product with one hidden variant reads as the product) and its option groups' options, with their stickers, ticked to pick several, and searchable, accents aside, once the list is long. Something that already takes from another item says so («Estoc: Fanta»), and ticking it moves it after a confirm. Then the name, taken from the pick and free to change, and «Quantes n'hi ha?» (empty: counted later). The item and its links are one change.
  - «Canviar» opens the same list, with what the item counts ticked. Unticking something asks first («Deixar de descomptar …?»), since it then sells without a limit. All of it is one change.
  - No menu yet: «Primer afegeix productes al Menú», and the button goes to «Menú».
- **Stations.**
- **Col·laboradors:** the DJ, the band, the crew, the town hall. Each shows its kind, what it was given and its allowance with quick ±; add, edit, and remove one that was given nothing.
- **Venue map builder:**
  - A canvas with a grid.
  - Add tables (label, round or rectangle, size, rotation), landmarks (label, icon, and a size when they're a band) and areas (label and rectangle).
  - Drag to move, pinch to zoom, multi-select to align or duplicate.
  - "Copiar d'un altre esdeveniment".
- **Assigned tables:** the map, where you select tables by tapping or dragging over them, then pick members. Each member's tables show in their colour. «Algú altre» opens the member picker for someone who can't work here yet: they're invited, then get the picked tables.
- **People:** the managers of this event; invite an external member (for this event); enroll this device as a shared device for a station. Both «Fer responsable» and «Convidar algú» open the member picker.
- **The member picker** (wherever a person is added: managers, invitations, assigned tables, the admin's members and invitations): everyone comandes knows, with their photo, name and email, searched by any part of the name or email, accents aside. Typing a whole email nobody has offers «Convidar …» for someone new. Picking an external member from an earlier event invites them, and they can work at once.
- **Cash boxes:** for each box, its float, expected amount, counted amount and difference.
- **Unmatched card payments:** payments taken in Stripe's own app; attach each one to an order.
- **Customers:** block a customer from an order's detail.
- **Comandes de clients:** on or off while the event is open. Off asks why, «La barra està plena» or «Encara no hem obert», with the text customers will read, to change; while it's off, the row quotes it.
- **Cobrar abans de preparar** (ADR 0018): «Mai», «A partir de 50 €» (the amount can be changed) or «Sempre». Which customer orders paid at handover wait for their money before the bar prepares them. With «Sempre», someone walks around charging as they come.
- **Amb què pagaran en efectiu?** (`askCashAmount`, the user, 18 Dec): «A la cistella i a la comanda» (the default), «Només a la comanda» or «Mai». Where customers paying cash are asked which notes and coins they'll hand over. No question first; a shared device asks for a manager's PIN. Customer apps follow it at once.
- **Pagaments en línia** (ADR 0015, 0017): who takes the customers' payments on their phone, in this order: «Redsys» («Banc Sabadell · targeta i Bizum»), the default where it's set up; «Paycomet» («Banc Sabadell · targeta i Bizum»: Apple Pay and Google Pay aren't on Sabadell's PAYCOMET terminals before 2027); «Stripe» («Targeta, Apple Pay i Google Pay»). A provider that isn't set up shows «No configurat» and can't be picked. A line says what it changes: «Només els pagaments dels clients al seu mòbil. Tap to Pay segueix amb Stripe.»
  - The next «Pagar ara» uses it, in the customer app, on pay QRs and in quina's app, with no reload.
  - Optimistic, with an Idempotency-Key; the manager's approval when the event's rules ask for it (a manager's PIN on a shared device); a toast and the success haptic, or a rollback with an error toast.

## Admin (member app, or the web build on a laptop)
- **Members:** the list, disabling a member, making a member an admin. «Afegir un membre» searches first: picking someone already there shows them; a new @barrakudesbegur.org address goes on to the form.
- **Invitations:** invite to any event, or permanently. «A qui?» is the member picker, inline.
- **Catalog:** categories, products, variants, option groups and options, purchase-price history, archiving. A product's «Color» is «Com la categoria» or one of the five tones, as swatches. «Visible per als clients» on the product (its new entries' default), and a crossed-out-eye switch on each variant and option row for members only (ADR 0019), which flows to the menus. A single variant has none: the product's switch covers it.
- **Illustrations,** in the catalog: one for the product, each variant and each option, plus a list of combination illustrations ("Gin + Tònica"). A preview shows which one each pick would show.
- **Events:** create one, copy from another, set the venue address.
- **API clients:** keys, allowed origins, scopes, webhook endpoints with a "Send test" button, and recent deliveries.
- **Audit log:** filter by event, member and action. Entries chosen without verification on a shared device are marked.

## Metrics
- **Live, during the event:**
  - income in total and by method (managers and admins only);
  - orders waiting, and the average time from placed to ready;
  - top entries;
  - stock left on limited entries;
  - customer orders against member orders;
  - give-aways by who and by collaborator (their value only for managers and admins).
- **After the event:** the full report:
  - sales by entry, method, member, station and cash box;
  - give-aways by who they went to («A qui?») and by collaborator (units, value at menu price, allowance), and refunds with their reasons;
  - units sold;
  - cash differences.
- Links to the Google Sheet and to the CSV.

## Customer app (web)

- **Front page (`/`), for whoever comes without a QR** (a bank's reviewer, say):
  - «Comandes», and «Demana i paga des del mòbil als nostres esdeveniments, o escaneja el QR de la teva taula.»;
  - «Esdeveniments»: the open events, then the drafts with a date still ahead, soonest first (`GET /events/upcoming`). Each card has the name, the day and time, a pill («Comandes obertes» for an open event taking orders, «Comandes en pausa» while its customer ordering is paused, «Aviat» for a draft), and «Menú», and opens the event. Never a closed event, an undated draft, or the app stores' demo event. None: «Ara no n'hi ha cap a la vista. Torna-hi aviat.»;
  - «Qui ven»: the organization's name, NIF, address and contact (email, and the phone when it's set), from `GET /organization`; what's sold («Venem begudes, menjar i altres productes per gaudir-ne allà mateix, a l'esdeveniment. Els preus inclouen l'IVA.»); «No enviem res a domicili: la comanda la reculls a la barra o te la portem a la taula.»; and «Condicions de venda i devolucions», to `/condicions`;
  - the legal links: «Condicions de venda», «Privadesa», «Avís legal», «Galetes».
  - Opening the bare domain (or the Home Screen app) still goes straight to the last event this phone opened, but only as the visit's first page: going back to `/`, or «Inici», shows the front page.
- **From a table QR:** the link carries the event and the table. The table is saved on the phone, can be changed ("Canviar taula"), and is preselected when ordering.
- **Event home:**
  - the event's name;
  - whether ordering is open or paused ("La barra està plena, torna-ho a provar en uns minuts");
  - the 18+ notice;
  - "Les meves comandes".
- **Menu:** by category, with photos where there are some, sold-out entries greyed out, and alcohol marked +18.
- **Product sheet:** variant, options, quantity, note.
- **Cart and checkout:**
  - **Handover:** "Recollir a la barra", or "Portar-m'ho" with the table preselected or a place typed in. Both ask where you'll be: for a pickup it's optional, «On seràs? Si no passes, t'ho portem», prefilled with the table from the QR (ADR 0014).
  - **Name:** an optional name ("Com et cridem?").
  - **Paying, «Com pagues?»:** one card (the user, 18 Dec): the ways to pay as a row of tabs on top, now and later split by a hairline (grouping by when, as iFood does, so the card online and the terminal can't be mixed up), the picked one on a soft highlight that slides to the next; what it needs under them, on the same card. With nothing picked (an order's page that never said how), picture cards two to a row in their two groups, labelled. One button whose words follow the choice:
    - «Ara, amb el mòbil»: on Redsys's events with our Bizum, «Bizum» (its symbol, in the tabs' colour, and its name like the others) and «Targeta» (Redsys's page with every method); elsewhere one «Targeta», which is Stripe's form or the bank's page;
    - «Quan te la portem» (a pickup at the bar: «Quan la recullis»): «Efectiu» and «Datàfon». Picking one says so on the order (`handoverPayment`), so whoever brings it comes prepared;
    - picked to start with: the way this phone used last (in the cart, said on an order's page, or paying one there), so a later order opens on what it kept; Bizum on a first order, the preferred way. The card online is the card online on either provider;
    - under the tabs, on the same card (no tint, no coloured border: never like a warning): Bizum's phone field, labelled «El teu mòbil», with a phone icon and «600 00 00 00» as an example inside it (kept on the phone until the event ends, 12 hours at most, with no notice about it, and kept while they look at another way; a kept number shows on its own row, after the same phone icon, with «Canviar» and a bin), «A la pàgina segura del banc.» for the card, «Et portem el datàfon.» for the terminal, and for cash, unless the managers ask it «Només a la comanda» or «Mai» (`askCashAmount`), «Amb què pagaràs?» with an «Opcional» tag: the €5, €10, €20 and €50 notes drawn in their colours (grey, red, blue, orange), symmetric, a bar down each side and the value in the middle, and the €0.50, €1 and €2 coins in gold and silver, a big «2» over «€» and «50» over «cent» as the coins say it, with no tile around them; a tap adds one with a «×2» badge and a «−» on its corner, and «Ho tinc just». A line says «Així et portem el canvi.» before a tap, then «Portes 40 €: et tornem 7,50 €», «Just, sense canvi» or «Falten 2,50 €». Only the total is sent (`cashCents`); counting each note is the user's call (no other app does, nor did we find evidence it costs orders);
    - a kept card (ADR 0020, Redsys events with `savedCards`): under «Targeta», without one, «Recorda-la per a la propera», one line, never ticked to start with and only for that tap (consent is the only lawful ground to keep it: plan.md › 18 Dec); with one, two rows to choose from: the card (a little card face with its brand's mark, which American Express's fills with its blue; then «···4242», «Caduca 12/29», and a bin that forgets it, optimistic) and «Una altra targeta» («A la pàgina segura del banc»). The button reads «Demanar i pagar 2,50 €» («Pagar 2,50 €» on the order's page; screen readers hear «amb la targeta acabada en 4242» after it), «Pagant…» while it pays, «Obrint la pàgina del banc…» when the bank wants its check. Refused: «La targeta no ha funcionat» and the bank's page button. Not on a member's pay QR;
    - the card form (ADR 0021, Redsys events with `cardForm`): under «Targeta», instead of «A la pàgina segura del banc.», one box labelled «Targeta» with the number on top and the expiry and CVV under it, then «Recorda-la». With a kept card, it opens under «Una altra targeta», whose line is «Escriu-la aquí mateix». The card is checked before the order is placed, so a wrong number says «Repassa el número de la targeta.» under the box («Repassa la caducitat.», «Repassa el CVV.», «Omple les dades de la targeta.») and orders nothing. Paid, the page goes on to the order with no bank page in between. The bank wants its check: «Obrint el teu banc…», and back as from the bank's page. Refused: «La targeta no ha funcionat. Prova-ho amb una altra.» and an empty box. If the frame can't be shown, the panel goes back to the bank's page by itself. Also on the order's page and the pay page;
    - a number without Bizum offers the card at once;
    - the button: «Demanar i pagar 12,50 € amb Bizum», «… amb targeta», «… en rebre-la» («… en recollir-la»);
    - paying later when the event collects it first (`startsOnHold`), one line on the panel: «És una comanda gran: passem a cobrar-te i la preparem.» (a pickup: «… paga-la a la barra i la preparem.»).
    - The banks' pages, Bizum's states and the fallback to Stripe are as before: «Accepta el Bizum», «Tens 3:58», «No m'arriba», «Aquest número no té Bizum…», «Obrint la pàgina del banc…», «Paga aquí mateix».
  - **Before paying,** under «Com pagues?», with no box, the last thing before the button (the total stays under the order lines, and the button says it): the small print, 13 px: that there's no right of withdrawal, and the seller's identity (name, NIF, address with the country, and phone when set, as Redsys asks a merchant's site to show during payment); then «Política de privadesa» and «Qui ven».
  - **The order button** says that ordering means paying, for example "Demanar i pagar 7,50 €".
- **My order:**
  - on hold (ADR 0018): never «la barra ja la prepara». «Ara passem a cobrar-te» (a pickup: «Paga-la a la barra»), «Quan estigui pagada, la preparem.», with «Com pagues?» right under it. Never why;
  - left unpaid on the phone (back from the bank's page, or never there): «Falta pagar-la», «Te la guardem fins a les 21:15.», and the cart's «Com pagues?» again, Bizum picked: the online ways pay it, and «Efectiu» or «Datàfon» show «Pagar quan me la portin» (`pay-at-handover`) in their panel;
  - any open order still owing has the cart's «Com pagues?» with what they said picked, theirs to change until it's paid: «Efectiu» or «Datàfon» is saved as it's tapped, the notes and coins once they stop tapping (unless the managers chose «Mai»), and Bizum or «Targeta» pays it there and then. Above the steps while it waits for its money or a payment tried has something to say; under them while the bar prepares it anyway;
  - the order number huge, and its status live, with its steps: «Rebuda», «Llesta», «De camí» (a delivery), «Lliurada». An order collected before it's prepared has «Pagada» after «Rebuda» (ADR 0018): to come while it's on hold, then the step it's on once paid, with the usual celebration when a member collects it. One the bar lets through unpaid has no such step. Its status: "Rebuda", then "Llesta, passa a recollir-la", "De camí", "Lliurada", or "Cancel·lada" with the reason;
  - in parts: «Una part llesta» or «Una part de camí», with «La resta, de seguida.», and «Ja tens una part. La resta, de seguida.» once part of it is brought;
  - a pickup brought instead (ADR 0014): «Te la portem a la taula B3», or «No t'hem vist: te la portem a la taula B3» when it had waited ready, highlighted for a moment, and then the delivery's stages;
  - what was ordered, each line tagged while the order is in parts: «En preparació», «Llest», «De camí», «Lliurat» (pickup: «Recollit»), and the payment state;
  - "Cancel·lar" until the order is ready, and while nothing has been handed over;
  - "Activa el so": a tap that unlocks sounds and keeps the screen on while you wait;
  - "Avisa'm": asks for push where the browser can do it (Android, or the app on the Home Screen), and hides it where it can't.
  - **Back from the bank's page:**
    - a card being charged that nobody knows about yet (`Payment.confirming`): «Confirmant el pagament…», with no other way to pay, on any phone and after a reload, until it's settled (a minute and a half, 5 at most). The page asks every 4 s, since the stream doesn't say when it fails.
    - paid (`payment=ok`): «Confirmant el pagament…» until the order's stream says it's paid, then the number. After 60 s: «Encara no ens ha arribat. Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.» With the bank's reference for the payment under it, small, for a manager.
    - not paid (`payment=ko`, or Back from Redsys's page): «No s'ha pogut pagar» and «Tornar-ho a provar», a new try on the bank's page, or Stripe's form here if the event was switched meanwhile.
- **Pay page:** opened from a member's pay QR. It shows the amount and pays the same way as the cart: Stripe's buttons and card form, the card form (never kept), or the bank's page, coming back to the pay page with the same states.
- **Legal pages:** who sells and the terms of sale («Qui ven»: the association's name, NIF, address and contact; what's sold, VAT included; no shipping, collected at the bar or brought to the table, so no shipping or customs costs; paying; cancellations and refunds, which cost nothing and are settled at the event, in Spain), privacy (with the card schemes' PSD2 notice, also in `/avis-legal` › «Pagaments»), cookies (strictly necessary only). The same terms for every event at `/condicions` («Condicions de venda»), next to `/privadesa`, `/avis-legal` and `/galetes`. They load on demand, off the order path; one that can't load says «No s'ha pogut carregar» with «Tornar-ho a provar», which reloads. No event may take a site page's name as its slug.

## Ready board (web, public, full screen)
- The event's ready pickup numbers, large, in a grid. The newest one is highlighted with a chime.
- A number stays on the board while any part of its order waits to be collected. When it's collected and the rest is still being made, it goes back to "en preparació". When all of it is collected, it leaves. It also leaves when a member brings the order to the customer instead (ADR 0014).
- Optionally, a line of numbers "en preparació".
- No login. It's opened by link on any spare screen.

## Quina player app (quina-musical's side, for reference)
quina-musical-f4 designs these screens, and comandes provides the API.
- The corner button for orders.
- The menu, cart and checkout, with the same rules as the customer app and the table remembered from the table QR. While the event is on a bank's page (Redsys or PAYCOMET), its «Pagar ara» goes to that page and back to quina, with Stripe kept for the switch and the fallback. It shows the card form too, in its own box, wherever comandes offers it (`redsys.cardForm`). Until quina sends `paymentProvider`, its orders pay with Stripe whatever the event's provider.
- My orders.
- Push comes through quina's cloud, from comandes' webhooks.
