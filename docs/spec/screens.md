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
- The member app can override it in "Jo", and the override is kept per device, so a bar tablet can stay dark in a dark tent.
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

## Member app (phone)

### Getting in
- **Sign in:** "Entra amb Google" (@barrakudesbegur.org) or "Entra amb el correu" (one-time code), through Access.
- **Event picker:** the open events I can work at. If there's only one, the app skips straight to it.
- **First time:** set a 4-digit PIN. Members who are never managers can skip it.
- **Tap to Pay setup** (native builds, when enabled):
  - an admin accepts Apple's terms;
  - Apple's education screens appear, and can be reached later from Settings;
  - Tap to Pay warms up at launch.

  Apple requires all three.

### Home of an event
The bottom tabs are "Nova", "Comandes", "Per portar", "Jo" and "Més".

**Nova (new order)**
- The menu grid by category, with search. Sold-out entries are greyed out and limited ones show how many are left.
- Tapping an entry opens a **product sheet**: variant, option groups (with min/max checks), quantity, and a note if allowed.
- A "Import lliure" (custom amount) button: a keypad plus a description.
- A cart bar along the bottom shows the total.
- **Checkout:**
  - Handover: "Ara" (on the spot, the default), "A taula" or "Recollida".
  - "A taula" opens a table picker: the venue map, a search by label, or "Un altre lloc" (free text).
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

**Comandes (orders)**
- Lists open orders, with filters: "Meves", "Per taula", "Sense pagar".
- An order's detail shows:
  - its lines, payments and history;
  - its paid or unpaid badge;
  - actions: "Lliurar", "Cobrar", "Treure línia", "Invitar línia" and "Cancel·lar".

**Per portar (ready to take)**
- Ready deliveries grouped by table, with my assigned tables first and then the others.
- Select several, then "M'ho emporto". They show as taken for everyone else.
- In my list, each taken order has:
  - "Lliurat" (prepaid) or "Cobrar" (unpaid);
  - the table highlighted on the map.
- Push: "La comanda 12 de la taula 🌵 està llesta".

**Handover**
- An order with alcohol shows a "Demana el DNI" banner.
- "No ha passat el DNI" removes the alcohol lines. If they were paid, it shows how the money goes back.

**Jo (me)**
- My cash box: expected cash so far.
- "Fet al teu nom", the actions done in my name on shared devices.
- My PIN, logging out, notifications.

**Més (more)**
- Metrics.
- For managers, the manager tools (below).
- For managers on a wide screen, «Mode tauleta»: make this device a station's tablet (the enrolment, below).

**Tablet mode offer:** on a wide screen, a manager (or an admin) signed in on their own device sees a banner in «Nova» while the event isn't closed: «Aquesta pantalla pot ser la tauleta de la barra», with «Activar» (the enrolment) and «Ara no». «Ara no» hides it on that device for good, and a toast says where it lives: «Ho trobaràs a Més › Mode tauleta».

## Bar view (the member app on a tablet)

**Header**
- The station's name.
- The **acting member** chip ("Ara: Pau"). One tap opens the name picker, a grid of short names.
- The "Comandes de clients" switch, for managers only, behind their PIN.
- The connection state.

**Queue**
- One card per station ticket, oldest first, in a **masonry layout**: columns where each ticket goes into the shortest column so far, so long tickets leave no gaps.
- Each card shows:
  - its number, handover kind and table or place;
  - the customer name, if any;
  - its lines, with variants, options and notes;
  - a paid or unpaid badge;
  - an age timer that turns amber and then red.
- Tapping a line strikes it through. "Llest" marks the ticket ready.
- A "Desfer" toast offers to undo the last "Llest".
- A new ticket arrives with a sound.

**Sidebar**
- **All-day counts:** units of each entry still to prepare, such as "Cervesa ×14".
- **Ready shelf:** ready pickups with "Recollida", and ready deliveries waiting for a member.

**Counter sale**
- A "Venda" panel with the same menu grid and charge sheet as the phone, with on the spot as the default.
- Cash goes to the station's box.

**Manager actions on the tablet**
- These ask for a PIN on a pad, for example refunds and menu changes.
- They show who is approving.

## Manager tools (phone or tablet)

- **The event:**
  - Open and close it.
  - "Tancar l'esdeveniment" walks through what remains: leftover orders, counting each cash box, the final report.
- **Menu:**
  - Entries by category: prices per variant and option, availability ("Disponible", "Esgotat", "Limitat a N"), stock left, options sold out, station, visibility.
  - "Afegir del catàleg" adds a product from the catalog.
  - Every change asks for confirmation, and the price history is shown.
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

## Admin (member app, or the web build on a laptop)
- **Members:** the list, disabling a member, making a member an admin. «Afegir un membre» searches first: picking someone already there shows them; a new @barrakudesbegur.org address goes on to the form.
- **Invitations:** invite to any event, or permanently. «A qui?» is the member picker, inline.
- **Catalog:** categories, products, variants, option groups and options, purchase-price history, archiving.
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

- **From a table QR:** the link carries the event and the table. The table is saved on the phone, can be changed ("Canviar taula"), and is preselected when ordering.
- **Event home:**
  - the event's name;
  - whether ordering is open or paused ("La barra està plena, torna-ho a provar en uns minuts");
  - the 18+ notice;
  - "Les meves comandes".
- **Menu:** by category, with photos where there are some, sold-out entries greyed out, and alcohol marked +18.
- **Product sheet:** variant, options, quantity, note.
- **Cart and checkout:**
  - **Handover:** "Recollir a la barra", or "Portar-m'ho" with the table preselected or a place typed in.
  - **Name:** an optional name ("Com et cridem?").
  - **Paying:**
    - "Pagar ara": Apple Pay and Google Pay buttons at the top, and a card form below on the same page. No redirect.
    - "Pagar quan m'ho portin": shown only within the unpaid limits.
  - **Before paying:**
    - the seller's identity;
    - the total with VAT;
    - "no hi ha dret de desistiment";
    - a link to the privacy notice.
  - **The order button** says that ordering means paying, for example "Demanar i pagar 7,50 €".
- **My order:**
  - the order number huge, and its status live: "Rebuda", then "Llesta, passa a recollir-la", "De camí", "Lliurada", or "Cancel·lada" with the reason;
  - what was ordered and the payment state;
  - "Cancel·lar" until the order is ready;
  - "Activa el so": a tap that unlocks sounds and keeps the screen on while you wait;
  - "Avisa'm": asks for push where the browser can do it (Android, or the app on the Home Screen), and hides it where it can't.
- **Pay page:** opened from a member's pay QR. It shows the amount and the same Apple Pay, Google Pay and card form.
- **Legal pages:** who sells (the association's name, NIF, address and contact), privacy, cookies (strictly necessary only).

## Ready board (web, public, full screen)
- The event's ready pickup numbers, large, in a grid. The newest one is highlighted with a chime.
- When one is collected, it leaves the board.
- Optionally, a line of numbers "en preparació".
- No login. It's opened by link on any spare screen.

## Quina player app (quina-musical's side, for reference)
quina-musical-f4 designs these screens, and comandes provides the API.
- The corner button for orders.
- The menu, cart and checkout, with the same rules as the customer app and the table remembered from the table QR.
- My orders.
- Push comes through quina's cloud, from comandes' webhooks.
