-- What spans events (ADR 0003, domain.md › Where each thing lives). Everything inside one event lives in that event's
-- EventRoom Durable Object (src/room/schema.ts).
--
-- Conventions: ids are the domain's prefixed ULIDs (TEXT); times are ISO 8601 UTC (TEXT); booleans are 0/1; money is
-- integer cents; lists and small documents are JSON (TEXT), parsed with Zod on every read (src/db/rows.ts).
-- Tables keyed by TEXT are WITHOUT ROWID where nothing else indexes them, so a write is one row, not two.

-- The association's legal identity, shown on the customer legal pages and as each event's seller. One row, edited by
-- admins. Never seeded from the repo (this repo is public).
CREATE TABLE organization (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  address TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  privacy_url TEXT,
  legal_url TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

-- Members: @barrakudesbegur.org accounts (created at their first sign-in) and external members (invited).
CREATE TABLE members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('barrakudes', 'external')),
  admin INTEGER NOT NULL DEFAULT 0 CHECK (admin IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  -- An external member an admin let work at every event.
  permanent_access INTEGER NOT NULL DEFAULT 0 CHECK (permanent_access IN (0, 1)),
  -- HMAC-SHA256(PIN_PEPPER, memberId:PIN), base64url. Only managers need one.
  pin_hash TEXT,
  pin_failures INTEGER NOT NULL DEFAULT 0,
  pin_locked INTEGER NOT NULL DEFAULT 0 CHECK (pin_locked IN (0, 1)),
  -- Backoff: no PIN attempt is checked before this time.
  pin_retry_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_sign_in_at TEXT
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  -- A mirror for listing: the event's EventRoom is the authority on its status and customer ordering.
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  starts_at TEXT,
  ends_at TEXT,
  venue_address TEXT,
  stripe_location_id TEXT,
  default_vat_rate REAL NOT NULL DEFAULT 10,
  -- JSON: { unpaidOrderLimits, customerRateLimits, notices?, customerOrdering }
  settings TEXT NOT NULL,
  sheet_url TEXT,
  copied_from_event_id TEXT REFERENCES events (id),
  opened_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT REFERENCES members (id)
);

CREATE TABLE event_managers (
  event_id TEXT NOT NULL REFERENCES events (id),
  member_id TEXT NOT NULL REFERENCES members (id),
  granted_by TEXT REFERENCES members (id),
  granted_at TEXT NOT NULL,
  PRIMARY KEY (event_id, member_id)
) WITHOUT ROWID;

CREATE INDEX event_managers_by_member ON event_managers (member_id);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  -- The name the member gets at their first sign-in, if Access gives none.
  name TEXT,
  invited_by TEXT NOT NULL REFERENCES members (id),
  permanent INTEGER NOT NULL DEFAULT 0 CHECK (permanent IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  member_id TEXT REFERENCES members (id),
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  ended_at TEXT,
  ended_by TEXT REFERENCES members (id)
);

CREATE INDEX invitations_by_email ON invitations (email);

CREATE TABLE invitation_events (
  invitation_id TEXT NOT NULL REFERENCES invitations (id),
  event_id TEXT NOT NULL REFERENCES events (id),
  PRIMARY KEY (invitation_id, event_id)
) WITHOUT ROWID;

-- A personal device belongs to its member; a shared device is enrolled by a manager for one event and one station,
-- and expires when that event closes.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('personal', 'shared')),
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  name TEXT,
  app_version TEXT,
  member_id TEXT REFERENCES members (id),
  event_id TEXT REFERENCES events (id),
  station_id TEXT,
  enrolled_by TEXT REFERENCES members (id),
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES members (id),
  CHECK (kind = 'personal' OR (event_id IS NOT NULL AND station_id IS NOT NULL))
);

CREATE INDEX devices_by_member ON devices (member_id);

CREATE INDEX devices_by_event ON devices (event_id);

-- comandes' own sessions (ADR 0005): opaque tokens, stored as HMAC-SHA256(SESSION_PEPPER, token). A session belongs
-- to one device; `member_id` is empty for a shared device's session, whose actions name an acting member.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices (id),
  member_id TEXT REFERENCES members (id),
  transport TEXT NOT NULL CHECK (transport IN ('bearer', 'cookie')),
  access_hash TEXT NOT NULL UNIQUE,
  access_expires_at TEXT NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at TEXT NOT NULL,
  -- The refresh token rotated away last, and when: a reuse after the grace period revokes the session.
  previous_refresh_hash TEXT,
  rotated_at TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT
);

CREATE INDEX sessions_by_member ON sessions (member_id);

CREATE INDEX sessions_by_device ON sessions (device_id);

CREATE INDEX sessions_by_previous_refresh ON sessions (previous_refresh_hash);

-- Short-lived tickets for EventSource (`?ticket=`), one use each.
CREATE TABLE stream_tickets (
  hash TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  stream TEXT NOT NULL CHECK (stream IN ('event', 'customer', 'live')),
  -- JSON: who the stream is for (a member session, a shared device, a customer).
  subject TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;

-- One-use approvals from a manager's PIN (`Comandes-Approval`).
CREATE TABLE approvals (
  hash TEXT PRIMARY KEY,
  approver_id TEXT NOT NULL REFERENCES members (id),
  action TEXT NOT NULL,
  event_id TEXT,
  target_id TEXT,
  device_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
) WITHOUT ROWID;

-- Expo push tokens of the member app, per device.
CREATE TABLE expo_push_tokens (
  token TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices (id),
  member_id TEXT REFERENCES members (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

-- The catalog: every product the association sells or has sold. Archived, never deleted.
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- An R2 key under illustrations/ (the drink-token icons in design/icons/ are the starter set).
  icon_key TEXT,
  icon_media_type TEXT,
  -- The card colour token: drink, beer, mix, food, card.
  tone TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  category_id TEXT NOT NULL REFERENCES categories (id),
  alcohol INTEGER NOT NULL DEFAULT 0 CHECK (alcohol IN (0, 1)),
  default_vat_rate REAL NOT NULL DEFAULT 10,
  customer_visible INTEGER NOT NULL DEFAULT 1 CHECK (customer_visible IN (0, 1)),
  allow_notes INTEGER NOT NULL DEFAULT 0 CHECK (allow_notes IN (0, 1)),
  illustration_key TEXT,
  illustration_media_type TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX products_by_category ON products (category_id);

CREATE TABLE variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  name TEXT NOT NULL,
  default_price_cents INTEGER NOT NULL CHECK (default_price_cents >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  illustration_key TEXT,
  illustration_media_type TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE INDEX variants_by_product ON variants (product_id);

CREATE TABLE option_groups (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  name TEXT NOT NULL,
  min_picks INTEGER NOT NULL DEFAULT 0 CHECK (min_picks >= 0),
  -- NULL: no limit.
  max_picks INTEGER CHECK (max_picks IS NULL OR max_picks >= 1),
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE INDEX option_groups_by_product ON option_groups (product_id);

CREATE TABLE options (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES option_groups (id),
  name TEXT NOT NULL,
  default_price_delta_cents INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  illustration_key TEXT,
  illustration_media_type TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE INDEX options_by_group ON options (group_id);

-- Combination illustrations: a variant and/or a set of options, e.g. Combinat · Gin + Tònica → the gin tonic.
CREATE TABLE combinations (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  variant_id TEXT REFERENCES variants (id),
  -- JSON array of option ids.
  option_ids TEXT NOT NULL DEFAULT '[]',
  illustration_key TEXT NOT NULL,
  illustration_media_type TEXT NOT NULL
);

CREATE INDEX combinations_by_product ON combinations (product_id);

-- Purchase-price history: the current purchase price is the latest entry (the warehouse's first piece).
CREATE TABLE purchase_prices (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  from_at TEXT NOT NULL,
  set_by TEXT NOT NULL REFERENCES members (id),
  created_at TEXT NOT NULL
);

CREATE INDEX purchase_prices_by_product ON purchase_prices (product_id, from_at);

-- Apps and servers that use the API. The publishable key (cpk_) isn't secret and is stored as is; the secret key
-- (csk_) only as its hash. `kind = 'firstParty'` is comandes' own customer app, matched by origin with no key.
CREATE TABLE api_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'thirdParty' CHECK (kind IN ('firstParty', 'thirdParty')),
  publishable_key TEXT UNIQUE,
  secret_key_hash TEXT UNIQUE,
  -- The last 4 characters of the secret key, to tell keys apart in the admin.
  secret_key_hint TEXT,
  -- JSON array of origins allowed for CORS, e.g. ["https://quina.barrakudesbegur.org"].
  allowed_origins TEXT NOT NULL DEFAULT '[]',
  -- JSON array of the domain's ApiClientScope.
  scopes TEXT NOT NULL DEFAULT '[]',
  -- Whether its customers get comandes' Web Push (the customer app does; the quina player app doesn't).
  uses_comandes_push INTEGER NOT NULL DEFAULT 0 CHECK (uses_comandes_push IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT REFERENCES members (id)
);

-- Standard Webhooks endpoints. The signing secret must be kept to sign, so it's stored as is (D1 is private).
CREATE TABLE webhook_endpoints (
  id TEXT PRIMARY KEY,
  api_client_id TEXT NOT NULL REFERENCES api_clients (id),
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  -- JSON array of webhook event types.
  event_types TEXT NOT NULL,
  -- JSON array of event ids, or NULL for every event.
  event_ids TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX webhook_endpoints_by_client ON webhook_endpoints (api_client_id);

-- The audit log of what spans events: sign-ins, PIN failures, approvals, denied requests, members, invitations,
-- the catalog, events and API clients. What happens inside an event is in that event's log (its EventRoom), with
-- the same actor fields. Entries are never changed or deleted; tokens, PINs and codes are never logged.
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'denied', 'failed')),
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member', 'customer', 'apiClient', 'system')),
  actor_id TEXT,
  identification TEXT CHECK (identification IS NULL OR identification IN ('session', 'selected', 'pin')),
  approver_id TEXT,
  event_id TEXT,
  device_id TEXT,
  request_id TEXT,
  target_kind TEXT,
  target_id TEXT,
  -- JSON, secrets redacted.
  before TEXT,
  after TEXT,
  reason TEXT
);

CREATE INDEX audit_log_by_event ON audit_log (event_id, id);

CREATE INDEX audit_log_by_actor ON audit_log (actor_id, id);

-- Idempotency keys of the requests that don't go to an EventRoom (those keep theirs in the room). Kept 24 h.
CREATE TABLE idempotency_keys (
  -- Who sent it: a session, a device or an API client, so two callers' keys never collide.
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'done')),
  -- JSON: the stored output, replayed for a retry.
  response TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
) WITHOUT ROWID;

-- comandes' own customer app: same-origin requests map to it, with no publishable key.
INSERT INTO
  api_clients (id, name, kind, publishable_key, allowed_origins, scopes, uses_comandes_push, created_at, updated_at)
VALUES
  (
    'cli_0000000000000000000000cweb',
    'customer-web',
    'firstParty',
    -- Not secret, like every publishable key; the customer app doesn't even need to send it.
    'cpk_0000000000000000000000000000cweb',
    '[]',
    '[]',
    1,
    '2026-11-30T00:00:00.000Z',
    '2026-11-30T00:00:00.000Z'
  );
