-- Each phone's own push token (docs/plan-expo-cloud.md, ADR 0016): the API sends to Apple (APNs) or Google (FCM)
-- itself, from the room's alarm, instead of through Expo Push. One row per device; `app_id` is the bundle id or package
-- (the APNs topic), and `apns_environment` says which APNs host takes the token (`development` for development-signed
-- iPhone builds). `expo_push_tokens` stays until the cut on 28 Dec, for phones that haven't sent their own token yet and
-- as the `PUSH_SENDER=expo` fallback.
CREATE TABLE device_push_tokens (
  device_id TEXT PRIMARY KEY REFERENCES devices (id),
  provider TEXT NOT NULL CHECK (provider IN ('apns', 'fcm')),
  token TEXT NOT NULL UNIQUE,
  app_id TEXT NOT NULL,
  apns_environment TEXT CHECK (apns_environment IN ('production', 'development')),
  member_id TEXT REFERENCES members (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE INDEX device_push_tokens_member ON device_push_tokens (member_id);
