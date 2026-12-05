-- PAYCOMET's references (ADR 0015): one row per attempt to pay on PAYCOMET's page, made before PAYCOMET is asked for
-- the page. PAYCOMET's notification and the customer's return name only the reference (`order` there, at most 20
-- letters and digits), so this says which event's room, order and payment it is, and where the customer goes back
-- to. `return_url` is sealed (src/auth/sealed.ts): a pay link's return URL carries its pay token. `amount_cents` is
-- what the attempt asked for, for the local fake page and the logs. The event's provider itself is in
-- `events.settings` (`onlinePaymentProvider`, absent meaning Stripe), like its other settings.
CREATE TABLE paycomet_refs (
  ref TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events (id),
  order_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  return_url TEXT NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
