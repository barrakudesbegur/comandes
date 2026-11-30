-- Stream tickets name their stream as the contract does: `event`, `customerOrders` or `live`. 0001 checked for
-- `customer`, which refused every `customerOrders` ticket (a customer's or a pay token's stream from EventSource).
-- SQLite can't change a CHECK, so the table is made again. Tickets last 60 s, so dropping the live ones only makes
-- an EventSource that's reconnecting ask for a new one.
DROP TABLE stream_tickets;

CREATE TABLE stream_tickets (
  hash TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  stream TEXT NOT NULL CHECK (stream IN ('event', 'customerOrders', 'live')),
  -- JSON: who the stream is for (a member session, a shared device, a customer, a pay token).
  subject TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
