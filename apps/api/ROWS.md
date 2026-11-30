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
| `stations.create` | 3 ✓ | station + log + idempotency (required); its cash box gets a row only once used (W2a) |
| `stations.update` | 2, or 0 when unchanged ✓ | |
| `stations.delete` | 2 | |
| `venue.putMap` | 2 ✓, or 0 for the same map ✓ | the whole map is one row (retired table ids are kept in it) |
| `venue.putAssignment` | 2 ✓, or 0 when unchanged ✓ | one row per member; clearing deletes it |
| `close.purgePushSubscriptions` (alarm, 24 h after the close) | 1 per subscription ✓ | once; no log row |
| `reports.getMetrics`, `reports.get`, `reports.lines` (queries) | 0 | computed from W2a's in-memory orders and cash boxes: no rows read either, once the room has loaded them after waking |

No precomputed counters: a counter row would cost a write on every order change, while adding up a night's ~400 orders in memory costs nothing.

A night's estimate for W2b: the menu set up beforehand (~40 entries × 3), then quina's PATCHes during the event. With about 30 rounds × 2 card entries × (unavailable, then available at the new price) ≈ 120 PATCHes, that's about 300 rows. Repeats cost nothing.
