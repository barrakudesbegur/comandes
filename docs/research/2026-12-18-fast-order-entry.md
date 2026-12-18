# Fast order entry: the whole menu on one screen

18 Dec 2026. The user's ask: in Nova (phone) and the bar's «Venda» (tablet), a view with every product, and ideally its options, on screen without scrolling. Icons are fine for trained members, with a way back to labels. This note is the research behind the proposed design (the mockups canvas «Fast order entry: the board»). Nothing here is decided until the user agrees.

Two sweeps: real POS products (82 sources, verified on official pages unless marked **[U]**), and HCI evidence (50 sources: papers, NN/g, platform guidelines). Vendor speed figures are marketing; no independent taps-per-order study was found. The last section, «What follows for the design», is the proposal and what's still open.

## What the menu needs

«Quina Musical»'s menu (copied into «Assaig 17 desembre», read from the public menu endpoint) is 14 entries in 3 categories. Flattened, that's 33 one-tap items:

| Entry | Taps today | Tiles on the board |
|---|---|---|
| Aigua, Clara, Vi blanc, Fruits secs, Crispetes, Palitos, 2 Cartrons | 1 each | 1 each |
| Refresc (7 variants), Birra (2), Patates (2), Bikini (4) | sheet, variant, «Afegir» | one per variant |
| Xarrup (one group of 5) | sheet, option, «Afegir» | one per option |
| Combinat (5 spirits × 7 mixers, both required) | sheet, two picks or a suggestion, «Afegir» | 5 spirit tiles, then a 7-mixer tray (phone) or a 5×7 table (tablet) |

Almost every variant and option already has its own drawing. Two don't (Patates «Caseras», Bikini «Pernil i formatge»): they reuse the product's, and the label tells them apart (without names, see «What follows for the design» › The board, 7).

A sample order (2 Coca-Cola, 2 Estrella, a gintònic, a bikini de pernil) takes about 12 taps, 4 sheets and some scrolling today. On the board it's 7 taps, with no sheet and no scrolling.

## Real POS systems

The sweep, on 18 Dec 2026: about 50 web searches across US quick-service and restaurant POS, European and Spanish hospitality POS, festival cashless systems, beer-tent handhelds and German club-festival apps. The claims that decide anything were then read on the vendor's own pages.

How the claims are marked:
- **No mark:** read on the official page (help centre, manual, release notes), fetched on 18 Dec 2026.
- **[U: excerpt]:** an official page, but read only through a search-engine excerpt, because the page blocked fetching or didn't render.
- **[U: third party]:** a reseller, review, community post, practitioner blog or a copy of a manual on a third-party site.
- **[U: marketing]:** the vendor's own sales claim. Every speed figure below is one.

Numbers in square brackets point to the «Sources» list at the end of this section.

### Patterns that fit our case

| # | Pattern | Who does it | What it means for us |
|---|---|---|---|
| 1 | **A fixed grid a manager arranges.** Positions never follow popularity. When it doesn't fit, it pages; it doesn't scroll. | Toast (grid set per device) [2], Simphony (SLUs) [15], Weezevent (keypads) [47], Loyverse (custom pages) [29], Shopify (tile pages) [31], Lightspeed X (quick keys) [26], Gastrofix (fixed slots) [45], Orderman («1 swipe = 1 page») [41], BISpicy [55]. Advice: CrescendPOS [65], Bar-i [64]. | The board. Revo's self-updating best-seller strip [46] is the exception, and it sits apart from the fixed grid. |
| 2 | **A button per variant**, not a variant dialog. | Bar-i: «a button for every product» [64]. Simphony menu levels: a size key plus the item [18][20]. Lightspeed K's importer asks whether a size or flavour becomes a sub-screen or a modifier [23]. | Refresc ×7, Birra ×2, Bikini ×4, Xarrup ×5 as their own tiles. |
| 3 | **A tap adds the default. A gesture opens the options. Prompt only when a choice is truly required.** | TouchBistro Fast Bar [13][14], orderbird (long press) [38], Orderman (swipe left) [41], Revo (hold, for quantity) [46], Square (skip customization, first variation) [8], Clover and SumUp POS Pro (auto pop-up toggle per group) [27][37], Toast (three prompt levels) [3]. | Long press opens the product sheet (notes, extras). A tap never opens a sheet unless the item has a required choice. |
| 4 | **Required choices shown inline, entered in any order, with a clear «complete» state.** | Toast Open View [1], Lightspeed K sub-screens [22], Simphony condiment SLUs placed on the page [21]. | Tablet: the 5 × 7 Combinat table. |
| 5 | **A guided step for required choices.** It moves on by itself and offers «Done» only once complete. | Simphony Condiment Orderer [16], Toast (required groups first) [3], orderbird (forced questions) [38], Bar-i (size pops up after the spirit) [64]. | Phone: spirit, then the mixer tray. |
| 6 | **Positions mirrored across screens.** | Bar-i [64]. Toast Open View keeps modifiers in the same place across items [U: excerpt] [1]. | The mixer tray is in the same place and order for every spirit. |
| 7 | **One-tap combos and favourites.** | Revo kits (a beer + a tapa) and its top-16 strip [46], Loyverse Favorites [28], Zettle «best sellers» page [32], Square combos [12]. Bar-i: dedicated screens cut presses per drink from 3 to 2 [64]. | The 4 popular Combinat pairs (gintònic, rom-cola…) could be tiles of their own. |
| 8 | **Quantity first, steppers, repeat.** | Keypad then item: Orderman [40], Lightspeed K [22], Simphony [19]. Hold for quantity: Revo [46]. Steppers: Glownet [51], jotti [54]. Repeat: Toast [5][6], Square «repeat a round» [10]. | Secondary. Tapping a tile again plus the badge covers quantity. |
| 9 | **Colour by category. Pictures help novices. Labels stay.** | Toast group colours [1], Loyverse colour + shape [30], CrescendPOS colour bands [65], the McDonald's overlay and its 2007 picture buttons [67][68][69], Shopify tile colour [31]. | Names on by default; a pictures-only mode for trained members. |
| 10 | **A layout per device or station.** | Toast and Square per device [2][8], Weezevent per point of sale [47], Lightspeed X layouts that sync across registers [26], Shopify per location or template [31], Ágora per till or smartphone [58], «speed screens» per station [66]. | Different column counts on phone and tablet, same order. |

### Grid sizes and limits at a glance

| Product | Number | Source |
|---|---|---|
| Toast Open View | 8 rows × 5 columns by default (40 buttons), on terminals only | [1] |
| Weezevent | 4 columns × 3 rows recommended «for optimal display» (12 per page), swipe between pages | [47] [U: excerpt] |
| Loyverse | Tablet: up to 6 custom pages of 20 entities. Phone: up to 30 Favorites; grid view has 3 columns | [28]; [29] [U: excerpt] |
| Lightspeed X | No limit on quick keys; on iPad you swipe past about 25 | [26] [U: excerpt] |
| Zettle | Up to 10 pages (beta, Android and Terminal) | [32] [U: excerpt] |
| Revo XEF | Top-items strip of 16 best sellers | [46] |
| Bar «speed screens» | Top 20–30 drinks as large buttons | [66] [U: third party] |
| Orderman (Melzer software), Gastrofix | Button labels up to 20 characters | [41]; [45] [U: excerpt] |
| Simphony | Up to 99 of an item by typing the quantity first | [19] [U: excerpt] |
| McDonald's register overlay (historic) | A 12 × 10 key grid, colour-coded by category | [69] [U: excerpt] |

### Product by product

#### Restaurant POS (US-led)

**Toast**
- **Open View** shows items and modifiers «all at once». Staff enter modifiers «in any order, rather than in a sequential way», following the conversation. An unmet rule shows a red X; a met one shows a green check. [1]
- Every menu subgroup and modifier group gets a colour by default. The group colour applies to its items unless overridden. [1]
- The default grid is 8 rows × 5 columns. Toast calls it ideal for small and medium menus. Best practice: split a menu of more than about 100 items into several top-level menus, and merge modifier groups of fewer than about 8 modifiers. [1]
- **Open View is not available on Toast handhelds.** [1]
- **Menu Grid Dimensions** sets rows × columns per device (Device Setup › Order Screen). Buttons shrink as rows and columns grow. It can only be set on each device. [2]
- Modifier groups come in three kinds: required, optional with a POS prompt, and plain optional. Required ones are prompted first, then prompted optional ones; plain optional groups only open by hand. A size group is shown first. With a prompt, staff pick a modifier or press «Done». [3][4] [U: excerpt]
- On the ordering screens, modifiers «appear at the bottom of the screen and may be required before the item can be sent». A search bar sits above the menu. [5]
- **Repeat** acts on one selected item on the check. Its quantity defaults to 1. [5][6] (default quantity: [U: excerpt])
- **Toast Go** handheld: the menu expands or collapses, and the header collapses by itself as items are added. Swiping on the menu header opens or closes the menu [U: excerpt]. [5]
- Holding a menu button opens Quick Edit: colour, price, stock count and POS name, for example to mark an item out of stock from the order screen. [5]; detail [U: excerpt]
- On the Go 2, a community answer says fewer rows and columns give bigger buttons «but the trade-off will be more swiping». [7] [U: third party]

**Square**
- **«Skip customization when possible»**, set per item: «customization screens (variations, modifiers, seat selection, etc.) are only shown when a selection is required». Once the required picks are made, the item goes into the cart by itself. It can be the default for new items. [8]
- **«Automatically select first item variation on POS»** preselects the first variation. [8]
- **Tile size** per device profile: Tall (default), Wide or Small. What the item details screen shows (notes, taxes, discounts…) is also set per device profile. [8]
- **Conversational modifiers**: buttons «Add», «No», «Extra», «Side», «Sub» and «Allergy» on the restaurant POS, turned on per modifier set. They can't be combined with multiple quantities of one modifier. [9] [U: excerpt]. Community answers say the button labels can't be edited. [11] [U: third party]
- The bars page: «Repeat a round of drinks in a few taps» and «Use conversational modifiers to speed up ordering». [10] [U: marketing]
- Combos: tap the combo, «Modify» if needed, then «Add to check». [12] [U: excerpt]
- Modifier tiles can have their own colours (UK help). [9b] [U: excerpt]
- Nothing confirms that a modifier can sit as a tile on the main grid.

**TouchBistro**
- **Fast Bar**: «If a bartender is using the POS in Fast Bar mode, TouchBistro will not pop-up forced modifiers.» (release notes v6.1) [13]
- The help article narrows it to items whose default course is Drinks, because the bartender «understands and remembers the drink modifiers». Tap and hold a drink to open its modifiers when one is needed (for example, an upcharge). Fast Bar adds green fast-pay buttons. [14] [U: excerpt; the page didn't render]

**Oracle Simphony (MICROS)**
- **SLU** (screen look-up): a screen the system generates when an SLU button is pressed. Items are linked to SLUs on the item itself, so adding an item needs no page redesign. The SLU sets sort order (alphabetical or by number, with a priority to pin items first), colours, font size, and columns × rows. Up and down keys appear by themselves when items overflow. [15]
- **Condiment Orderer** (required and allowed condiments): a tabbed flow that «automatically advances through required condiments». Staff can also jump to any tab. An asterisk marks required tabs, a green check marks done ones, and «The Done button appears only after the required condiments have been entered». Items with only allowed condiments don't open it; tapping the item on the check does. «Cancel Item» removes the item and its condiments. [16]
- Since 19.7 the pop-up orderer also shows allowed condiments; it can be set per revenue centre or per menu item class. [17] [U: excerpt]
- A practitioner prefers the pop-up to placing condiment SLUs on every page: «the pop-up doesn't take up any space». [21] [U: third party]
- **Quantity first**: type the quantity on the keypad, then press the item, up to 99. [19] [U: excerpt]
- **Number look-up (NLU)**: type an item's number, then the NLU key. [18] [U: excerpt]
- **Menu levels as size keys**: one Chardonnay with three definitions (small, medium, carafe) shares NLU 23; the operator picks the level, then the item. A level can pop back to the default after one item or «stay down». [18][20] [U: excerpt]
- A menu item class option makes the number of required condiments match the number of parent items ordered. [20] [U: excerpt]

**Lightspeed Restaurant (K-Series)**
- **Keypad, then item**: «to order five of an item, enter 5, then tap the item button». The keypad shows in direct sale, or when ordering by course. [22]
- Main menu buttons open a sub-menu on the right. Sub-screens «can display items and modifiers», depending on how the menu is built. [22]
- The menu importer asks whether a basic choice such as size or flavour becomes a **sub-screen or a modifier**. Sub-screens can allow one item or several. [23] [U: excerpt]
- Modifier groups have «Selection is required» with a minimum and maximum, picked on a pop-up. A new modifier system came in August 2026. [24][25] [U: excerpt]
- A new navigation in 2026 brings a «thumb-friendly» one-handed iPhone layout and up to 15 % more space for menus. [25] [U: excerpt]
- «Quick keys» is not a K-Series term; it belongs to the X-Series (retail).

**Lightspeed Retail (X-Series)**
- **Quick keys**: named layouts that sync across registers, with label, colour and an optional product image per key. Folders go one level deep; drag one key onto another to make one. No limit on keys; on iPad you swipe past about 25. A setting keeps a folder open after a pick. If the key is a parent product, a variant picker opens on tap. [26] [U: excerpt; the page blocked fetching]

**Clover**
- An «Auto-show modifiers» checkbox per modifier group (`showByDefault` in the API, on by default). If an item has two groups, both show even if only one is set to auto-show. Otherwise, tap the item on the order, then «Modifiers». Groups have a minimum and maximum. A Register setting shows all modifier groups on one screen. [27] [U: excerpt; the help page didn't render]

**SpotOn**
- «Guided modifiers» take staff through each order «with preset defaults and simple taps»; swipe right to reorder, left to remove. A «Quick Send» button fires the order at once. [60][61] [U: marketing]

**Revel**
- Modifiers have a minimum and a maximum. [62] [U: excerpt]
- Reviews describe several modifier screens, combo options on one screen and a pizza builder (halves, quarters). No official page was found for the builder. [63] [U: third party]

#### Small-business and retail-style POS

**Loyverse**
- Phones: **Favorites**, up to 30 items, synced across the store's phones; a tap adds the item straight to the ticket. Tablets use custom pages instead. [28]
- Tablets: custom pages, up to 6 pages of 20 items, categories or discounts. The default page lists everything alphabetically and can't be changed. Layouts sync across tablets. [29] [U: excerpt]
- Each item shows a **colour plus a shape**, or a square photo. [30] [U: excerpt]
- Phone grid view has 3 columns; the default is a list. Tapping an item with variants opens a dialog (up to 3 options, 200 variants). [29] [U: excerpt]

**Shopify POS**
- A «smart grid» of tiles for products, collections, apps and actions. Tile pages, swiped left. Changes in the app apply to that location; templates in the admin can be assigned to several. Tile colour can change; «You can't change the font size or style». Customizing needs the owner or a staff permission. [31]

**Zettle (PayPal)**
- «Pages» (beta, Android and Terminal): up to 10 pages, for example a page of best sellers, items dragged into place. [32] [U: excerpt]
- In the API each product has a background colour, text colour and image. [33] [U: excerpt]
- Up to 3 options and 100 variants per product. [U: excerpt of Zettle help] App-store reviewers say tiles get cluttered with many items, and picking a variant is awkward. [U: third party]

**SumUp**
- SumUp app: tapping an item with variants prompts for the variant; items can have a colour label. [34] [U: excerpt]
- **SumUp POS Pro** (formerly Tiller): per product, an **«Automatic pop-up»** checkbox decides whether the options open on tap or only by hand; options are «Unlimited» or «Unique». A quick-service module opens a new order as soon as one closes. «Encaissement rapide» puts cash and card buttons under the order. [35][36][37] [U: excerpt]

**Epos Now**
- Action buttons sit below the order and their order can't be changed. Each product has a button colour. No page on forced modifiers was found. [82] [U: excerpt]

#### Europe and Spain

**orderbird PRO** (Germany)
- **Forced questions** (minimum 1 or more) open by themselves on tap. **Optional questions** (minimum 0) open only on a **long press**. An icon under the item tells them apart (three dots for optional, three grey bars for forced). [38]
- On iPhone, courses are booked in steps (drinks first, then each course). [39] [U: excerpt]

**Gastrofix / Lightspeed G-Series** (Germany)
- Checkout mode for counter sales: a manager drags items into free slots of the order screen. The short name (up to 20 characters) is what the button shows and the slip prints. Folders hold item groups; popular items sit directly on the screen. [45] [U: excerpt]

**Revo XEF** (Spain)
- Products in three levels: groups, categories, products. [46]
- **Hold a product to type its quantity.** A two-finger tap previews it (price, allergens). [46]
- **Kits** preselect several products at once; the example is a draft beer and a tapa. **Shortcuts** put a product from another category on the current one. [46]
- A **top-items strip of the 16 best sellers**, updated regularly; it can be turned off or show favourites. [46]
- Optional modifiers are added from the order line. [46]

**Ágora** (Spain)
- One editor sets the button layouts for tills and smartphones; there can be as many as needed, each assigned to a device. [58] [U: third party; a copy of the manual]
- Its blog recommends required modifiers and locks against impossible combinations. [59] [U: excerpt]

**ICG / Hiopos** (Spain)
- Modifiers per item with «Auto», minimum and maximum. «Formatos» sell an item in another unit, and a format can be «combinable» with another item, for example a mixed drink. How the waiter's handheld shows this wasn't found. [79] [U: third party; a manual copy]

**Glop, Last.app, Cuiner** (Spain): only marketing that lists modifiers and handhelds. No order-screen detail found. [78][80][81]

#### Handhelds and beer tents

**Orderman** (NCR; Austria)
- Keypad models (Leo 2): type the quantity, the «times» key, then the article number. The manual's example is 8 half-litre beers. Side dishes are changed after booking; free text («extra scharf») goes in as a «special request». [40]
- Older software (InkaLite/InkaPro): a factor times a PLU, e.g. «5 x 6.50 Suppe». [42] [U: excerpt]
- Touch models with article buttons (Melzer software): **swipe right on an item opens the quantity window; swipe left books it and opens the side-dish window**; a plain tap just books it. Lists page with «1 swipe = 1 page», article buttons included; the scrollbar can be switched off. Labels show all 20 characters. [41]
- Orderman calls itself the inventor of wireless ordering, used in about 40,000 restaurants and bars. [43] [U: third party]

**Vectron**: in 2011, about 100 Vectron tills ran in 17 Oktoberfest tents, mostly stationary models. Nothing on handhelds or throughput. [76] [U: marketing]

#### Festivals and events

**Weezevent** (France)
- Manager-built «keypads»: pick columns and rows, then drag items into boxes. «We advise you to set up 4 columns and 3 rows for optimal display.» Staff swipe left or right between keypads. Keypads are assigned per point of sale and can be duplicated. [47] [U: excerpt; the page looped on redirects]
- An item with sizes: tap it once and the sizes appear. [48] [U: excerpt]
- «Staff learn to use it in under 5 minutes». [50] [U: marketing]

**Glownet**
- Version 9.0: «a fully customizable grid layout» and «smart hot buttons and shortcuts». [52]
- Later: product variants, product images «to process products more efficiently during peak», and per-station modifier overrides. [53] [U: excerpt]
- Bar station: tap an item's + or − to reach the quantity, then tap the customer's wristband. [51] [U: excerpt; the page blocked fetching]

**German club-festival apps**
- **jotti**: helpers' phones in the browser. Products in tabs («Getränke», «Speisen»), each with a stepper starting at 0. Variants such as beer 0,5 l / 0,3 l are booked «with one tap». The open amount stays in the bottom bar. A split-screen counter mode for tablets. [54]
- **BISpicy**: «large tiles for beer, bratwurst and coffee: tap, done». Tiles «can be set out the way the stand is built». «One grab per line.» No briefing for a new shift. [55]
- **OrderJutsu**: waiters' own phones, its own Wi-Fi, fully offline, slips printed at bar and kitchen. A short video is usually enough to start. [56]
- **Florivio**: browser-based, offline, its own Wi-Fi; helpers «tap drinks instead of looking up prices». Used at a barbecue for about 1,000 guests. [57] [U: excerpt]

#### Advice and history

- **Bar-i** (bar consultancy): «program a button for every product you sell». Generic «rocks» or «double» modifiers misprice premium spirits. Dedicated screens (for example «Whiskey Rocks») cut presses per drink from 3 to 2. The alternative it prefers: the size pops up after the spirit. «By mirroring button layouts, you increase efficiency.» No advice on mixers. [64]
- **CrescendPOS** (vendor blog): a grid over a list, for density. Item positions never move, so cashiers build muscle memory. Payment and note buttons stay in fixed places. Colour bands per category («drinks… one color band, food in another»). About 5 taps per order. [65]
- **«Speed screens»** (bar blog): the top 20–30 drinks as large labelled buttons, one tap each, per station. [66] [U: third party]
- **McDonald's, 2007**: replaced small abbreviation keys with large pictures of each item; by then in 10,000 of 32,000 restaurants. Reasons given: order accuracy (16th of 25 chains that year) and training staff whose first language isn't English. [67][68] [U: excerpt; trade press]. A crew member's blog later complained of «tiny, blurry text» on picture buttons. [U: third party]
- **A historic McDonald's overlay** in the Smithsonian: a 12 × 10 grid, colour-coded by category (breakfast yellow, mains blue, drinks brown, desserts pink). [69] [U: excerpt]
- **A POS patent** notes that experienced staff stop reading labels and work from memory of positions, and adds pictures to help new staff. [70] [U: excerpt]

### Speed claims (all vendor claims)

| Claim | Who | Source |
|---|---|---|
| Up to 200 orders an hour per bartender, under 5 s a transaction | Billfold, 2019 | [71] [U: marketing] |
| Wristband payments under 2 s, against 8–15 s for chip cards; one festival averaged 2 s over 199,109 transactions | Billfold, 2025–26 | [72][73] [U: marketing] |
| Closed-loop payment about 1–2 s, against about 8 s for contactless cards (another of its pages says 15 s) | Weezevent | [49][50] [U: marketing] |
| From 90 s per purchase down to 15 s; «100+ transactions per minute» (unit unclear) | Intellitix | [74] [U: marketing] |
| Pictures improve accuracy 33 % and serve «about a dozen more cars an hour» | McDonald's leadership, 2007 | [67][68] [U: excerpt] |
| Handhelds raise revenue 8.5 % (a phone survey of 399 businesses, paid for by Orderman, 2007) | Orderman | [43][77] [U: third party] |
| 40 % less walking, 25 % more guests per server, 3–5 min head start for the kitchen | Orderman resellers | [44] [U: marketing] |
| About 5 taps per order; 0.3 s saved per tap is 1.5 s per order, about 5 min a day at 200 orders | CrescendPOS | [65] [U: marketing] |
| «One-swipe repeat» turns a 30 s entry into a 1 s confirmation | NX POS | [75] [U: marketing] |
| Over 750 orders at one festival | OrderJutsu | [56] [U: marketing] |

Payment speed (wristband vs card) is a different problem from order entry. Only Billfold's 200 orders an hour, CrescendPOS's taps and NX's repeat claim are about entry, and none was measured independently.

### Not found, or ruled out

- **Any independent study of taps or seconds per order.** Every figure above comes from a vendor or someone it paid.
- **Toast handhelds:** no default grid size is documented, and Open View doesn't run on them.
- **Square:** nothing confirms modifiers as tiles on the main grid.
- **Toast «Quick Order»** is the counter mode (a primary mode after login), not a speed feature. No product has a «speed mode» or «bar mode» that changes the grid, except TouchBistro Fast Bar, which only suppresses prompts.
- **Spirit + mixer flows:** no vendor page describes how a two-part mixed drink is entered. Bar-i covers sizes and doubles, not mixers. Hiopos's «combinable» formats hint at it, with no screen shown.
- **Icon-only order screens:** none found. McDonald's and festival POS use pictures with text.
- **No order-screen detail:** Glop (its option questions), Hiopos handhelds, Ágora handhelds, Last.app, Cuiner, Epos Now forced modifiers.
- **Festival vendors:** no UI found for Tappit, CashlessPos or Ticketmaster/Intellitix; Intellitix publishes only speed marketing. Payter makes payment terminals, not order screens, so it's out of scope.
- **Beer tents:** no throughput figures for Orderman or Vectron at the Oktoberfest or any Festzelt; the Vectron source is a 2011 press release about stationary tills.
- **Dropped:** one GitHub issue about a spirit → mixer sheet, because the page didn't match its search summary.

### Sources

1. https://support.toasttab.com/en/article/Get-Started-Open-View
2. https://support.toasttab.com/en/article/Device-Setup-Overview-1493004445768
3. https://doc.toasttab.com/doc/platformguide/adminUnderstandingModifierGroupDisplay.html
4. https://support.toasttab.com/en/article/Creating-Modifier-Groups-and-Modifiers-1492803987509
5. https://support.toasttab.com/en/article/New-POS-Experience-Ordering-Screens
6. https://support.toasttab.com/en/article/Starting-Sending-an-Order
7. https://community.toasttab.com/t5/restaurant-operations/button-font-size-toast-go2/m-p/8811
8. https://squareup.com/help/us/en/article/8634-customize-item-details-settings
9. https://squareup.com/help/us/en/article/5119-create-and-manage-item-modifiers (9b: https://my.squareup.com/help/gb/en/article/6426-modifiers-and-categories-with-square-for-restaurants)
10. https://squareup.com/ca/en/point-of-sale/restaurants/bars
11. https://community.squareup.com/t5/Questions-How-To/Where-do-I-edit-the-Add-Extra-Side-Sub-No-Allergy-buttons-on-the/td-p/332516
12. https://squareup.com/help/us/en/article/8558-create-and-sell-combos
13. https://cdn.help.touchbistro.com/TouchBistro-release-notes-v-6-1.pdf
14. https://cdn.touchbistro.com/help/articles/fast-bar
15. https://docs.oracle.com/en/industries/food-beverage/simphony/19.6/simcg/c_menu_items_screen_lookups.htm
16. https://docs.oracle.com/en/industries/food-beverage/simphony-essentials/simsl/c_condiment_orderer.htm
17. https://docs.oracle.com/en/industries/food-beverage/simphony/19.7/simcg/t_condiments_popup_condiment_order_rvc_mi.htm
18. https://docs.oracle.com/en/industries/food-beverage/simphony/simcg/c_menu_items_number_lookups.htm
19. https://docs.oracle.com/en/industries/food-beverage/simphony/19.7/sipou/F96892_05.pdf
20. https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/t_menu_items_configure_mi_classes.htm and https://docs.oracle.com/en/industries/food-beverage/simphony-essentials/sslcg/c_emc_menu_levels_intro.htm
21. https://simsupport.online/condiments/
22. https://k-series-support.lightspeedhq.com/hc/en-us/articles/360050328394-Understanding-the-Register-screen
23. https://k-series-support.lightspeedhq.com/hc/en-us/articles/1260804605430-Importing-and-exporting-menus
24. https://k-series-support.lightspeedhq.com/hc/en-us/articles/51623634913051-Understanding-modifiers-and-modifier-groups
25. https://k-series-support.lightspeedhq.com/hc/en-us/articles/54972171065755-What-s-New-August-2026-Faster-payments-orders-and-insights
26. https://x-series-support.lightspeedhq.com/hc/en-us/articles/25534083091867-Setting-up-quick-keys
27. https://www.la.clover.com/en-US/help/add-multi-location-modifier-groups, https://www.clover.com/en-US/help/add-modifiers-to-orders and https://docs.clover.com/dev/docs/managing-modifier-groups-modifiers
28. https://help.loyverse.com/help/favorites-on-smartphones
29. https://support.loyverse.com/en/articles/10010378-loyverse-glossary and https://support.loyverse.com/en/articles/2666055-item-layouts-for-tablets
30. https://support.loyverse.com/en/articles/1059180-add-items-in-the-back-office
31. https://help.shopify.com/en/manual/sell-in-person/getting-started/smart-grid
32. https://www.paypal.com/uk/cshelp/article/how-do-i-organise-my-zettle-pos-product-library-using-pages-help1056
33. https://developer.zettle.com/docs/api/product-library/reference
34. https://help.sumup.com/en-US/articles/74F2rqZbj4XluwdQCMvc1H-sumup-app-item-catalog
35. https://help.sumup.com/fr-FR/pos/articles/75000023475-commande-comment-activer-le-module-restauration-rapide-
36. https://help.sumup.com/fr-FR/pos/articles/75000023481-encaissement-rapide-comment-activer-l-encaissement-rapide-
37. https://help.sumup.com/en-IE/articles/MR6ch9CMyJ9trDbdkdZEp-pos-pro-product-catalogue
38. https://support.orderbird.com/de_DE/bestellablaeufe-notizen-stornogruende/optionale-abfragen-vs-zwangsabfragen
39. https://support.orderbird.com/de_DE/bestellungen-mit-bestellblock-aufnehmen/gangsteuerung
40. https://www.manualslib.de/manual/176555/Orderman-Leo-2.html
41. https://support.schnepf.at/downloads/PC-Touch_Kassen/X3000/Weitere%20Anleitungen/Konfiguration_Orderman.pdf
42. https://docplayer.org/20877363-Bedienungs-anleitung-orderman-don-leo-stand-mai-2004-inkalite-2-04-r2-inkapro-2-03-r2.html
43. https://de.wikipedia.org/wiki/Orderman
44. https://www.wlw.de/de/firma/kassen-und-waagen-fehringer-1337584/produkte/orderman-funkboniersystem-mit-posiflex-tipos-touch-3815-13921786
45. https://support.gastrofix.com/hc/de/articles/360010781477-Checkout-Modus-einrichten
46. https://support.revo.works/es/articles/191
47. https://help.weezevent.com/en/articles/13406739-creating-and-setting-up-a-cashless-point-of-sale-registrer
48. https://help.weezevent.com/en/articles/13406760-create-and-configure-a-cashless-item
49. https://weezevent.com/en-gb/blog/cashless-guide-event-organisers/
50. https://weezevent.com/en-gb/weezpay/cashless/
51. https://help.glownet.com/operator-manuals/stations/monetary/bar/
52. https://glownet.com/news/glownet-9.0-hot-chocolate/
53. https://glownet.com/news/introducing-glownets-advanced-pos/
54. https://jotti.rocks/
55. https://bispos.app/branche-vereine.html
56. https://orderjutsu.com/
57. https://kasse.florivio.de/
58. https://es.scribd.com/document/392584839/Manual-agora-restaurant
59. https://www.agorapos.com/blog/tpv-para-restaurantes-como-ahorrar-tiempo/
60. https://www.spoton.com/restaurant-pos/
61. https://www.spoton.com/blog/servers-guide-handheld-pos/
62. https://support.revelsystems.com/hc/en-us/articles/203585239-Modifiers
63. https://fitsmallbusiness.com/best-pizza-pos-systems/
64. https://blog.bar-i.com/how-to-program-your-bars-pos-system-to-maximize-profits
65. https://www.crescendpos.com/blog/why-our-menu-grid-layout-is-designed-for-speed-not-beauty
66. https://everythingbutthefood.net/blog/bar-pos-systems-what-every-bar-owner-needs-to-know.html
67. https://www.fierceretail.com/operations/mcdonalds-using-picture-based-pos-screens-to-boost-accuracy
68. https://www.nrn.com/fast-casual/mcdonald-s-tests-new-faster-pos-system
69. https://americanhistory.si.edu/collections/object/nmah_1121837
70. https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11488236
71. https://news.pollstar.com/2019/09/12/live-tech-billfold-pos-helps-move-the-booze-cut-the-line/
72. https://www.billfold.tech/blog/festival-pos-systems-comparing-the-top-3-options-in-2026
73. https://www.billfold.tech/case-studies/elements-2025
74. https://www.intellitix.com/itxpos
75. https://www.joinnx.com/2026/02/17/built-for-the-speed-of-the-pour-why-your-bars-pos-should-be-your-fastest-barback/
76. https://www.presseportal.de/pm/8124/2124478
77. https://www.salzburg24.at/s24-archiv/salzburger-orderman-will-us-gastronomie-erobern-art-199160
78. https://www.glop.es/elegir-el-mejor-tpv-para-hosteleria-guia-definitiva/
79. http://hioposonline.es/wp-content/uploads/2019/08/Manual-Hosteleri%CC%81a-.pdf, http://vegagestion.net/soporte/MANUALES/HIOPOS/ManualBasicoHiopos.pdf and https://www.scribd.com/document/753679194/Manual-HiOffice-Hosteleria-1
80. https://last.app/recursos/blog/que-deberia-tener-una-app-de-gestion-de-comandas
81. https://cuiner.com/software-restaurantes/
82. https://support.eposnow.com/s/article/Action-Buttons?language=en_US and https://support.eposnow.com/s/article/Setting-Up-Products?language=en_US

## Evidence

The HCI sweep: papers, NN/g and platform guidelines. Sources are numbered H1–H50 in «Sources for the evidence» at the end of this section, so they don't clash with the POS list above. Each one says how well it was read:

- **read**: the relevant parts of the full text were read;
- **abstract**: only the abstract or the publisher's page;
- **secondary**: known from another paper, a textbook, or a summary of the page.

Numbers that come only from a secondary source say so where they appear.

Most of this evidence comes from desktops, mice and lab tasks. Only a few studies are on phones, and none is about a bar or a till. Read the numbers as direction, not as predictions for our board.

### Icons and labels

| Finding | Conditions | Source |
|---|---|---|
| Few icons are universal (home, print, search). Labels should be visible all the time; labels on hover don't count. If it takes more than 5 s to think of an icon for something, the icon won't carry it. Test whether people recognise an icon, then whether they remember it weeks later. | Advice for general web and app users, not trained staff | NN/g [H1] |
| Novices did worse with icon-only buttons than with labels. Icon + label and label-only were about equal. Meanings of unlabelled icons were retained worse after a week. | 60 students with little computer experience, an email program, three button styles | Wiedenbeck 1999 [H2] (abstract; details secondary) |
| The labels' benefit is «short-lived». | A patent's summary of [H2] | secondary only |
| Concrete icons help people grasp the meaning at first; that advantage fades with practice. Visual complexity keeps slowing search, whatever the experience. | Lab tasks varying experience, task and context | McDougall et al. 2000 [H3] |
| Early on, how close the picture is to its meaning matters most. Later, familiarity takes over. | 30 people, a long series of identification trials | Isherwood et al. 2007 [H4] |
| Icons that differ in global features (shape, colour) were found in parallel: the size of the menu made no difference. Words and detailed pictorial icons were searched one by one. Errors were low everywhere. | Search and select; abstract icons vs pictorial icons vs words | Arend et al. 1987 [H5] (abstract) |
| Search time grows with the number of icons much faster for poor icons than for good ones. | 6 to 24 icons, eye tracking | Fleetwood & Byrne 2006 [H6] |
| Deciding a picture's category is slightly faster than a word's; naming a picture is slower than reading a word. Other studies find no difference in categorising. | Lab tasks, food among the items | Potter & Faulconer 1975 [H7] (secondary) |
| Text-free interfaces worked for non-literate adults with no help; nobody could use the text versions. | Job-search and map apps, Bangalore | Medhi et al. 2006 [H8] |
| Colour coding speeds search a lot when the colour tracks the target's category. It slows search when most items in the target colour aren't targets («over about 70 %», secondary). Christ's later review found colour has no special power of its own. | Review of 42 studies, 1952–1973 | Christ 1975 [H9] |
| People learned positions better when the labels took more effort to read. | A circle of buttons labelled by colour match, icons, or nothing | Ehret 2002 [H10] (abstract; secondary) |

What it means for us:

- Labels help most at the start and for remembering after a break. That fits new members and an event that comes once a year.
- With practice the gap closes, and position takes over (next section).
- How the drawings differ matters more than how detailed they are. Variants (the 7 refrescos, the 4 bikinis) should differ in colour and silhouette, not in a small logo or text. This is inference: Arend's fast icons were abstract shapes, not cartoons.
- **Missing.** No controlled study compares icons and text on a till or a POS; the vendor claims («30 % faster») give no method. No study tested icon-only against icon + label for trained users on a fixed grid over weeks.

### Spatial memory and fixed layouts

**CommandMaps** [H11] (read). Every command shown at once in a flat, stable layout, against Word's Ribbon and menus. Desktop, mouse.

| Study | People | Result |
|---|---|---|
| 1: what Word users remember | experienced users | About 30 commands (half of 59.6 familiar ones) were placed within 100 px of their real spot, from memory. With the Ribbon, 28 % of known commands needed more than one tab. |
| 2: knowledgeable use | 18 | 1.57 s per selection, against 2.11 s (Ribbon) and 2.40 s (menus): 25 % and 34 % faster. Errors 0.6 %, 5 % and 9 %. Lowest workload on every significant NASA-TLX scale. |
| 3: novices, positions random every trial | 18 | 4.45 s, 4.38 s (Ribbon) and 5.74 s (menus). Errors 2.8 %, 5.1 % and 16 %. Showing 120 items at once didn't hurt novices. |

The same paper cites two more results:

- **ListMaps:** a 15×15 grid of 225 buttons was faster for experts than an alphabetical list, but much slower for novices.
- **Space-filling thumbnails** [H15]: a stable overview of all pages beat seven scrolling techniques (13 people), more so when people came back to a page.

**Why stability is the condition** (Cockburn, Gutwin & Greenberg 2007 [H14], read). Practice moves people from searching to remembering, «but only if the interface allows them to do so through predictable and stable item placement». In their model, learnability is 1 when items never move and 0 when they move at random. At 0, people never become experts.

**Moving items hurts.**

- Mitchell & Shneiderman 1989 [H12] (abstract): 63 people. Menus reordered by frequency were slower in the first set of tasks and equal in the second. 81 % preferred the static menus.
- Findlater & McGrenere 2004 [H13] (abstract; secondary): 27 people. A static split menu was faster than an adaptive one. A menu people arranged themselves was as fast as the static one, unless it came first.
- Split menus that change once per session or per user can help (Sears & Shneiderman 1994, secondary via [H12] and [H13]). So if the order ever changes, change it between events.

**Scaling vs reflow.** Keeping an arrangement and scaling it beat reflowing it (Scarr et al. 2013 [H16]). Only the CHI programme's one-line summary was found.

**Landmarks.**

- Strictly aligned rows and columns made positions harder to recall. People slipped to neighbours in the same row or column (four experiments; arXiv 2023 [H17], abstract).
- In large FastTap grids, coloured blocks or a backdrop image improved learning and performance [H18] (abstract). The same group found that bigger grids (16, 30, 42 and 56 items) slow learning (secondary).

What follows for us. This is inference, not tested on a bar board:

- Never reorder during the night.
- Sold-out tiles stay in place. Removing one shifts its neighbours, which is the moving-item case.
- No scrolling: a scroll offset moves every tile on the screen.
- Group by category with gaps, so the blocks act as landmarks.

**Caveat.** Almost all of this is desktop and mouse. FastTap and M3 (next section) are the main touch evidence, both with small sets.

### Expert techniques for options

**Marking menus.**

- Kurtenbach & Buxton 1993 [H19] (read):
  - In a real application a mark was about 3.5× faster than the menu, even after taking away the ⅓ s pop-up delay. One user averaged 0.2 s with a mark and 0.7 s with the menu.
  - Error rates stayed under 10 % for 4 items up to 4 levels deep, and for 8 items up to 2 levels.
  - With 8 or more items deeper than 2 levels, marking became error-prone even for experts, mostly on the diagonal («off-axis») items.
  - Experts sometimes make more errors than novices, because they recover easily and trade accuracy for speed.
- **Rehearsal.** The novice (open the menu, move to the item) and the expert (just make the mark) do the same movement. Novices learn the expert action by doing the novice one [H19][H20].
- Field study, 1994 [H20] (secondary): with practice, marks made up over 90 % of selections. Experts still opened the menu now and then to refresh their memory.
- Kurtenbach, Sellen & Buxton 1993 [H21] (secondary): hiding the menu hurt with big menus. With up to 5 items it made little or no difference.

**On touch.**

- **M3 Gesture Menu** [H22] (abstract). A grid of tiles in a fixed area of a phone screen, two levels of 2×3.
  - For experts it was about 2× faster, with half the errors, than multi-stroke marking menus.
  - People could recall about a dozen commands after three 10-minute practice sessions.
- **FastTap** [H23] (read). A 7-inch tablet, a 4×4 grid of 16 commands (8 of them targets), chosen with a thumb-and-finger chord.
  - 1.6 s per selection against 2.4 s for a two-level marking menu: 33 % faster, for novices and experts alike.
  - Errors 10 % against 8 %, not significant (p = .11). People were told to go fast and that errors could be fixed.
  - When one trial asked for several commands, each one was about 200 ms faster.
  - The authors' view: errors come with any memory-based input. Show feedback even in expert use, so people catch their slips. That's fine for instant, harmless commands. Destructive ones need a confirmation or an undo.
- **The delay before the novice view** (Lewis & Vogel 2020 [H24], abstract).
  - Tested delays from 200 ms to 2 s, with an 8-item marking menu and FastTap clones of 8 and 15 items.
  - Longer delays brought more expert selections, but errors can rise as people take more risks.
  - A 200 ms delay may harm long-term memory of the items.
- **Gestures under distraction** (Bragdon et al. 2011 [H25], abstract).
  - When attention was elsewhere, gestures beat soft buttons, both in performance and in the attention they needed. With attention on the phone, they were equal.
  - Gestures starting from the screen's edge were the fastest; straight marks were the most accurate.
  - Some could be done one-handed without looking.
- **Strokes vs keyboard shortcuts** (Appert & Zhai 2009 [H26]): the same speed after practice. People recalled 11.6 stroke shortcuts against 4 keyboard ones (secondary). Strokes don't reveal themselves.
- **OctoPocus** [H27] (abstract): a guide that shows the possible gesture paths while you draw. Post-test errors were 27 %, against 43 % with a help menu.
- **Hidden gestures.** NN/g [H28] (secondary): long press and swipe aren't discoverable, so give another way to do the same thing. GhostUI [H29] (abstract): long press made up 19.3 % of the hidden interactions in its app sample.

**Two attributes (spirit × mixer).**

- No study compares a 5×7 matrix with picking the spirit and then the mixer.
- **Hochheiser & Shneiderman** [H30] (read in part). 20 experienced web users, menus shown together on one page (simultaneous) vs one after another (sequential).
  - Each single choice took longer in the simultaneous layout (4.9 s vs 3.0 s), and sequential menus were faster for simple tasks.
  - Simultaneous menus won once a task needed going back.
  - For an estimated proficient user, simultaneous was always faster.
- **Quinn & Cockburn 2008** [H31] (read in part): going from one item at a time to ordinary menus was a big gain. Going on to show everything at once gave mixed results.
- **Information.** 35 combinations carry log₂ 35 ≈ 5.1 bits. Spirit then mixer carries log₂ 5 + log₂ 7, the same 5.1 bits. So a matrix saves the overhead of a step, not any deciding (arithmetic, using the model in [H14]).
- **Search.** 35 combined drawings would need a search on two features at once (this spirit and that mixer), which is slow and serial (Treisman & Gelade [H32]). A table with labelled spirit rows and mixer columns turns it into two look-ups of one feature each. This is inference.

### Target size and density

**Guidelines.**

| Source | Minimum | Spacing |
|---|---|---|
| Apple HIG [H33] | Hit region of 44×44 pt (60 pt in visionOS) | «Enough space» around buttons. The accessibility page (secondary) gives 28 pt as the absolute minimum, and about 12 pt of padding around controls with a bezel. |
| Material [H34] | 48×48 dp | 8 dp between targets |
| WCAG 2.2, 2.5.8 (AA) [H35] | 24×24 CSS px, or enough spacing that 24 px circles don't overlap | — |
| WCAG 2.2, 2.5.5 (AAA) [H35] | 44×44 CSS px | — |
| Microsoft, as cited by Hoober [H38] | 7 mm; 9 mm for important targets | 2 mm |

**Studies.**

| Study | Setup | Result |
|---|---|---|
| Parhi, Karlson & Bederson 2006 [H36] (read) | One-handed thumb on a PDA. Single targets of 3.8–11.5 mm; keypads of 5.8–13.4 mm keys with no gaps. | Recommends 9.2 mm for single taps and 9.6 mm for sequences. Single taps: errors fall as size grows, with no difference between 9.6 and 11.5 mm. Keypads: 5.8 mm keys gave significantly more errors than keys of 9.6 mm or more, and no other sizes differed, so errors level off from 7.7 mm. Corners need more: people found 7.5–7.7 mm comfortable in three corners, against 6.0 mm in the centre. |
| Henze, Rukzio & Boll 2011 [H37] (read) | 120 million taps from a game, 91,731 installs. Round targets, time pressure, next target unseen. | Errors rise steeply below 15 mm and pass 40 % below 8 mm. On one phone: 31.7 % at the border against 17.6 % in the centre. For the target size where Parhi saw 5 % errors, they saw 14.2–18.9 %. |
| Hoober 2017 [H38] (secondary) | Field observation | Tap accuracy (95 % of taps) is 7 mm in the centre, 9 mm at the edges and 12 mm in the corners. List rows of 9–10 mm. Most taps land in the middle half of the screen. |
| Hoober 2013 [H39] (secondary) | 1,333 observations in the street | 49 % held the phone in one hand, 36 % cradled it and 15 % used both thumbs. People change grip every few seconds. |
| Bergstrom-Lehtovirta & Oulasvirta 2014 [H40] | 20 people | A model of the screen area the thumb of the holding hand can reach. |
| Schildbach & Rukzio 2010 [H41] (abstract; secondary) | 16 people, one thumb, targets of 6.74, 8.18 and 9.50 mm, walking a track | Walking made selection 31 % slower, even though people walked 25 % slower than normal. Larger targets made up for it. A figure of +23 % errors appears only secondhand. |

**Grid arithmetic for a 390 pt phone** (my arithmetic, not a study).

- Conversion. iPhones that are 390–430 pt wide have 460 ppi at @3x, so 1 pt ≈ 0.166 mm. That makes 44 pt ≈ 7.3 mm, 58 pt ≈ 9.6 mm and 72 pt ≈ 12 mm. On an iPhone SE, 1 pt ≈ 0.156 mm. On an 11-inch iPad (1180×820 pt), 1 pt ≈ 0.192 mm.
- Widths, with 4 pt gaps:

| Columns | Tile width, 16 pt margins | Tile width, 8 pt margins | mm (16 pt margins) | Verdict |
|---|---|---|---|---|
| 4 | 86 pt | 90 pt | 14.3 | Roomy, but 33 tiles need 9 rows |
| 5 | 68 pt | 72 pt | 11.3 | Good. Above 9.6 mm everywhere; just under Hoober's 12 mm for corners |
| 6 | 56 pt | 59 pt | 9.3 | At Parhi's limit, and under the edge and corner figures |
| 7 | 48 pt | 50 pt | 7.9 | At the bottom of Parhi's error plateau, standing still. Henze saw over 40 % errors at this size under time pressure. Too small for walking |

- Heights, with 4 pt gaps, for a grid area of 492 pt (8 rows of 58 pt) or 600 pt:

| Rows | 492 pt of grid | 600 pt of grid |
|---|---|---|
| 7 | 67 pt (11.1 mm) | 82 pt (13.6 mm) |
| 8 | 58 pt (9.6 mm) | 72 pt (11.9 mm) |
| 9 | 51 pt (8.5 mm) | 63 pt (10.5 mm) |

- The board needs 33 tiles: 28 one-tap items plus 5 spirits. A 5×7 grid holds 35. A 5×8 grid holds 40, leaving room to start each category on a new row. A 6×6 grid holds 36, a 6×9 grid 54.
- Tablet, 1180 pt wide, with 16 pt margins and 8 pt gaps: 9 columns give about 120 pt (23 mm), 12 columns about 88 pt (17 mm). Size isn't the limit there.
- **Missing.** No study measures error rates for 5×8 or 6×9 tile grids on a phone. The closest proxies are Parhi's study (about 5 % errors at 7.7 mm targets, as Henze reports it; errors level off from 7.7 mm on keypads) and Henze's game, which is worse but under time pressure.
- **Spacing.** Parhi's keypads had no gaps and still reached the error plateau. A visible gap with hit areas meeting halfway is common practice (Material makes touch targets bigger than what's drawn). No study compares the two, so this is inference.

### Hick–Hyman, breadth and depth

**Hick's law is often misapplied to menus** (Cockburn, Gutwin & Greenberg 2007 [H14], read).

- Time to select = deciding or searching, plus pointing (Fitts).
- Novices search by eye, so time grows linearly with the number of items.
- Experts choose among positions they know, so time grows only with log₂ of the number.
- Their calibration: desktop text menus of 2–12 items, a mouse, 8 people.

| Part | Fit | Condition |
|---|---|---|
| Novice search | 0.30 s + 0.08 s per item | positions random each time |
| Expert decision | 0.24 s + 0.08 s per bit | static, familiar menu |
| Pointing | 0.37 s + 0.13 s per bit | Fitts |

Extrapolated well beyond the tested 12 items (my arithmetic):

- With 33 items, a novice's search ≈ 2.9 s and an expert's decision ≈ 0.64 s.
- Going from 33 to 40 tiles adds ≈ 0.56 s for a novice and ≈ 0.02 s for an expert.

Treat these as orders of magnitude. The calibration used a mouse and text, not a thumb and pictures.

**Breadth beats depth.**

- Landauer & Nachbar 1985 [H42] (abstract; textbook). On a touchscreen, choosing one of 4096 items step by step, each screen took k + c·log₂(choices). Broad, shallow trees were faster, because the fixed cost k is paid once per level.
- Larson & Czerwinski 1998 [H43] (read). 19 experienced web users, 512 items:
  - 16×32 took 36 s, 32×16 took 46 s and 8×8×8 took 58 s.
  - Most time-outs came in 8×8×8 (9, against 2 and 3).
  - No meaningful pattern in errors.
- Kiger 1984 [H44] (abstract; secondary). 64 items arranged as 2⁶, 4³, 8², 4×16 and 16×4.
  - Depth raised both time and errors: 2.2 % with 2 levels to 12.5 % with 6 (secondary).
  - The abstract recommends 8–9 choices per level.
  - Which layout was fastest is disputed: 4×16 in one summary, 8² in a later web replication.
- Kurtenbach & Buxton [H19]: for marks, each extra level adds time linearly.

**Visual search and colour:** see Christ [H9], Arend [H5] and Fleetwood & Byrne [H6] above.

For us:

- One board saves the cost of opening a sheet.
- Extra tiles cost a trained member little.
- Each extra tile costs a new member search time, and labels and category blocks help them.

### Feedback

- **Latency** (Kaaresoja, Brewster & Lantz 2014 [H45], read in part).
  - Feedback feels simultaneous with the touch when it arrives within these ranges: touch 5–50 ms, sound 20–70 ms, visual 30–85 ms.
  - Ratings of quality dropped between 70 and 100 ms for touch and sound, and between 100 and 150 ms for visual. At 300 ms they were the worst.
  - For visual and touch together, the author's thesis gives 100 ms and 55 ms (secondary).
- **Tactile feedback on the move** (Hoggan, Brewster & Johnston 2008 [H46], read). 12 people typing on a touchscreen, in the lab and on a Glasgow subway train.
  - Phrases entered correctly: 82.7 % (lab) and 80 % (train) with tactile feedback; 69.6 % and 65.8 % without; 88–90 % on physical keys.
  - Time per phrase: 20 and 22 s with tactile feedback, 25–27 s without.
  - This is text entry, not tiles.
- **An earlier PDA study** (Brewster et al. 2007, via [H46]). With tactile feedback, people made fewer errors and corrected more of them. On a subway many benefits shrank, but corrections stayed higher. Only 6 people took part on the move.
- **Apple HIG** [H47] (secondary). Short haptics for discrete events. Use the system haptics consistently, with their meanings. Let people turn them off; the app must still work without them.
- **NN/g** [H48] (secondary). Don't confirm routine actions: people stop reading («cry wolf»). Provide undo.
- **FastTap** [H23]. Show feedback for every selection, even in expert use, so slips are noticed and fixed. Keep a confirmation or an undo for destructive commands.
- **Accidental repeats.** iOS has «Ignore Repeat» in Touch Accommodations: taps within a set time, from 0.1 s up, count as one [H49]. So repeated taps are a known problem, at least for people with tremor. No research was found on a threshold that drops accidental double taps without eating fast intentional ones.
- **Dim light.** WCAG 1.4.11 asks 3:1 contrast for graphics needed to understand the content [H50] (not re-checked in this sweep).

### Where the evidence is weak or missing

- **Icons vs text on a till.** No controlled study of icons and text on a POS or a till; only vendor claims.
- **Icon-only for experts.** No study tested icon-only against icon + label for trained users on a fixed grid. What we have is novices [H2], practice effects [H3][H4] and search [H5][H6].
- **5×7 matrix vs two steps.** No study compares them for two-attribute items.
- **Error rates for our grids.** None measured for 5×8 or 6×9 tile grids on a phone. The numbers above are proxies (Parhi's keypads, Henze's game).
- **Spatial memory on phones.** Most studies are desktop and mouse. FastTap (16 items) and M3 (about 12) are on touch, with small sets. CommandMaps' «about 30 positions» is for Word users.
- **Our conditions together.** Walking, one hand, dim light and noise were never studied together. There are only pieces: walking [H41], a subway [H46], distraction [H25].
- **Press-and-slide.** No study of pressing a spirit tile and sliding to a mixer with one thumb while walking.
- **Double taps.** No research on a threshold.
- **Popularity order.** The evidence against reordering is about menus. Fixed manager-arranged grids are the POS norm (see above), but no study tests them.
- **Thin sources.** Several numbers come from abstracts or secondary summaries. They're marked as such.

### Rules the evidence suggests

Each rule is tagged:

- **tested**: a study tested this directly, though usually not on phones;
- **guideline**: a platform or accessibility guideline says so;
- **inference**: reasoned from the evidence, not tested.

1. **One board.** No scrolling, no pages, no sheet for one-tap items.
   *Tested* on desktop and tablet [H11][H15][H23]; *inference* for phones.
2. **Phone tile size.** Use 5 columns, about 68–72 pt (11–12 mm). For one-handed use while walking, keep tiles at about 58 pt (9.6 mm) or more in both directions. 6 columns is the limit; 7 is too small. Hit areas fill the cell; the gaps are only visual.
   *Guideline* and [H36][H37][H41]; the exact floor is *inference*.
3. **Freeze positions for the night.** Managers set the order before the doors open. Never sort by popularity; change the order only between events.
   *Tested* [H12][H13][H14].
4. **Sold-out tiles stay where they are.** Dim them and mark «Esgotat». A tap gives a warning haptic and a short toast.
   *Inference* from rule 3.
5. **Category blocks with gaps, as landmarks.** Colour tracks the category. Variants differ by dominant colour or silhouette, not by small logos or text.
   *Tested* in parts [H5][H9][H17][H18]; *inference* for cartoon drawings.
6. **Place by reach and frequency.** Put the busiest tiles in the lower middle, and rare tiles or controls in the top corners.
   [H36][H37][H38][H40]; the placement is *inference*.
7. **Names on by default.** «Només dibuixos» is opt-in for trained members, with every tile in the same place. Accessibility labels are always there.
   [H1][H2][H4]. The benefit of icon-only for experts is *untested*.
8. **Combinat on the phone.**
   - Tap the spirit tile; a mixer tray opens in a fixed place, in a fixed order.
   - Pressing the spirit and sliding to the mixer is an optional shortcut along the same path; tap, then tap, always works.
   - Nothing essential is only behind a long press or a swipe.

   Rehearsal is *tested* [H19][H23]; tray vs matrix is *untested*; hidden gestures [H28][H29].
9. **Combinat on the tablet.** A table with spirit rows and mixer columns, labelled headers, one tap. The mixers come in the same order as the phone's tray.
   *Inference* from [H14][H30][H32].
10. **Phone and tablet share the block order and the order within each block.** Scale rather than reflow where possible.
    [H16], summary only; *inference*.
11. **Every tap gives feedback.** A haptic within 50 ms and a visual change within 85 ms; a count badge on the tile; the order line updated.
    [H45][H46][H47]; the badge is *inference*.
12. **Undo, not confirm, for each item.** Confirm only the payment.
    - Tapping a tile again adds to the quantity, and the badge shows it.
    - Only drop duplicate taps much faster than a person can tap. Under about 80 ms is a guess.

    [H48][H23]; the threshold is *untested*.
13. **Train on the real board before the first shift.** Short drills, and a printed map of the board.
    [H22] (a dozen commands after three 10-minute sessions), [H20]; the transfer to a bar is *inference*.

### Sources for the evidence

- H1. Harley (2014), *Icon usability*, NN/g. https://www.nngroup.com/articles/icon-usability/ (read)
- H2. Wiedenbeck (1999), *The use of icons and labels in an end user application program*, Behaviour & IT 18(2). https://doi.org/10.1080/014492999119129. Details via Leung, McGrenere & Graf (2009): https://www.cs.ubc.ca/~joanna/papers/BIT2009_Leung_McGrenere_Graf.pdf (abstract; secondary)
- H3. McDougall, de Bruijn & Curry (2000), *Exploring the effects of icon characteristics on user performance*, JEP: Applied 6(4). https://doi.org/10.1037/1076-898X.6.4.291 (abstract)
- H4. Isherwood, McDougall & Curry (2007), *Icon identification in context*, Human Factors 49(3). https://journals.sagepub.com/doi/10.1518/001872007X200102 (abstract; secondary)
- H5. Arend, Muthig & Wandmacher (1987), *Evidence for global feature superiority in menu selection by icons*, Behaviour & IT 6(4), 411–426. DOI not confirmed: https://search.crossref.org/?q=Evidence+for+global+feature+superiority+in+menu+selection+by+icons (abstract)
- H6. Fleetwood & Byrne (2006), *Modeling the visual search of displays*, HCI 21(2). http://chil.rice.edu/research/pdf/FleetwoodByrne_06.pdf (abstract and excerpts)
- H7. Potter & Faulconer (1975), *Time to understand pictures and words*, Nature 253. https://doi.org/10.1038/253437a0 (secondary)
- H8. Medhi, Sagar & Toyama (2006), *Text-free user interfaces for illiterate and semi-literate users*, ICTD. https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/medhi_ictd2006.pdf (read in part)
- H9. Christ (1975), *Review and analysis of color coding research for visual displays*, Human Factors 17. https://doi.org/10.1177/001872087501700602 (abstract; secondary)
- H10. Ehret (2002), *Learning where to look*, CHI. https://doi.org/10.1145/503376.503414 (abstract; secondary)
- H11. Scarr, Cockburn, Gutwin & Bunt (2012), *Improving command selection with CommandMaps*, CHI. https://www.csse.canterbury.ac.nz/andrew.cockburn/papers/commandMap-finalCamera.pdf (read)
- H12. Mitchell & Shneiderman (1989), *Dynamic versus static menus*, SIGCHI Bulletin 20(4). https://doi.org/10.1145/67243.67247 (abstract)
- H13. Findlater & McGrenere (2004), *A comparison of static, adaptive, and adaptable menus*, CHI. https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf (abstract; secondary)
- H14. Cockburn, Gutwin & Greenberg (2007), *A predictive model of menu performance*, CHI. https://www.csse.canterbury.ac.nz/andrew.cockburn/papers/paper191-cockburn.pdf (read)
- H15. Cockburn, Gutwin & Alexander (2006), *Faster document navigation with space-filling thumbnails*, CHI. https://doi.org/10.1145/1124772.1124774 (abstract; Cockburn's review https://www.csse.canterbury.ac.nz/andrew.cockburn/papers/fc.pdf)
- H16. Scarr, Cockburn, Gutwin & Malacria (2013), *Testing the robustness and performance of spatially consistent interfaces*, CHI. https://doi.org/10.1145/2470654.2466430 (CHI programme summary only: https://chi2013.acm.org/program/by-day/thursday/)
- H17. *A foolish consistency? Aligning interface objects hinders location recall and may induce collinear errors* (2023), arXiv. https://arxiv.org/abs/2308.12201 (abstract)
- H18. Abdullah & Uddin (2025), *Effects of artificial landmarks on spatial learning in FastTap menus with large command sets*, CHI EA. https://doi.org/10.1145/3706599.3720030 (abstract)
- H19. Kurtenbach & Buxton (1993), *The limits of expert performance using hierarchic marking menus*, INTERCHI. https://www.billbuxton.com/MMExpert.html (read)
- H20. Kurtenbach & Buxton (1994), *User learning and performance with marking menus*, CHI. https://doi.org/10.1145/191666.191759 (secondary, via https://www.billbuxton.com/MMUserLearn.html)
- H21. Kurtenbach, Sellen & Buxton (1993), *An empirical evaluation of some articulatory and cognitive aspects of marking menus*, HCI 8(1). https://doi.org/10.1207/s15327051hci0801_1 (secondary)
- H22. Zheng, Bi, Li, Li & Zhai (2018), *M3 Gesture Menu*, CHI. https://doi.org/10.1145/3173574.3173823 (abstract)
- H23. Gutwin, Cockburn, Scarr, Malacria & Olson (2014), *Faster command selection on tablets with FastTap*, CHI. https://inria.hal.science/hal-02862521/document (read)
- H24. Lewis & Vogel (2020), *Longer delays in rehearsal-based interfaces increase expert use*, TOCHI 27(6). https://doi.org/10.1145/3418196 (abstract)
- H25. Bragdon, Nelson, Li & Hinckley (2011), *Experimental analysis of touch-screen gesture designs in mobile environments*, CHI. https://doi.org/10.1145/1978942.1979000 (abstract)
- H26. Appert & Zhai (2009), *Using strokes as command shortcuts*, CHI. https://doi.org/10.1145/1518701.1519052 (abstract; secondary)
- H27. Bau & Mackay (2008), *OctoPocus*, UIST. https://www.lri.fr/~mbl/Stanford/CS477/papers/Octopocus-UIST2008.pdf (abstract and excerpts)
- H28. NN/g, *Contextual menus*. https://www.nngroup.com/articles/contextual-menus/ (secondary summary of the page)
- H29. *GhostUI: Unveiling hidden interactions in mobile UI* (2026), arXiv. https://arxiv.org/abs/2601.19258 (abstract)
- H30. Hochheiser & Shneiderman, *Performance benefits of simultaneous over sequential menus as task complexity increases*, UMD HCIL TR 99-24. http://www.cs.umd.edu/hcil/trs/99-24/99-24.pdf (read in part)
- H31. Quinn & Cockburn (2008), *The effects of menu parallelism on visual search and selection*, AUIC. https://www.csse.canterbury.ac.nz/andrew.cockburn/papers/p79-quinn.pdf (read in part)
- H32. Treisman & Gelade (1980), *A feature-integration theory of attention*, Cognitive Psychology 12(1). https://doi.org/10.1016/0010-0285(80)90005-5 (not re-read; a textbook result)
- H33. Apple HIG, *Buttons*. https://developer.apple.com/design/human-interface-guidelines/buttons (secondary summary of the page; the accessibility page's sizes are secondary too)
- H34. Material Design, *Applying density* (M2). https://m2.material.io/design/layout/applying-density.html (secondary summary of the page)
- H35. W3C, *Understanding SC 2.5.8 Target Size (Minimum)*. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html (secondary summary of the page)
- H36. Parhi, Karlson & Bederson (2006), *Target size study for one-handed thumb use on small touchscreen devices*, MobileHCI. http://www.cs.umd.edu/hcil/trs/2006-11/2006-11.pdf (read)
- H37. Henze, Rukzio & Boll (2011), *100,000,000 taps*, MobileHCI. https://www.uni-ulm.de/fileadmin/website_uni_ulm/iui.inst.100/institut/Papers/Prof_Rukzio/2011/2011_henze_mobilehci2011.pdf (read)
- H38. Hoober (2017), *Design for fingers, touch, and people*, parts 1–3, UXmatters. https://www.uxmatters.com/mt/archives/2017/03/design-for-fingers-touch-and-people-part-1.php (secondary)
- H39. Hoober (2013), *How do users really hold mobile devices?*, UXmatters. https://www.uxmatters.com/mt/archives/2013/02/how-do-users-really-hold-mobile-devices.php (secondary)
- H40. Bergstrom-Lehtovirta & Oulasvirta (2014), *Modeling the functional area of the thumb on mobile touchscreen surfaces*, CHI. https://old.hiit.fi/thumb_functional_area.html (project page)
- H41. Schildbach & Rukzio (2010), *Investigating selection and reading performance on a mobile phone while walking*, MobileHCI. https://doi.org/10.1145/1851600.1851619 (abstract; secondary)
- H42. Landauer & Nachbar (1985), *Selection from alphabetic and numeric menu trees using a touch screen*, CHI. https://doi.org/10.1145/317456.317470 (abstract; Dix et al. supplement https://hcibook.com/e3/text//online/menu-breadth)
- H43. Larson & Czerwinski (1998), *Web page design: implications of memory, structure and scent for information retrieval*, CHI. https://www.microsoft.com/en-us/research/wp-content/uploads/2016/12/chi98_webdesign.pdf (read)
- H44. Kiger (1984), *The depth/breadth trade-off in the design of menu-driven user interfaces*, IJMMS 20(2). https://doi.org/10.1016/S0020-7373(84)80018-8 (abstract; secondary, conflicting)
- H45. Kaaresoja, Brewster & Lantz (2014), *Towards the temporally perfect virtual button*, ACM TAP 11(2). https://www.dcs.gla.ac.uk/~stephen/papers/TAP%20-%20kaaresoja.pdf (read in part)
- H46. Hoggan, Brewster & Johnston (2008), *Investigating the effectiveness of tactile feedback for mobile touchscreens*, CHI. https://www.dcs.gla.ac.uk/~stephen/papers/CHI2008_eve.pdf (read)
- H47. Apple HIG, *Playing haptics*. https://developer.apple.com/design/human-interface-guidelines/playing-haptics (secondary summary of the page)
- H48. Nielsen, *Confirmation dialogs can prevent user errors (if not overused)*, NN/g. https://www.nngroup.com/articles/confirmation-dialog/ (secondary summary of the page)
- H49. Apple Support, *Use Touch Accommodations*. https://support.apple.com/en-us/102222 (secondary summary of the page)
- H50. W3C, *Understanding SC 1.4.11 Non-text Contrast*. https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html (not re-checked)

## What follows for the design

The proposal drawn on the mockups canvas, adjusted with both sweeps' comments. Rule numbers (R1–R13) point to «Rules the evidence suggests»; pattern numbers (P1–P10) to «Patterns that fit our case».

### The board

1. **One screen, nothing hidden.** No scrolling, no category chips, no sheet for an item that has nothing to choose (R1, P1). A tap never opens a sheet, except a Combinat spirit (P3, TouchBistro Fast Bar, Square's «skip customization»).
2. **A tile per variant and per single-group option** (P2): Refresc ×7, Birra ×2, Patates ×2, Bikini ×4, Xarrup ×5.
3. **Fixed positions, worked out from the menu's order** (R3, P1).
   - A family stays on one row, unless it's wider than a row (Refresc's 7 wrap 5 + 2 on the phone).
   - A category starts a new row; the gaps this leaves are landmarks (R5).
   - Nothing moves during the night: no popularity order, and sold-out tiles grey out in place (R4).
   - Managers change the order with the sort order they already set in «Menú».
4. **Colour by category.** Each tile takes its product's colour, else its category's, as the cards do (R5, P9).
5. **Phone: 5 columns** (R2): tiles ≈ 69 × 58 pt for this menu, 8 rows.
   - The height is at the one-handed minimum (≈ 9.6 mm), so the board gets every spare point. 7 rows (≈ 67 pt) would be better if a menu allows it.
   - The floor is ≈ 58 pt on each side, not 44: below it the board scrolls, keeping positions.
   - It's denser than any vendor's default (Toast: 40 buttons, on terminals only; Weezevent: 12 a page). Try it on a phone at the venue before doors open.
6. **Tablet: 9 columns, with names and prices.** Same block order as the phone (R10).
7. **Names on by default** («Tauler», R7, P9). «Només dibuixos» hides them, and every tile stays where it was.
   - Two tiles share their product's drawing (Patates «Caseras», Bikini «Pernil i formatge»). Without names they differ only by position, so they need a drawing of their own, or a mark, before that mode ships.

### Combinat

8. **Phone:** tap the spirit, then the mixer in a tray that opens in the same place and order every time (R8, P5).
   - A spirit tile says a second step follows with a subtle pattern on its background, not a word (the user's pick, 18 Dec): diagonal stripes, or dots (the canvas compares both). It's the same in «Només dibuixos».
   - The tray closes by itself once the mixer is picked.
   - A tap outside it, or its close button, cancels without adding anything.
   - It sits in the thumb's reach.
9. **Tablet:** a table with spirit rows and mixer columns and labelled headers, one tap per drink (R9, P4). The catalog's 6 combinations show their drawings, as landmarks.
10. **The same mixer order** in the phone's tray and the tablet's columns (P6).
11. **Press and slide** (press the spirit, slide onto the mixer, let go) would do both in one motion along the same path (R8). But no POS was found using it, it's untested on a walking phone, and it clashes with long press on the spirit tile.
    - If it's built, the tray opens on touch-down.
    - The full product sheet then moves into the tray as a visible «Més» item.

### The order and feedback

12. **The order as chips at the top**, in one row that scrolls sideways, so a new chip never pushes the board down. A tap on a chip takes one away (R12).
    - The top is the hardest place to reach with one thumb, so this assumes corrections are rarer than adds.
    - Checkout lists the lines with − and + near the thumb as well.
13. **Each tap:** a selection haptic on touch-down (within ≈ 50 ms, never after the server answers), a press spring, and the badge bumping (R11). Tapping again adds one more. A sold-out tile gives the warning haptic. No confirmation; the chips undo.
14. **Long press opens the product sheet** (notes, extras), as orderbird and Orderman do (P3). It's hidden (NN/g), so notes and extras need a visible path too.

### Open, for the user to decide

- Whether the default view on every device is «Tauler», or stays «Targetes».
- Whether the board's icon-only mode replaces today's «Només dibuixos» grid.
- Tiles of their own for the popular Combinat pairs (P7; Bar-i: 3 presses down to 2). They'd be fixed before the event, never re-sorted; 37 tiles still fit in 40 cells.
- Short names for tiles («Zero», «Taronja», «Mixt»): an optional «Nom curt» in the catalog, or worked out from the names.
- Order worked out from the menu, or a drag-to-arrange board for managers (P1).
- Whether the tablet keeps the phone's 5-column blocks, scaled up, so positions carry across devices, using its width for the Combinat table (R10; Scarr 2013: scaling beat reflowing). The cart panel leaves less width for this than the mockup's 9 columns.

### Ideas for later

- «Same again» on an order (Toast Repeat, Square «repeat a round», P8): secondary for table service at a bingo night.
- Quantity first («3», then the tile), as on Orderman, Lightspeed K and Simphony. Tapping again covers our quantities.
- A short drill on the real board before a first shift, and a printed map of it (R13).
