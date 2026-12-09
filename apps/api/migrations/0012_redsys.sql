-- Redsys's tries (ADR 0017): one row per try to pay on Redsys's page, written before comandes hands out its page.
-- `ref` is ours, in URLs (comandes' page `/v1/redsys/pay/{ref}`, the return `/v1/redsys/return/{ref}/…`): `RDS` and
-- 17 random capitals and digits. `redsys_order` is Redsys's order number (`Ds_Merchant_Order`), new for every try
-- because Redsys refuses one twice: Redsys's notification names only it. `description` is what Redsys's page shows.
-- `return_url` is sealed (src/auth/sealed.ts): a pay link's return URL carries its pay token. comandes' page posts
-- the form once (`opened_at`), and not after `expires_at`. The event's provider itself is in `events.settings`
-- (`onlinePaymentProvider`, absent meaning the default: Redsys where it's set up, else Stripe).
CREATE TABLE redsys_refs (
  ref TEXT PRIMARY KEY,
  redsys_order TEXT NOT NULL UNIQUE,
  event_id TEXT NOT NULL REFERENCES events (id),
  order_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  description TEXT NOT NULL,
  return_url TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  opened_at TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
