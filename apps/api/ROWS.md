# Rows written per room command

What each EventRoom command writes to SQLite, counted with the cursors' own `rowsWritten` (what Cloudflare bills; see docs/plan.md › Decisions log on Workers Free). Every command that changes something also writes **one log row**, however many log entries it makes. A command with an `Idempotency-Key` also writes **one idempotency row**. These rows are already counted in the tables below. Tests check the figures marked ✓.

## W2b: menu, stations, venue, metrics, closing

| Command | Rows written | Notes |
|---|---|---|
| `menu.createEntry` | 3, or 4 with a new category | entry + log + idempotency (required); the category row only when the menu doesn't have it yet, or it changed |
| `menu.updateEntry` (availability, station, visibility, VAT, sold-out options…) | 2 ✓ | entry + log |
| `menu.updateEntry` with prices | 2 + 1 per price that changed ✓ | quina's PATCH (one card price + availability): 3 ✓ |
| `menu.updateEntry` with the same values again | 0 ✓ | absolute values: quina re-sending a round's state costs nothing |
| `menu.deleteEntry` | 2 | entry delete + log; its price history stays |
| `menu.followCatalog` (a catalog save, per event that isn't closed) | 1 per entry that changed + 1 log row, or 0 when nothing changed | the Worker's; one call per room carries every product saved |
| `stations.create` | 3 ✓ | station + log + idempotency (required); its cash box gets a row only once used (W2a) |
| `stations.update` | 2, or 0 when unchanged ✓ | |
| `stations.delete` | 2 | |
| `venue.putMap` | 2 ✓, or 0 for the same map ✓ | the whole map is one row (retired table ids are kept in it) |
| `venue.putAssignment` | 2 ✓, or 0 when unchanged ✓ | one row per member; clearing deletes it |
| `close.purgePushSubscriptions` (alarm, 24 h after the close) | 1 per subscription ✓ | once; no log row |
| `reports.getMetrics`, `reports.get`, `reports.lines` (queries) | 0 | computed from W2a's in-memory orders and cash boxes: no rows read either, once the room has loaded them after waking |

### Stock items

| Command | Rows written | Notes |
|---|---|---|
| `stock.create` | 3 | item + log + idempotency (required) |
| `stock.update` (count or name, absolute) | 2, or 0 for the same values | item + log |
| `stock.adjust` (±) | 3 | item + log + idempotency (required); a replay: 0 |
| `menu.updateEntry` with `stockLinks` | 2 | entry + log, like any other change to it |

A stock change never rewrites the entries linked to the item: their `soldOut` and «Queden N» are worked out when shown. Customers get `menu.entry_updated` (in the same log row) only when what an entry shows changed: sold out, back, or its count once 5 or fewer are left.

### Collaborators

| Command | Rows written | Notes |
|---|---|---|
| `collaborators.create` | 3 | collaborator + log + idempotency (required) |
| `collaborators.update` | 2, or 0 for the same values | collaborator + log |
| `collaborators.delete` | 2 | only one nothing was given to |
| `orders.create` / `giveAwayLine` with a give-away to a collaborator | the same as without ✓ | what each collaborator was given is counted from the orders in memory; members get `collaborator.updated` in the order's log row |

No precomputed counters: a counter row would cost a write on every order change, while adding up a night's ~400 orders in memory costs nothing.

A night's estimate for W2b: the menu set up beforehand (~40 entries × 3), then quina's PATCHes during the event. With about 30 rounds × 2 card entries × (unavailable, then available at the new price) ≈ 120 PATCHes, that's about 300 rows. Repeats cost nothing.

## W2a: orders, payments, cash boxes

An order is ONE row with its lines, station tickets, payments and refunds embedded (the `payments` and `refunds` tables stay empty), so taking a payment rewrites the order row instead of adding a second one. Numbers, held stock, the ready board, cash box totals and the alarm's due times are worked out from the orders kept in memory: no counter rows. ✓ = checked by `test/order-budget.test.ts`.

| Command | Rows written | Notes |
|---|---|---|
| `orders.create` (member, no limited entry) | 3 ✓ | order + log + idempotency (required). On the spot too: handed over at once, or placed to wait for its other stations; the «ready» that hands it over is still 2 or 3 |
| `orders.create` with limited entries | 3 + 1 per limited entry ✓ | each entry whose `remaining` moved |
| `orders.create` taking from stock items | 3 + 1 per stock item ✓ | one row per item however many lines took from it (a Refresc · Nestea and a Combinat with Nestea: 1); no entry row, since an entry's stock availability is worked out when shown |
| `orders.create` by a customer's first order (client key) | 4 ✓ | + the new customer |
| `orders.markTicketReady` / `undoTicketReady` | 2, 3 with an Idempotency-Key ✓ | order + log; marking a ready ticket again: 0 ✓ |
| `orders.take` | 1 per order taken + log + idempotency: 3 for one ✓ | one log row for the whole «M'ho emporto» |
| `orders.handOver` | 2, 3 with an Idempotency-Key ✓ | |
| `orders.cancel` / `reject` | 2 (+1 per limited entry and per stock item given back) | refunds and PaymentIntent cancels ride in the same order row |
| `orders.removeLine` / `giveAwayLine` | 2 (+1 if a limited entry gets its stock back, +1 per stock item it took) | its refund too |
| `orders.expire` (alarm) | 2 (+1 per limited entry and per stock item) | |
| `payments.create` cash / external terminal / Tap to Pay | 3 ✓ | order + log + idempotency; a member's first cash adds their box: 4 ✓. A payment that settles a taken delivery hands it over in the same row ✓ |
| `payments.createOnline`, `payments.payPayLink` | 3, or 0 when the pending PaymentIntent is reused | |
| `payments.createPayLink` | 1 | the pay token row, no log |
| `payments.startCardForm`, `payLinkStartCardForm`, `startSavedCard`, then `chargeCardForm` or `chargeSavedCard` | 3 + 1 + 3 | a card comandes charges itself (ADR 0021): order + log + idempotency when it's recorded, the order alone just before Redsys is asked (the lock counts from there), and all three again when it's settled; an answer that was lost: 3 + 1 + 1 (idempotency only) |
| `payments.checkAnswered`, `payments.checkExpired`, `payments.releaseCharge` | 2 each, or 0 when there's nothing to change | order + log |
| `payments.stripeIntentUpdated` (W3's webhook) | 2 ✓ (+1 with W3's Idempotency-Key) | a replay: 0 ✓. Placing and numbering an order paid now is in the same row ✓ |
| `payments.stripeRefundUpdated` | 2, or 0 when nothing changed ✓ | |
| `payments.terminalAppPayment` | 2 matched, 2 unmatched (its row + log), 0 replayed ✓ | |
| `payments.attachUnmatched` | 3 | order + unmatched row + log |
| `payments.refund` | 3 ✓ | order + log + idempotency (required) |
| `payments.outboxResult` (alarm, after Stripe answers) | 2 ✓ | a retry's backoff: 1 (the order row, no log) |
| `cash.setFloat`, `cash.count` | 2 | the box row + log |
| `orders.list`, `orders.get`, `cash.listBoxes`, `payments.getPayLink`, `payments.listUnmatched` (queries) | 0 | from memory (a pay link reads its one token row) |

A night's estimate (400 orders, 300 customers, the member app sending an Idempotency-Key on every mutation): create 3 (+1 for each of ~300 first orders), ready 3, handover 3 (or folded into the payment at the table), ~1.2 payments × 3, ~200 phone payments' webhooks × 3, ~200 «M'ho emporto» × 3. About **6,500 rows**, plus the menu's stock moves on limited entries.

## D1 columns kept for a rollback

- `combinations.name` (0006): replaced by `line_name` (0007, ADR 0011), which the migration filled from it. It stays, unused by reads, so a Worker rolled back to before line names still shows the suggestions' labels. Saving a product keeps writing the line name's singular there. Drop it in a later migration once no rollback past 0007 is wanted.
