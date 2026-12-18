/**
 * The EventRoom's SQLite schema: everything event-scoped in domain.md. One room per event (ADR 0003).
 *
 * Rows written are the budget (docs/plan.md › Decisions log: Workers Free's 100k a day is shared with quina), so:
 * - aggregates are one row with a JSON `doc` (an order with its lines and station tickets is one row, not six);
 * - tables keyed by TEXT are WITHOUT ROWID with no secondary index, so an insert is exactly one row written (every
 *   index adds a row per write). Lookups the hot path needs are served from memory; scans of a night's rows are
 *   cheap reads. Add an index only with its write cost counted in test/room-budget.test.ts;
 * - the event log takes one row per command, however many entries it made (`seq` .. `last_seq`);
 * - the webhook outbox is the log itself plus one cursor row per endpoint (`webhook_cursors`), and a row only for a
 *   message that failed (`webhook_retries`);
 * - idempotency rows expire after 24 h, and expired ones are cleared by the alarm.
 *
 * Migrations are append-only: add a new entry to MIGRATIONS, never edit an old one.
 */
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    // Key-value: the event document, status, customer ordering, the organization, counters.
    `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`,
    // The event log: every change, with its seq. One row per command; `entries` is a JSON array of LogEntry.
    `CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY, last_seq INTEGER NOT NULL, at TEXT NOT NULL, entries TEXT NOT NULL)`,
    // Idempotency-Key records of the room's commands, kept 24 h (expires_at in ms).
    `CREATE TABLE IF NOT EXISTS idempotency (key TEXT PRIMARY KEY, command TEXT NOT NULL, request_hash TEXT NOT NULL,
       response TEXT NOT NULL, expires_at INTEGER NOT NULL) WITHOUT ROWID`,
    // Stations, with their cash box id.
    `CREATE TABLE IF NOT EXISTS stations (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
    // The categories the menu uses, copied from the catalog (name, icon, tone, order).
    `CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
    // Menu entries: the product as offered here, with its prices, availability and stock (`remaining`).
    `CREATE TABLE IF NOT EXISTS menu_entries (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
    // Every price change of an entry, with who made it and when.
    `CREATE TABLE IF NOT EXISTS price_changes (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    // The venue map: one document (tables, landmarks, areas), saved whole with If-Match.
    `CREATE TABLE IF NOT EXISTS venue_map (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, doc TEXT NOT NULL)`,
    // Assigned tables: one row per member.
    `CREATE TABLE IF NOT EXISTS assignments (member_id TEXT PRIMARY KEY, table_ids TEXT NOT NULL) WITHOUT ROWID`,
    // Customers, keyed by their token's hash (the lookup every customer request makes), with blocks.
    `CREATE TABLE IF NOT EXISTS customers (token_hash TEXT PRIMARY KEY, id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    // Orders: the whole aggregate (lines, station tickets, marks) in `doc`; a few columns to filter by.
    `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, status TEXT NOT NULL, customer_id TEXT, number INTEGER,
       updated_at TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    // Pay tokens of members' pay QRs, by hash.
    `CREATE TABLE IF NOT EXISTS pay_tokens (token_hash TEXT PRIMARY KEY, order_id TEXT NOT NULL, expires_at TEXT NOT NULL) WITHOUT ROWID`,
    `CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    `CREATE TABLE IF NOT EXISTS refunds (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    `CREATE TABLE IF NOT EXISTS cash_boxes (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
    // Card payments from Stripe's own Terminal app whose note matched no order.
    `CREATE TABLE IF NOT EXISTS unmatched_payments (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
    // The webhook outbox: how far each endpoint got in the log, and the messages that failed and wait for a retry.
    `CREATE TABLE IF NOT EXISTS webhook_cursors (endpoint_id TEXT PRIMARY KEY, delivered_seq INTEGER NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
    `CREATE TABLE IF NOT EXISTS webhook_retries (message_id TEXT PRIMARY KEY, endpoint_id TEXT NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
  [
    // Stock items: one physical thing counted for the event (the Nestea cans), shared by the variants and options
    // linked to it. One row each, written once per command that moves its count.
    `CREATE TABLE IF NOT EXISTS stock_items (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
  [
    // Collaborators (the DJ, the band, the crew): one row each, written only when a manager changes them. What they
    // were given is counted from the orders, so a give-away writes no row here.
    `CREATE TABLE IF NOT EXISTS collaborators (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
  [
    // Tap to Pay card intents prepared before the press (Apple's review guide, 5.6), by their Stripe PaymentIntent id:
    // one row written when prepared, and once more when attached, cancelled or expired.
    `CREATE TABLE IF NOT EXISTS card_intents (id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
  [
    // Bizum requests sent from comandes' own page (docs/plan-bizum-rtp.md), for their limits: one row per request, with
    // a keyed hash of the number, never the number, swept 24 hours after (`at`, ms).
    `CREATE TABLE IF NOT EXISTS bizum_requests (id TEXT PRIMARY KEY, at INTEGER NOT NULL, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
  [
    // Kept cards (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards): one row per customer who kept a
    // card, written when its payment succeeds, deleted when they forget it and all at once when the event closes.
    `CREATE TABLE IF NOT EXISTS saved_cards (customer_id TEXT PRIMARY KEY, doc TEXT NOT NULL) WITHOUT ROWID`,
  ],
];

export const SCHEMA_VERSION = MIGRATIONS.length;
