# Domain model

The things comandes keeps, their rules, and how orders move. Terms follow [GLOSSARY.md](../../GLOSSARY.md). Money is always an integer number of euro cents. Prices include VAT.

## Where each thing lives

| Scope | Stored in | Things |
|---|---|---|
| Across events | D1 | members, invitations, sessions, devices, events (registry), the catalog, API clients, webhook endpoints, the global audit log |
| One event | that event's Durable Object | managers, stations, the menu, stock items, collaborators, the venue map, assigned tables, customers, orders, payments, refunds, cash boxes, the event's audit log, the live event log, the webhook outbox |
| Files | R2 | product photos, exports, audit archives |

An event's Durable Object is the only writer for that event's data (ADR 0003). Every change it makes also appends an entry to the event log, with a sequence number (`seq`). That log is what the streams and the webhooks send out.

## Across events

**Member**
- `id`, `email`, `name`, `shortName` (the name shown on a shared device's name picker), and `kind` (`barrakudes` | `external`)
- `admin` (boolean), `status` (`active` | `disabled`)
- `pinHash`: optional; only managers need a PIN
- An external member can work only at the events their invitation names, unless an admin made the access permanent.

**Invitation**
- `email`, `invitedBy`, `eventIds[]` or `permanent`, `status` (`pending` | `accepted` | `revoked` | `expired`)
- Accepting it adds the email to the Access list (ADR 0005).
- It expires when its last event closes, unless it's permanent.

**Session**
- Belongs to a member on a device.
- Refresh tokens are stored hashed and rotate on every use.
- Lifetime: about 30 days, renewed when the app is used.

**Device**
- `kind` is `personal` or `shared`.
- A personal device belongs to its member's session.
- A shared device is enrolled by any member, on their own signed-in device, for one event and one station, and expires when that event closes. It can be revoked at any time: by a manager from another device, or on the device itself with a manager's PIN («Sortir del mode tauleta»).
- It can hold its own push token, from Apple (APNs) or Google (FCM) (ADR 0016).

**Event** (the registry entry; its contents live in its Durable Object)
- `id`, `slug` (used in links), `name`, planned dates
- `status`: `draft` | `open` | `closed`
- `venueAddress`: needed to create the event's Stripe Terminal Location
- `onlinePaymentProvider`: who takes payments on customers' phones, `stripe`, `paycomet` or `redsys`, a manager's choice. Without one, the event's provider is Redsys where Redsys is set up, else Stripe (ADR 0015, 0017). See Rules › Paying on the customer's phone.
- Copying from an earlier event copies its menu, stations, venue map and collaborators.

**Catalog**
- **Category:** `name`, sort order, an optional `tone` (its colour family: `drink`, `beer`, `mix`, `food` or `card`, the theme's `--cat-*` tokens) and an optional `icon`. The starter icons are the hand-drawn drink-token icons in `design/icons/`.
  - The Quina's menu has three: «Begudes» (the old «Refrescs», with the glass icon), «Menjar» and «Cartrons». The beers, the combinats and the shots were merged into «Begudes».
  - Saving a category brings each menu's copy of it in line (name, order, tone, icon) at every event that isn't closed. It isn't streamed: the apps read categories with the menu. A menu only lists the categories its entries use, so a category nothing uses never shows as an empty pill.
- **Tokens** (big parties) are ordinary products, e.g. "Fitxa cervesa". Selling them uses the normal order, payment, cash-box and report flow. The swap at the bar isn't recorded in comandes; Barrakudes' Fitxes app keeps tracking the tokens themselves with its NFC scans and counts.
- **Product:**
  - `name`, `description`, `categoryId`, `illustration`, `lineName`
  - `tone` (optional): its card's own colour family, when not its category's, so Birra keeps beer's butter and Combinat mix's lilac inside «Begudes». Apps colour a card with the entry's `tone`, else its category's. On screen in the editor: «Color», with «Com la categoria» for none.
  - `alcohol` (boolean), `defaultVatRate` (default 10%), `customerVisible` (the default for its new menu entries; `false`: members only, below)
  - `archived`
  - purchase-price history: `amount`, `from`, `setBy`. The current purchase price is the latest entry.
- **Variant:** `name` and `defaultPrice`, at least one per product, and an optional `lineName`. A product with only one variant doesn't show it.
- **Option group:** `name`, `min`, `max` (null means unlimited), plus its **options**, each with a `name`, a `defaultPriceDelta` and an optional `lineName`.
- **Members only** (ADR 0019): a product, a variant or an option with `customerVisible: false` is sold by members and never seen or ordered by customers, such as the Quina's «Vermut». A product's flag is its entries' default, and each entry keeps its own (the event's). A variant's or an option's is the catalog's, set in the catalog editor, and flows to the menus; it's sent only when `false`.
  - What customers read (the menu, the public stream) is `customerMenuEntry` in `packages/domain`: no members-only variant or option, and no combination or suggestion naming one. An entry left unable to make a pick (no variant, or a group with fewer options than its `min`) is left out whole, as a members-only entry is.
  - A customer's order naming one fails as if it didn't exist: `unknownVariant` or `unknownOption`; a members-only entry, `unavailable`. Members order all of it, marked «Només membres» (a crossed-out eye on tiles and chips).
- The catalog holds the default prices. The prices actually charged come from each event's menu entries.
- **Illustrations** (SVG, PNG or WebP, stored in R2). Each level can carry its own:
  - the product;
  - each variant;
  - each option;
  - **combination illustrations**: a variant and/or a set of options, plus the illustration and an optional line name, e.g. Combinat · Ginebra + Tònica → the gin tonic, «Gintònic» / «Gintònics». Their order is the default suggestions' order.
- **Which illustration shows:** the most specific match wins:
  1. a combination whose variant and options are all among those picked (the one matching the most picks wins);
  2. then an option picked, in the option groups' order;
  3. then the variant;
  4. then the product;
  5. then a neutral placeholder.

  `packages/domain` has the rule, so every app picks the same one. The product sheet updates the illustration as choices change. Each order line keeps the illustration it showed.
- **Line names** (ADR 0011): what one of a pick is called on orders, with its plural, as `{ one, other }` (CLDR's plural categories; Catalan counts of 1 to 99 use only these two). «Estrella» / «Estrelles», «Gintònic», «Bikini de pernil». On screen in the editor: «Nom a la comanda».
  - A product may have one, and so may a variant, an option and a combination. A menu entry copies them from its product, like the illustrations.
  - **Which name a pick gets:** the most specific one, in the illustrations' order, each looked for on its own: a named combination whose variant and options are all picked (the one matching the most picks wins), then a picked option with a name (in the groups' order), then the variant's, then the product's. A pick with nothing named is called by the product's name, with no plural of its own.
  - **Other picks:** the variant and the options the name doesn't say, in the menu's order, still show beside it: «Combinat de rom» · «Fanta de taronja».
  - **Counting:** «Estrella» for one, «2 Estrelles» for more. A name whose `other` equals its `one` has no plural of its own and reads «2 × Patates xips».
  - No plurals are guessed in data. The editor prefills one with the regular Catalan rules (`suggestPlural`), and the manager checks it.
  - `packages/domain/src/line-name.ts` has the rule (`resolveLineName`, `orderLineName`, `countedLineName`), so a cart line and its order line always agree.

**API client**
- `name`, `publishableKey`, `secretKeyHash`, `allowedOrigins[]` (for CORS)
- `scopes`: e.g. the menu entries a secret key may change
- `webhookEndpoints[]`: URL, a signing secret, the event types it wants

## One event

**Manager**
- `memberId`, `grantedBy`, `at`.
- Managers can be granted and removed at any time, by an admin or by another manager of the event.

**Station**
- `name`, e.g. "Barra".
- `prepares` (true by default). A station that prepares nothing, such as «Cartrons», starts its tickets ready for every handover, has no bar queue, and never makes an on-the-spot sale wait. Its lines are handed out wherever the order is collected: every preparing station's shelf lists them with the order, and the first handover clears them everywhere.
- It has a cash box, used for cash taken on the station's shared devices.

**Menu entry**
- `productId`, `stationId`, `categoryId` (defaults to the product's), sort order, `customerVisible`
- `prices`: the price for each variant, and the price change for each option. Copied from the catalog when the entry is created, then edited per event. Every price change records who made it and when.
- `priceLabel` (optional): a short text set with the price, saying why it costs this now, such as «Des de la Quina 3» (ADR 0013). Trimmed, 1 to 40 characters, plain text with no meaning to comandes. Shown as is next to the price; each line sold at it keeps it. Event-owned, like the prices: a catalog save never touches it.
  - Set by whoever may change the prices (a secret key with the `prices` scope field, or a manager), with `null` to take it off.
  - A PATCH with prices, availability and the label is one change, sent as one `menu.entry_updated`, so nobody sees a new price with an old label.
- `vatRate`: copied from the product, can be changed
- `alcohol`: copied from the product
- `availability`: `available` | `soldOut` | `limited` (with `remaining`) | `unavailable` (with an optional short reason such as «Durant la quina», and an optional `audience`)
  - `unavailable` means "not on sale right now" and is never shown as «Esgotat».
  - **Off sale to customers only** (`audience: 'customers'`): customers can't order it, and see it unavailable with its reason, as any unavailable entry; members sell it as if it were available. Its stock rules don't change: it has no count of its own, and a member's order changes nothing about it. Without an audience, it's off sale to everyone.
    - At pricing, a customer's line for it fails with `unavailable` and the reason; a member's goes on. `availabilityFor(availability, channel)` in `packages/domain` gives what each channel sees.
    - The member app shows it on sale with a quiet «Clients: Durant la quina». Managers set it in «Disponibilitat» › «Aturar la venda» › «Només per a clients», next to «No disponible».
    - `{ kind: 'available' }` puts it back on sale to everyone.
  - quina's cloud sets the card entries off sale to customers only from a round's Intro until its win («Durant la quina»), in the same PATCH as their prices and price label: the players can't buy a card mid-round, and members sell them at any moment.
- `soldOutOptions[]`: options sold out by hand
- **Stock links:** a variant or an option may be linked to one of the event's stock items, with a quantity per unit (1 by default). «Estoc» sets an item's links as a whole; the menu editor sets one at a time. See Rules › Stock items.
- **Suggestions:** up to 4 whole picks the product sheet offers as one-tap chips («Suggeriments»), best first (`suggestCombinations` in `packages/domain`):
  1. the picks ordered most tonight, by units, each in at least 3 placed orders that weren't cancelled;
  2. then the catalog's combinations, in their order.
  - A suggestion is a whole pick: every option on sale, every group's min and max met, and two choices or more (a Xarrup's single flavour isn't one).
  - Its label is the combination's line name (its singular), or the picks' names: «Ron + Coca-Cola».
  - The room counts the picks in memory and works the suggestions out when the menu is read. Nothing is stored for them, and a change to them alone is never streamed or sent as a webhook. Orders never refer to them.
- What an outside app may change (quina's cloud: the price and availability of the card entries) is set by that client's scopes.
- **What flows from the catalog.** The catalog owns what a product *is*, and the event owns what it does with it. Saving a product brings its entry at every event that isn't closed in line, keeping the entry's id. Each entry that changes goes out as `menu.entry_updated`. The same product saved again changes nothing.
  - **Flows:** the name, description, illustration, line name and tone. Each variant's and option's name, illustration, line name and members-only flag, by id. Each option group's name and its `min` and `max`. The combinations, with their ids, order, illustrations and line names, less any that name a variant or option the entry hasn't got. Suggestions follow from them.
  - **Stays the event's:** prices, availability, sold-out options, stock links, station, category, sort order, `customerVisible`, `vatRate`, `alcohol`, `allowNotes` and the price label.
  - **At a draft event** the structure follows fully, since nobody can order yet. New variants and options join at the catalog's default prices, removed ones leave, and the order is the catalog's.
  - **At an open event**, where a cart may hold any pick, only what can't break a pick already made follows. New variants and options join at the catalog's default prices, and a new option group joins only if its `min` is 0. A group's `min` and `max` follow only to loosen. A removed variant, option or group, a new group that needs a pick, and a tightened group wait until the entry is added again. Until then they stay on sale as they were, and a manager sells them out if needed.
  - **A closed event** is left as it was.

**Stock item**
- One physical thing counted for the event, such as the Nestea cans: `name`, `remaining` (absent: not counted), `initial` (the first count it was given), and a `version` for `If-Match`.
- The same can is sold two ways, as Refresc · Nestea and as the Nestea in a Combinat, so both are linked to one stock item and take from one count.
- Managers add items and start or stop counting them in «Estoc». During an open event any event member may correct an existing count by typing a number or tapping ±, including on a shared tablet after picking their name.
- A new one starts from what it counts, picked from the menu (its variants and options), and is named after the pick (the name they share, else the first one's), which a manager can change. The item and its links are made in one step.
- Copying an event copies its stock items, starting again from their first count.

**Collaborator**
- Someone who helps make the event happen without being a member: `name` (unique in the event, case and accents aside), `kind` (`dj` | `band` | `crew` | `townHall` | `other`; on screen «DJ», «Grup», «Muntatge», «Ajuntament», «Altres»), an optional `allowance` (free drinks, in units), an optional `note`, and a `version`.
- What each was given (`used`) is never stored: it's counted from the orders whenever it's shown (`collaboratorUsage` in `packages/domain`), so a give-away writes nothing besides its order.
- Any member can add one with a name and a kind (the charge sheet's «Nou»). An allowance, a change and removing one need a manager. One who was given something can't be removed, so the report keeps them.
- Copying an event copies its collaborators with their allowances, under new ids, and nothing given yet.

**Venue map**
- One document per event, with a `version`, made of:
  - **tables:** `id`, `label` (short free text, unique in the event), shape (`round` | `rect`), position, size, rotation, `areaId`
    - A table's `id` is a short code: 5 lowercase Crockford base32 characters (no i, l, o or u), e.g. `k7m2q`.
    - It's unique within the event and **kept when the map is copied to another event**. So a QR printed once (on a table, or on a corn-seed bowl) keeps working at the rehearsal, next year, and any event that copies the map.
    - Labels can change; ids never do.
  - **landmarks:** `label`, position, an optional size, an optional icon
    - Without a size, a landmark is a label at its point. With `width` and `height` (both or neither), it's a band of that size centred on its point, such as the stage along one side of the venue.
    - The icon is `bar`, `stage`, `prizes`, `entrance` or `wc` (also read in Catalan: `barra`, `escenari`, `premis`, `entrada`, `lavabos`); anything else shows a pin. The apps draw it at both ends of the band, or on both sides of the label.
  - **areas:** `label`, rectangle
- **Assigned tables:** pairs of member and table, changeable at any time.

**Customer**
- An anonymous identity for one phone at one event.
- It's created when the phone places its first order or asks for one.
- The phone keeps a **customer token** (128 bits or more, stored hashed). It's the capability to see that customer's orders and act on them.
- `blocked`: a manager can block a customer who's pranking.

## Orders

**Order**

Who placed it:
- `id` (`ord_…`), `number` (null for "on the spot")
- `channel`: `customer` | `member`
- `apiClientId`: the app it came through
- `customerId`, `customerName` (optional, the name to call out)
- the placing member and device, when a member placed it

Handover:
- `kind`: `pickup` | `delivery` | `onTheSpot`
- the destination, for a delivery: a `tableId` (from a table QR, or picked from the event's tables), or a free-text `place`. The order also keeps the table's label as it was when placed.
- a pickup may have a destination too, the same way: where the customer will be, so a member can bring it if they don't come (ADR 0014). It's optional.
- `fromPickup` (`memberId`, `at`), on a delivery that was a pickup a member brought instead (ADR 0014).
- `paymentChoice`: `payNow` | `atHandover` (customer orders only)
- `handoverPayment` (optional, with `atHandover`): how the customer says they'll pay, `card`, or `cash` with the note they'll use (`cashCents`). A hint for the member who goes: they can pay any way in the end. Said while ordering or later, changed or taken back until the order closes.
- `hold` (`at`, `memberId?`, `collector?`, `remindedAt?`): it waits for its money before anyone prepares it (ADR 0018). `releasedAt`: when its last hold ended. See Rules › Collecting before preparing.

Progress:
- `status`: see below
- `taken` (`memberId`, `at`): a copy of its lines' latest `taken` among those still to hand over, for older readers (ADR 0012). Absent when nobody carries anything.
- `cancelReason` and `rejectReason`: shown to the customer
- timestamps: `placedAt`, `readyAt` (everything still to hand over is ready), `handedOverAt` (its last part), `closedAt`
- `autoClosed`: set when the event's closing closed it
- `version`, for optimistic concurrency

**Order line**
- `menuEntryId` and `quantity`
- A snapshot taken at placing, which never changes afterwards: product name, variant name, the options picked with their price changes, the `lineName` and `otherPicks` the pick resolved to, `unitPrice`, `vatRate`, `alcohol`, `stationId`
- Lines placed before line names get theirs when read: the product's name, with the variant and options as other picks.
- `note`: optional; only when the entry allows notes
- `giveAway`: optional, with who gave it and a `reason`, which answers «A qui?»:
  - `collaborator`, with the `collaboratorId` and their name as it was then (`collaboratorName`);
  - `member`: a member's own drink, optionally naming whose (`recipientMemberId`);
  - `customer`: a compensation (a mistake, a wait);
  - `other`, with a note;
  - and the earlier `prize` and `invitation` («Cortesia»), still accepted.

  An optional note goes with any of them.
- `removed`: optional, with a `reason` (`idCheckFailed` | `cancelled` | `other`), who removed it, and when. A removed line counts for nothing and gives its stock back.
- Its progress (ADR 0010, ADR 0012): `readyAt` (its station marked it ready), `taken` (the member bringing it, and since when: "I'm taking these", which shows the customer it's on its way) and `handedOver` (by whom, on which device, and when). Where a line stands (`lineStage`) is `preparing`, `ready`, `taken` or `handedOver`.
- A **custom amount** is a line with no menu entry: a `description` and an `amount`, at the event's default VAT rate, and no stock effect.
- Its progress (ADR 0010):
  - `readyAt`: when its station marked it ready. A station that prepares nothing marks it at placing; a custom amount is always ready.
  - `handedOver`: when it was handed over, by which member and on which device.
  - A line can be handed over as the order is placed («from the tray»): it never reaches a station's queue.
  - Lines of an order handed over whole before ADR 0010 have no mark: every line of a `handedOver` order counts as handed over.

**Station ticket**
- The order's lines for one station that aren't handed over yet. A part handed over leaves it.
- It's ready when all its lines are. A station can mark the whole ticket ready, or only some of its lines (the drinks first, the bikini later).
- The order is ready when all its tickets are.

**Payment**
- `method`: `customerPhone` | `tapToPay` | `externalTerminal` | `cash`
- `provider`, on a `customerPhone` payment: `stripe`, `paycomet` or `redsys` (ADR 0015, 0017). Absent means Stripe, as on every payment made before PAYCOMET.
- `amount`, `status` (`pending` | `succeeded` | `failed` | `cancelled`)
- `idempotencyKey`, the member and device that took it
- Stripe payments also record the PaymentIntent id. A Tap to Pay payment records whether it was taken in the member app or in Stripe's Terminal app.
- PAYCOMET payments also record PAYCOMET's reference for them (`paycometOrder`, new for every try, so a manager can find it in PAYCOMET's panel) and the authorization code its refunds need.
- Redsys payments also record Redsys's order number for them (`redsysOrder`, new for every try, so a manager can find it in Redsys's admin module).
- Cash payments also record `tendered`, `change` and the `cashBoxId`.
- **Pay QR:** a member can show a QR so the customer pays on their own phone. Its link holds a **pay token**: random, stored hashed, and valid only for paying what that one order still owes. It doesn't give access to anything else.

**Refund**
- `paymentId`, `amount`, the lines it covers, `reason`
- the member who did it, and the approver when a PIN was needed
- `route`: `stripe`, `paycomet`, `redsys`, `cashBox` or `externalTerminal`. A payment goes back the way it came, a phone payment through its own provider (`refundRouteFor`).
- the Stripe refund id, the bank's refund, or the cash box the cash came out of
- `status`

**What an order owes, and its payment state**
- `due` = the sum of its lines, leaving out removed lines and give-aways.
- `paid` = succeeded payments minus succeeded refunds.
- Payment state:
  - `nothingDue` when due = 0;
  - otherwise `unpaid` (paid = 0), `partlyPaid` (0 < paid < due) or `paid` (paid ≥ due);
  - plus `refunded` when refunds exist.
- Paying more than is due is refused, except for the cash tendered above the price, which comes back as change.

### Order states

```mermaid
stateDiagram-v2
  [*] --> awaitingPayment: customer, pay now
  [*] --> placed: customer pays at handover, or a member orders
  [*] --> handedOver: on the spot, nothing to prepare
  awaitingPayment --> placed: payment succeeded, or the customer will pay at handover instead
  awaitingPayment --> expired: no payment within 15 min
  placed --> ready: everything still to hand over is ready
  ready --> placed: a station undoes "ready"
  placed --> handedOver: its last part is handed over
  ready --> handedOver: its last part is collected, delivered, or charged at the table
  placed --> placed: a pickup brought instead becomes a delivery
  ready --> ready: a pickup brought instead becomes a delivery
  placed --> cancelled: customer (before ready), member, or bar rejection
  ready --> cancelled: manager only
  placed --> cancelled: every line removed
  ready --> cancelled: every line removed
  handedOver --> [*]
  cancelled --> [*]
  expired --> [*]
```

- **`awaitingPayment`** exists only for customer orders paid now.
  - The order holds its stock but has no number yet, and members don't see it.
  - Once the payment succeeds, it becomes `placed` and gets its number.
  - The customer can give up paying now («Pagar quan me la portin»): it becomes `placed`, unpaid, with `paymentChoice` `atHandover`, under the same rules as a new one. A try still open at the bank is cancelled here; if its money arrives all the same it counts, and what's beyond what the order owes goes back (`overpaid`).
- **In parts** (ADR 0010):
  - A member hands over exactly the lines they carry: by default what's ready, or any line still to hand over (the bar gave it to them straight away).
  - The order stays placed or ready, holding its number, until every line still on it is handed over. Then it's `handedOver`, and `handedOverAt` is the time of its last part.
  - Its status follows from its lines: `ready` once everything still to hand over is ready, `placed` otherwise.
  - A member can take a delivery («M'ho emporto») as soon as part of it is ready. Taking marks the lines that are ready and that nobody carries (ADR 0012). A line that gets ready after the member left isn't on its way until it's taken too: taking again adds it.
  - Handing over clears the handing member's marks on the lines they didn't hand over: they brought what they carried, and the rest is to bring again. Other members' marks stay.
  - Members can also hand over lines as the order is placed, whatever its handover kind: from the tray at a table. The rest is prepared and handed over later.
- **Handover per kind:**
  - **On the spot** orders are handed over to the member who took them, with no number and never on the ready board.
    - Lines that no station prepares (tokens, say), or that the placing device's station prepares (a «Venda» at the bar, from its tablet or from a member's own phone working there), are done at once.
    - If every line is done at once, the order is created handed over.
    - Otherwise the order is `placed` and its other stations' tickets show in their queues as «Ara · Ho espera en <member>». When the last of them is ready, the order is handed over by itself, because the member is waiting at the bar, and their phone gets the ready push.
  - **Pickup:** the station taps "Collected", for the part that's ready there. A pickup can be collected in parts.
    - **Brought instead** (ADR 0014): any member can turn an open pickup (placed or ready) into a delivery («Portar-la»): straight away, or after it waited ready. It goes to the pickup's own destination, or to a table or place the member gives (which replaces it); with neither it's refused. It keeps its number, payment choice, lines and marks, gets `fromPickup`, and leaves the ready board. The member can take what's ready in the same step. Bringing one already brought changes nothing.
    - **Waiting:** a pickup with something ready to collect for 5 minutes or more (`PICKUP_WAIT_BEFORE_BRINGING_MS`, from its first part ready) is waiting. The member app lists those with a destination under «Ningú l'ha vinguda a buscar», with «Portar-la».
  - **Delivery:** the member taps "Delivered" for what they carry.
    - A payment that settles a delivery whose every line left is ready and carried by a member marks it delivered by itself.
    - It never does while a line is carried by nobody: one that got ready after the take, or one the member didn't hand over. The member app hands over what the member carries first, then charges.
- **Changing where it goes** («Canviar destí»): any member can send an open pickup or delivery to another table or place, or make it a pickup. It keeps its number, lines and payments. What a member had taken waits at the bar again when it becomes a pickup. Not for an order on the spot.
- **Taken** isn't a state. It's an optional mark on each ready line of a delivery (ADR 0012), for the customer's "on its way" and so other members know someone has it.
  - When everything ready is carried by others, taking moves it to you, so a member who left without the order can't strand it.
  - Undoing ready clears it from the lines no longer ready.
- **Cancelling:**
  - The customer can cancel until the order is ready, and only while nothing is handed over yet.
  - Any member can cancel an unpaid order before it's ready.
  - Cancelling a paid order, one that's already ready, or one with a part already handed over, needs a manager, and a paid order is refunded. Only the stock of lines not handed over goes back.
  - A line already handed over can't be removed. A manager refunds it instead.
  - A **rejection** is a cancellation by the bar, with a reason the customer sees.
- **When the event closes,** every order still placed or ready is closed as handed over, with `autoClosed` set. Unpaid ones are listed as such in the report.

## Rules

### Order numbers
- Each event has a counter that goes round from 1 to 99.
- The next number is the first one after the last issued that no open order holds. An order is open while it's awaiting payment, placed or ready.
- If all 99 are held, numbering carries on from 100.
- On-the-spot orders get no number. An order paid now gets its number once the payment succeeds.

### Stock
- A limited entry's `remaining` goes down when an order is created, including while it awaits payment.
- It goes back up when the order is cancelled or expires, or when a line is removed.
- At 0, the entry becomes `soldOut` by itself.
- Asking for more than `remaining` fails with `soldOut`, and says how many are left.
- When an entry reaches 5 left, and again when it sells out, a push goes to the event's managers.

### Stock items
- Placing an order takes, from each stock item, what its lines' variants and options are linked to × their quantity, in the same step as the order, all or nothing. It includes orders awaiting payment.
- Not enough left: the order is refused with `soldOut` (a variant's item, with `variantId`) or `optionSoldOut` (an option's), saying how many more can be ordered.
- Each line keeps what it took. A cancelled or expired order, or a removed line, gives back exactly that, even if the links changed since. An item that isn't counted (no `remaining`) limits nothing and takes nothing.
- Shown: a linked variant or option whose item can't cover one more is sold out (`soldOut`, cause `stock`); with 5 or fewer left it shows «Queden N» (`remaining`). An option sold out by hand stays so (cause `manual`). An entry with no whole pick left on sale shows «Esgotat».
- An item's links can be set as a whole, in the same step as the item is made or later (`links`): each variant or option listed takes from it with its quantity (one linked to another item moves), and each one it had that isn't listed is unlinked. Every entry whose links change goes out once as `menu.entry_updated` (already showing a count set in the same change), with its links before and after in the audit. Links don't depend on the count, so a sale since doesn't refuse them; a name or a count still needs `If-Match`.
- The entry-level `limited` count still works for the simple cases (a product counted on its own).
- Customers see an entry change (`menu.entry_updated`) only when what it shows changes: sold out, back on sale, or its «Queden N». Members see every count.

### Prices
- The server always computes the price.
- A customer app sends the total it showed as `expectedTotal`. If the price changed in the meantime, the order is refused with `priceChanged` and the new total.
- A line may also send the price label it showed (`expectedPriceLabel`, `null` for none). If the entry's label is different now, the order is refused with `priceChanged` too, and `lines` gives each such line's label and unit price now. The total alone can't tell: the special card's label can change while its price stays 5 €. A customer app's cart takes the new price and label in place, highlighted for a moment (ADR 0013).
- Reports group sales by product and price label; the per-line CSV has the label in its last column, «Etiqueta del preu». Live metrics' top entries stay one row per product.
- Lines keep their snapshot, so later price changes never alter an order. Nor does renaming: each line keeps the line name it was placed with.

### Collecting before preparing (ADR 0018)
- A customer may order anything and pay at handover. Whether it's prepared before it's paid is the members' call.
- An order **on hold** stays `placed`, with its number and its stock, but it's in no station's queue, count or shelf. It ends when:
  - it's paid in full, by any method, including on the customer's phone;
  - a member lets it through («Preparar igualment»);
  - what it still owed is removed or given away;
  - it's cancelled, rejected, or everything on it got ready anyway.
- It never expires by itself.
- **The event's `payFirst`** decides which start on hold: `never`, `above` (the default, `aboveCents` €50) or `always`. With `above`, what the customer's other open orders owe counts too. An order with nothing to prepare (only bingo cards) is never on hold, nor is a member's.
- **The event's `askCashAmount`** says where a customer paying cash is asked what they'll hand over (`HandoverPayment.cashCents`): `always` (before ordering too, the default), `afterOrdering` (only on the order's page, until it's paid) or `never`. A hint for the customer apps; the API takes `cashCents` whatever it says.
- **Any member can hold** («Cobrar abans») a placed order that still owes and has something to prepare, except one on the spot, and let one through.
- **Who goes** («Hi vaig», `collector`) counts for 5 minutes (`COLLECTOR_LAPSE_MS`). With nobody going 4 minutes after it was held (`HOLD_REMINDER_MS`), or once who was going should have been there, the whole floor is told again, once.
- **Released, it queues from then** (`releasedAt`, `queuedSince`), and its ticket says when the customer ordered.

### Customer limits
- **A ceiling, not a limit:** at most 10 open unpaid orders per customer, of €1,000 in all (`UNPAID_ORDER_CEILING`), against a script or a prank. The same at every event. Orders paid now don't count.
- Order creation is rate-limited mainly **per customer token**. The per-IP ceiling is kept high, because hundreds of phones on mobile carriers in one square share a few public IPv4 addresses (carrier-grade NAT). A tight per-IP limit would refuse real customers during the doors rush and the Descans.
- **Pausing:** while customer ordering is paused, new customer orders are refused with `orderingPaused`. Member orders are still accepted.
- **Blocking:** a blocked customer's new orders are refused.

### Alcohol
- Customer apps show the 18+ notice on any menu entry with the alcohol flag.
- When a member hands over an order with alcohol, the member app shows "Demana el DNI".
- If the ID check fails, the handing-over member removes the alcohol lines with the reason `idCheckFailed`, without a manager's PIN. That's only the lines being handed over. Lines already handed over stay.
  - If those lines were paid, comandes refunds them by the method they were paid with:
    - a card payment is refunded through its provider: Stripe for Tap to Pay, Stripe, PAYCOMET or Redsys for a payment on the customer's phone;
    - a cash payment is refunded from the member's cash box;
    - an external-terminal payment shows "refund it on the terminal", and the refund is recorded.

### Paying on the customer's phone (ADR 0015, 0017)
- **Three providers.** Stripe takes the payment in the app's own page (Stripe.js). Banco Sabadell's two TPV Virtual gateways take it on their own page and send the customer back: Redsys (card and Bizum; the bank offers no Apple Pay or Google Pay, 18 Dec), reached through comandes' own page that posts its signed form; and PAYCOMET (card, Apple Pay, Google Pay, Bizum).
- **One per event, Redsys by default.** A manager switches the event's `onlinePaymentProvider`, and the next «Pagar ara» uses it, with no reload. Without a choice the event is on Redsys wherever Redsys is set up and its key works, and on Stripe otherwise (`onlineProviderFor`). A choice stays. Only providers set up in the environment can be chosen (`featureDisabled` otherwise).
- **What clients see.** `PublicEvent.redsys` or `PublicEvent.paycomet` is present while that bank is the event's provider and set up, never both. `stripe` is present whenever Stripe is set up, for clients that stay on it and for the fallback. With `redsys` or `paycomet`, a client pays on that bank's page; with only `stripe`, with Stripe.js; with none, it offers only paying at handover.
- **The client chooses per order** (`paymentProvider`, default `stripe`), so an API client stays on Stripe until it asks for a bank's page, whatever the event's provider.
- **The fallback is a refusal.** A request for a bank's page while the event is on another provider (`switched`), or while that bank can't start a payment (`unavailable`), gets `paymentProviderChanged`, and nothing is created. The app pays that order with Stripe on the spot. Stripe is always the fallback.
- **Only the customer's phone.** Tap to Pay and Stripe's Terminal app stay on Stripe. Cash and the external card terminal never used a provider.
- **The minimum** is `ONLINE_MINIMUM_CENTS` (0,50 €) with any provider. `STRIPE_MINIMUM_CENTS` (the same 0,50 €) stays for Tap to Pay. Below it, `amountTooLow`: offer paying at handover.
- **The bank's notification is the source of truth.** It's a signed form POST. Coming back from the bank's page with `payment=ok` only means the customer finished there, so apps say «Confirmant el pagament…» until the payment is recorded. Redsys's return carries the same signed fields when the bank sends them, and they count as an early copy.
- **A notification that never comes:** the room asks the bank about each pending try at about 30 s, 2, 5, 15 and 30 minutes. An unpaid order still expires at 15 minutes.
- **Each try is a new payment** with a new reference. Neither bank can cancel a try already started, so a new try supersedes the one before, which is cancelled here. A PAYCOMET try for the same amount may be handed out again; a Redsys one never is, since Redsys refuses an order number twice.
- **Money that arrives is never lost.** A success for a superseded try still counts toward the order. Whatever goes beyond what the order owes goes back through the bank with the reason `overpaid`: the second of two paid tries, or all of a payment made after its order expired or was cancelled (it owes 0 then). That's the same rule as two payments that raced past what was due.
- **Refunds** of a bank's payments go back through that bank, whole or in part, with the same retries as Stripe's. Neither bank has an idempotency key, so a refund is recorded as being tried before the first call, and the bank is asked before any retry: never refunded twice, never blind. A chargeback reported by PAYCOMET is logged for the managers.
- **The low-value exemption** (Redsys only, while the environment's `REDSYS_LOW_VALUE_EXEMPTION` is on): a card payment of 30 € or less on Redsys's page that doesn't keep the card asks the customer's bank to skip its check. The bank may still ask for it (after about 5 such payments or 100 € on a card, it does), on the same page. Keeping a card always gets the check. Fraud on a payment that skipped it is ours, not the card's bank's.
- **A kept card** (ADR 0020, Redsys only, while the environment's `REDSYS_SAVED_CARDS` is on: `PublicEvent.redsys.savedCards`):
  - **Keeping it:** a customer paying by card on Redsys's page may ask to keep it (`saveCard`, never ticked to start with). Redsys keeps the card. When that payment succeeds, its notification (or the return's signed fields) brings a reference, the expiry and, when the bank sends them, the brand and last four digits. The room keeps them for that **customer** (`saved_cards`), never for a pay QR.
  - **Paying with it:** a later payment by that customer at the event is one tap, over Redsys's REST service with the reference and the browser's 3-D Secure data. Up to 30 € it asks for the low-value exemption where the terminal allows it.
  - **When the bank wants its check:** the customer goes to Redsys's page with the reference, which shows no card form.
  - **When it's refused:** the bank's page is offered. A card the bank no longer knows, or an expired one, is forgotten.
  - **Forgetting it:** the customer can forget it at any moment, and it's dropped at Redsys too. Closing the event forgets every card.
  - **What it costs:** nothing beyond the bank's fees. A payment made with the exemption leaves fraud with us, not with the card's bank.
- **A card typed on our own page** (ADR 0021, Redsys only, while the environment's `REDSYS_CARD_FORM` is on: `PublicEvent.redsys.cardForm`): the fields are Redsys's frame, and the card's number never reaches comandes.
  - Up to 30 €, an unkept card asks for the low-value exemption where the terminal allows it. A card to keep always gets the bank's check.
  - When the bank wants its check, comandes sends the customer to the bank's screen and ends the payment with its answer: only in time (15 minutes at most), and if the order still owes it. An answer posted twice charges once.
  - A card that can't be paid this way goes on to Redsys's page as a new try. So does every card after too many refused ones (`TYPED_CARD_LIMITS`): five in an hour for a customer, or forty in ten minutes at the event, for the next ten. During that pause `redsys.cardForm` is off and no form is handed out.
- **A card comandes charges itself**, typed or kept: the payment is recorded first, then Redsys is asked, once per try.
  - **While nobody knows what became of it** (`Payment.confirming`) no other phone payment starts on that order: not a card, Bizum, Redsys's page or Stripe (`conflict`). The apps say «Confirmant el pagament…». Members may still take cash or a card at the bar; what's too much goes back.
  - **It's settled** by Redsys's answer, its notification, or its query: a charge Redsys hasn't finished after 75 seconds has failed. If the query can't say, the order is let go after 5 minutes, or 6 by the clock if the alarm is late. It's still asked about for 30 minutes, and a late success counts.
  - **The order meanwhile:** it doesn't expire until that's settled or the lock ends. Switched to pay at handover, it still waits for the charge. Cancelled, or closed with the event, nobody waits any more, and money that was taken goes back. A member can't cancel the payment itself.
  - **What the order owes changed** before it was charged: `amountChanged`, and nothing is charged.

### Collaborators' allowances
- A collaborator's `used` is the units of the give-away lines naming them, on orders placed, ready or handed over, without removed lines. A cancelled order gives them back.
- An allowance never refuses a give-away. The charge sheet shows «Queden N», and warns (with the warning haptic) when one goes past it. The report shows who went past.
- Live metrics and the report count give-aways by reason and by collaborator: units, and their value at the menu price they were ordered at (the value for managers and admins only). The sheet has a «Col·laboradors» tab, and the CSV a «Col·laborador» column.

### Cash boxes
- Each station has a box, and so does each member who takes cash on their own phone. The device picks the box:
  - a shared device uses its station's box;
  - a personal device uses its member's box.
- `float` is optional and set when the box is first used.
- `expected` = float + cash payments − cash refunds.
- When the event closes, a manager enters what each box holds (`counted`). The difference is recorded with an optional note.
- Moving cash between boxes isn't in v1. A box handed to the treasurer is simply counted.

### Who may do what
- **Any member at an open event (everyday work):**
  - place orders, including custom amounts and give-aways;
  - add a collaborator with a name and a kind;
  - mark tickets ready and undo it;
  - take and hand over orders, whole or in parts;
  - bring a pickup to the customer instead (it becomes a delivery);
  - change where an order goes;
  - put an unpaid order on hold, go to collect it, and let it through;
  - take payments;
  - correct counts for items already being counted during an open event;
  - remove alcohol lines when an ID check fails;
  - cancel an unpaid order before it's ready;
  - make their own device a station's shared device, while the event is a draft too.
- **Managers of the event:**
  - refunds, and cancelling paid or ready orders;
  - the menu, prices, availability and stock setup, plus counts outside service;
  - stations, the venue map and assigned tables;
  - collaborators' allowances, changes and removal;
  - pausing customer ordering and blocking customers;
  - the event's online provider («Pagaments en línia») and which orders are collected before they're prepared («Cobrar abans de preparar»), with the approval rules of the other settings;
  - cash counts;
  - opening and closing the event;
  - naming managers and inviting external members to the event;
  - reading the event's metrics with money figures.
- **Admins:** everything managers can do at every event, plus members, invitations to any event, the catalog, events, API clients and the audit log.
- **On a shared device:**
  - Actions are done in the name of the **acting member**, who is chosen with one tap.
  - Nobody may be acting. The device still reads its event, as nobody in particular (no admin, manager or member of its own: the station's box, no «mine»); a change asks who is acting first, and is refused without one.
  - The acting member is forgotten after five minutes without a touch (never while something is open), so a member who walked away doesn't keep acting.
  - A change made for someone else names them, not the acting member: a delivery the bar marks «De camí» is taken in its runner's name.
  - Taking the device out of tablet mode on the device itself is `device.revoke` on it, approved with a manager's PIN; that manager is recorded as who did it, identified by `pin`.
  - A manager action asks for a manager's 4-digit PIN. That gives a one-use approval, recorded as the approver.
  - Five wrong PINs lock that member's PIN until they log in again on their own phone.

### Audit
- Every action that changes something is appended to the audit log, as is every sign-in, every PIN failure and every denied request.
- Each entry records:
  - what happened: the action, the target, a minimal before and after, and the reason;
  - where: the device, the event and the request id;
  - who: the actor, plus the approver when there was one;
  - how they were identified: `session` (a personal device), `selected` (picked on a shared device, not verified) or `pin`.
- Entries are never changed or deleted.
- Members can see the entries made in their name with `selected`, so they notice if someone used their name.
- At close, the event's log is archived to R2.
- Tokens, PINs and codes are never logged.

### Records that stay
- Orders, lines, payments and refunds are never edited or deleted. Corrections are new records that point to the old ones (ADR 0008).
- Customer push subscriptions are deleted when the customer's orders close, or 24 h after the event closes.

## Event lifecycle

- **Draft:**
  - Prepare the menu, stations, venue map and managers.
  - Create the Stripe Terminal Location.
  - Copy the Sheets template.
- **Open:**
  - Everyday work and customer orders happen only now.
  - The sheet refreshes every 5 minutes.
- **Closing:**
  1. Leftover orders are closed.
  2. Pending orders paid now expire.
  3. Managers count the cash boxes.
  4. The final report goes out: the sheet, CSV, and the audit archive.
  5. Shared devices expire.
  6. Invitations for that event alone end.
- **Reopen:** a manager can reopen a closed event to fix a mistake. That's audited.

## Notifications

| What happens | Members (push / live socket) | Customer app (Web Push + stream) | Webhooks |
|---|---|---|---|
| Order placed | sound in the bar view of its stations | — | `order.placed` |
| Placed on hold, or held by a member (ADR 0018) | who'd bring it: «Cobra la 23 a la taula B3», with the amount and how they'll pay; nobody when a pickup doesn't say where | held by a member: «Ara passem a cobrar-te», or «Paga-la i la preparem» | `order.placed` (`held`), `order.updated` (`order.held`) |
| On hold with nobody going for 4 minutes | the whole floor, once: «Ningú ha cobrat la 23…» | — | — |
| Let through, or paid | sound in the bar view of its stations, as a new order | stream | `order.updated` (`order.released`) |
| How they'll pay changed | live | stream | `order.updated` (`order.handover_payment_changed`) |
| Order ready | delivery: its table's assigned members, or everyone if none | "ready" (pickup: come and collect) | `order.ready` |
| Taken ("on its way"), for each part taken | other members see it taken | "on its way" | `order.taken` |
| A pickup brought instead (ADR 0014) | its table's other members, while something ready is carried by nobody («La 23 va a la taula B3») | «Te la portem a la taula B3», or «No t'hem vist: …» when it had waited ready; ready board: its number leaves | `order.updated` (`change.type` `order.handover_changed`) |
| Part ready (the rest still prepared) | delivery: its table's assigned members, naming the part by its line names («Llest: 2 Estrelles») | "part ready", named the same (pickup: come and collect) | `order.updated` |
| Part handed over (the rest still to come) | — | stream | `order.updated` |
| Handed over (the last part) | — | — | `order.handed_over` |
| Cancelled or rejected | — | with the reason | `order.cancelled` |
| Payment state changes | — | — | `order.payment_updated` |
| Last 5 left, or sold out | the event's managers | menu stream | `menu.entry_updated` |
| Price or availability changed | — | menu stream | `menu.entry_updated` |

## Not in v1, but kept possible
- **Warehouse:**
  - stock items across events, linked to products (each event's own stock items are in v1);
  - locations;
  - an append-only movement ledger (receipts, returns to supplier, waste, transfers, count adjustments);
  - opening, closing and ad-hoc counts with photos;
  - supplier documents with attachments;
  - assets kept apart.

  The purchase-price history on products is the first piece.
- **Invoices:** Verifactu-compliant simplified invoices (ADR 0008).
- **Bizum in person** (PAYCOMET's request-to-pay), tips, combos, and moving cash between boxes. Bizum on the customer's phone is on the bank's page.
- **Our own Apple Pay and Google Pay buttons**, with a provider that allows them on our page at a low fee (Sabadell doesn't, 18 Dec: docs/plan.md › Later). Redsys's per-payment links (PayGold).
- **Kept cards across events**, which needs customers who are more than one phone at one event.
- **Recording token swaps at the bar**, by a tap per type or by scanning the token's NFC tag, linked with Fitxes' scan log. The report would then show tokens sold against tokens swapped for each type. For now, tokens are only sold (see Catalog).
