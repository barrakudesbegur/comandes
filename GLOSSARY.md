# comandes

comandes takes and tracks orders and payments at Barrakudes' events. Customers order from their phones, and members take orders, prepare them, hand them over and charge for them. The same app is reused from one event to the next.

## Language

### Events and people

**Event**:
One occasion where Barrakudes sells, such as the Quina Musical night. Each event has its own menu, venue map and orders. It's prepared in advance, then opened, and only while it's open can everyday work and customer orders happen.
_Avoid_: Edition, party, session

**Member**:
A person who can log in to comandes: someone with an @barrakudesbegur.org account, or an external member. Any member can do the everyday work at an open event. Serving tables, working the bar or organizing is something a member is doing, not a kind of member.
_Avoid_: Volunteer, staff, waiter, bartender, organizer, user, employee

**External member**:
A member without an @barrakudesbegur.org account, invited by a member allowed to invite people, for the events named in the invitation.
_Avoid_: Guest, outsider, external user

**Review account**:
The one external member that app store reviewers sign in as, with a username and a password, invited only to the demo event.
_Avoid_: Demo user, test account, Apple account

**Demo event**:
An event kept open for app store reviewers, with a sample menu and nobody working at it. No customer can order there.
_Avoid_: Test event, sandbox

**Collaborator**:
Someone who helps make one event happen without being a member, such as the DJ, a band, the stage crew or the town hall. Managers keep the event's list, each with a kind and an optional allowance. A collaborator can't log in: a give-away can only name one. Unlike an external member, a collaborator never uses comandes.
_Avoid_: Guest, artist, supplier, partner, volunteer, staff, external member

**Allowance**:
How many free drinks (units) a collaborator may have at an event. What they were given is counted from the orders. Going past it warns, but never refuses.
_Avoid_: Quota, budget, limit, tab

**Everyday work**:
What any member can do at an open event without a role: take orders, prepare them, hand them over, charge, take cash, give products away, and charge a custom amount.
_Avoid_: Basic permissions, staff access

**Role**:
Extra things a member may do beyond the everyday work. There are two roles: manager and admin. A member can hold both.
_Avoid_: Job, position, permission set

**Manager**:
A member who, at one event, can also refund, cancel a paid order, change the menu, its prices and stock, close cash counts and name other managers. An event can have several managers, and they can change during the event.
_Avoid_: Responsable, supervisor, organizer

**Admin**:
A member who manages what spans events: members, invitations, the catalog, events and the audit log.
_Avoid_: Superuser, owner

**Customer**:
The person who orders and pays. Customers have no account. At the Quina Musical, they are the players.
_Avoid_: Client, guest, buyer, player, user

### Products

**Catalog**:
Every product the association sells or has sold, shared by all events.
_Avoid_: Inventory, product list

**Product**:
One thing the association sells, as kept in the catalog, apart from any event. Its purchase price changes over time.
_Avoid_: Item, article

**Variant**:
One priced form of a product, such as "Formatges" for the pizza slice. A product with a single form has one variant, which isn't shown.
_Avoid_: Option, size, format

**Option group**:
A choice offered with a product, such as "Amb què?" for a combinat, with a minimum and maximum number of picks. Each pick may change the price.
_Avoid_: Modifier, extra, add-on

**Members only**:
A product, a variant or an option that members sell and customers never see or order, such as the vermouth at the Quina Musical. Set with `customerVisible: false` (ADR 0019).
_Avoid_: Hidden, staff only, POS only, internal

**Illustration**:
The drawing that shows a product in the apps. A variant, an option or a specific combination of them can have its own, and the most specific one that matches what was picked is shown.
_Avoid_: Photo, image, picture, icon

**Line name**:
What one of a pick is called on orders, with its plural, so a line reads in one go: «Estrella» and «2 Estrelles», «Gintònic», «Bikini de pernil». Managers set one on a product, and optionally on a variant, an option or a combination; the most specific one that matches what was picked wins, as for illustrations. What the name doesn't say (the variant, the other options) still shows beside it. Each order line keeps the one it was placed with.
_Avoid_: Item name, display name, short name

**Station**:
A place at an event where orders are prepared, such as the bar. Each product goes to one station.
_Avoid_: Kitchen, prep area, partida

**Token**:
A 3D-printed coin, used at big parties, that someone buys and then swaps at the bar for one drink of its kind (aigua, refresc, cervesa, xarrup, copa, combinat, Red Bull). In comandes a token is sold like any other product; the swap at the bar happens without the app.
_Avoid_: Fitxa (in docs; it's the word in the Catalan UI), coin, voucher, tiquet

**Menu**:
The menu entries on sale at one event. A new event's menu starts as a copy of an earlier one.
_Avoid_: Carta, price list, offer

**Menu entry**:
A product as offered on one event's menu, with its sale price, availability and place in the list there. Its sale price can change at any moment, even during the event.
_Avoid_: Menu item, listing

**Price label**:
A short text set together with a menu entry's price, saying why it costs this now: «Des de la Quina 3». It's shown as is, next to the price, and each order line sold at it keeps it. Whoever may set the price may set it, in the same change, so nobody sees a new price with an old label. comandes gives it no meaning (ADR 0013).
_Avoid_: Price tier, price level, round, price note

**Stock item**:
One physical thing counted at an event, such as the Nestea cans. Every variant and option linked to it takes from its one count, so a can sold as a Refresc or in a Combinat counts the same. In the apps: «Estoc».
_Avoid_: Inventory item, product stock, ingredient

### Orders

**Order**:
One customer's request for products at an event, from the moment it's placed until it's handed over and settled. A sale at the bar counter is also an order, handed over on the spot.
_Avoid_: Ticket, purchase, sale, transaction, "comanda" in docs (it's the word in the Catalan UI)

**Order number**:
The short number used to call an order out, counting from 1 to 99 within an event and then reused. It's never unique on its own.
_Avoid_: Ticket number, reference, ID

**Handover**:
The moment the customer gets their order, or a part of it. An order can be handed over in parts, such as the drinks first and the food later. It stays open until its last part is handed over.
_Avoid_: Fulfillment, delivery (which is one kind of handover), partial delivery

**Tray**:
What a member carries between the tables to sell straight away, such as drinks and bingo cards. What a customer takes from it is handed over as the order is placed, and the rest of the order goes to the stations.
_Avoid_: Basket, stock on hand, hawking

**Pickup**:
A handover where the customer collects the order at a station once it's ready. It may say where the customer will be, so a member can bring it if they don't come: then it becomes a delivery (a pickup **brought**, ADR 0014).
_Avoid_: Collection, takeaway

**Delivery**:
A handover where a member brings the order to a table or to a place the customer described.
_Avoid_: Table service, runner

**On the spot**:
A handover done straight away by the member who took the order, such as a sale at the bar counter.
_Avoid_: Counter sale, immediate

**Hold**:
An unpaid order kept out of its stations' queues until it's paid or a member lets it through. The event's rule puts large orders on hold as they're placed, and any member can hold or release one. It's still a placed order, with its number.
_Avoid_: Pending, blocked, suspicious, awaiting payment (an order paid now that isn't paid yet)

**Payment**:
Money received for an order by one method, at any moment from placing to handover: on the customer's own phone, by Tap to Pay, on an external card terminal, or in cash. An order can have several payments, and whether it's paid follows from them.
_Avoid_: Tender, charge, transaction

**Online provider**:
Who takes the payments customers make on their own phone at an event: Stripe in the app's own page, or the bank's page (Redsys, the default). One per event, switched by a manager.
_Avoid_: Gateway, PSP, payment processor

**Give-away**:
A product handed over for free, with who it went to: a collaborator, a member (their own drink), a customer (a compensation for a mistake or a wait), or another reason with a note. It's not a payment, so cash and card totals stay right.
_Avoid_: Comp, free payment, invitation

**Custom amount**:
A charge for any amount a member types in, with a description of what it's for.
_Avoid_: Open item, misc charge

**Refund**:
Money returned for some or all of an order's lines, by the same method it was paid with.
_Avoid_: Return, chargeback, void

**Cash box**:
A place that holds cash at an event: the bar's box, or the cash a member carries around the tables. It can start with a float and is counted at the end.
_Avoid_: Till, drawer, pouch, caixa

### Venue

**Venue map**:
An event's drawing of where it takes place: its tables, landmarks and areas. A new event's map starts as a copy of an earlier one.
_Avoid_: Floor plan, layout

**Table**:
A place customers sit, named by a short label that can be a number, a word or an emoji, unique within the event.
_Avoid_: Seat, spot

**Landmark**:
A named place on the venue map that helps people find their way, such as the bar, the stage or the entrance: a point, or a band such as the stage along one side. Orders are never delivered to it.
_Avoid_: Point of interest, marker

**Area**:
A named part of the venue map, such as "Carpa" or "Zona descoberta".
_Avoid_: Zone, section

**Assigned tables**:
The tables a member delivers to at an event, set by a manager and changeable at any time. Ready deliveries for those tables are announced to that member.
_Avoid_: Section, station, rota

### Devices

**Shared device**:
A device several members use in turn, such as the bar's tablet, where the account it's logged in with doesn't tell who is acting.
_Avoid_: Kiosk, terminal, POS

**Acting member**:
The member a shared device shows as the one using it. They're chosen with one tap and not verified.
_Avoid_: Current user, operator

**Personal device**:
A member's own phone, logged in as that member, so whatever is done on it is done by them.
_Avoid_: Own device, staff phone

**External card terminal**:
A card terminal comandes doesn't control, such as the bank's Smart POS at the bar. A payment taken on it is recorded in comandes by hand.
_Avoid_: TPV, datàfon, card machine

### Apps and screens

**Member app**:
The app members use on phones, tablets and the web.
_Avoid_: Staff app, POS app, waiter app

**Bar view**:
The member app's tablet layout for a station, where orders arrive and are marked ready.
_Avoid_: Kitchen display, KDS, bar screen

**Ready board**:
A screen that shows the order numbers ready for pickup.
_Avoid_: Ready TV, pickup screen

**Customer app**:
comandes' own web app for customers, used at events that have no app of their own.
_Avoid_: Example PWA, ordering site

**Quina player app**:
quina-musical's web app for players, which orders through the comandes API.
_Avoid_: Quina app, player PWA

## On screen, in Catalan

The terms above are English, for code and docs. The apps speak Catalan, and each term has one word on screen. _Avoid_ lists are about English docs and code, so the Catalan words below ("responsable", "client", "caixa", "datàfon", "invitació") are the right ones on screen.

| Term | On screen | Note |
|---|---|---|
| Event | esdeveniment | Never "festa". Its states: "En preparació", "Obert", "Tancat". |
| Member | membre | |
| External member | membre extern | Never "convidat". |
| Collaborator | **col·laborador** | Its kinds: «DJ», «Grup», «Muntatge», «Ajuntament», «Altres». Never "convidat" or "artista". |
| Allowance | invitacions previstes | Shown as what's left: «Queden 3», «Esgotades», «2 de més». |
| Everyday work | — | Not named on screen. |
| Role | — | Shown as the role itself ("responsable", "admin"). |
| Manager | **responsable** | On the _Avoid_ list: needs the UI note. |
| Admin | admin (the screen: "Administració") | |
| Customer | **client** | On the _Avoid_ list: needs the UI note. Never "ell". |
| Catalog | catàleg | |
| Product | producte | Also the member UI's word for a menu entry. |
| Variant | variant (the pick asks "Quin?") | |
| Option group | opcions (the pick asks, for example, "Amb què?") | |
| Members only | «Només membres» (the badge; a crossed-out eye where there's no room) | A product's switch reads «Visible per als clients», off; a variant's or option's is the crossed-out eye. Lists say «Amagat als clients». |
| Illustration | dibuix | |
| Line name | nom a la comanda | The editor's label, with its singular and plural side by side. On orders it's simply the line: «2 Estrelles». |
| Station | estació (the bar: "barra") | |
| Token | fitxa | Already noted. |
| Menu | menú | |
| Menu entry | producte | Not "entrada", which reads as an admission ticket. |
| Price label | etiqueta del preu | The manager's field. Elsewhere it's shown as is, next to the price: «Des de la Quina 3». |
| Station ticket | comanda | Proposed new entry (`docs/spec/domain.md:145`). Never "tiquet"; a receipt is "rebut". |
| Order | comanda | Already noted. |
| Order number | "Comanda 46"; "número" only as a label | |
| Handover | lliurament | A part handed over: «Lliurat» on the line, «Part lliurada» in the history. |
| Tray | safata | On screen: «Ja li dones ara» at checkout; «Ara» and «Després» on each line of the bar's «Venda». |
| Pickup | Recollida (member) · "Recollir a la barra" (customer) | Bringing one instead: «Portar-la» (member), «Te la portem» (customer). |
| Delivery | A taula / Per portar (member) · "Portar-m'ho" (customer) | |
| On the spot | Ara (the chip) · "Venda al moment" (the order) | |
| Hold | «Cobrar abans» (to hold it) · «Esperen el cobrament» (those on hold) · «Preparar igualment» (to release it) | Customers read what happens next, never «retinguda» or «sospitosa». |
| Payment | pagament; members "cobren", customers "paguen" | |
| Online provider | «Pagaments en línia» (the setting); members read «Redsys», «Stripe»; customers read «la pàgina segura del Banc Sabadell» | Never "passarel·la" on screen. |
| Give-away | **invitació** / invitar («A qui?»: Col·laborador, Membre, Client, Altres; the earlier reason "Cortesia") | On the _Avoid_ list ("invitation"): needs the UI note. For people, "Convidar" and "Accés" would keep "invitació" to one meaning; today people invitations still say "Invitació". |
| Custom amount | import lliure | |
| Refund | retorn (the order: "Retornada") | Never "devolució". |
| Cash box | **caixa** | On the _Avoid_ list: needs the UI note. |
| Venue map | mapa (del recinte) | |
| Table | taula | |
| Landmark | punt de referència | |
| Area | zona | |
| Assigned tables | taules assignades ("Les teves taules: 10, 11 i 12") | |
| Shared device | tauleta compartida | |
| Acting member | "Qui fa servir la tauleta?" | Not a noun on screen. |
| Personal device | el teu mòbil | |
| External card terminal | **datàfon** | On the _Avoid_ list: needs the UI note. Never "TPV". |
| Member app | comandes | The app's name. |
| Bar view | Barra | |
| Ready board | — | Not named on screen. Its heading: "Llestes per recollir". |
| Customer app | — | Not named on screen. |
| Quina player app | — | Not named in comandes. |
