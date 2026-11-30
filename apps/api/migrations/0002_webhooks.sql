-- Webhook deliveries (W3): one row per delivery attempt, for the admin's «recent deliveries». Kept 7 days; W3
-- prunes it in batches.
CREATE TABLE webhook_deliveries (
  endpoint_id TEXT NOT NULL,
  -- whd_ ULID: sorts by time.
  id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  type TEXT NOT NULL,
  event_id TEXT,
  seq INTEGER,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  response_status INTEGER,
  at TEXT NOT NULL,
  next_attempt_at TEXT,
  PRIMARY KEY (endpoint_id, id)
) WITHOUT ROWID;

-- Secret rotation: for 24 h after a rotation, deliveries are signed with both secrets (contract › rotateWebhookSecret).
ALTER TABLE webhook_endpoints ADD COLUMN previous_secret TEXT;

ALTER TABLE webhook_endpoints ADD COLUMN previous_secret_expires_at TEXT;
