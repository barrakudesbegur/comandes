-- The update Worker's log of phones (docs/plan-expo-cloud.md › The update Worker's API): one row per install, keyed by
-- EAS-Client-ID (a random per-install UUID that expo-updates sends; not personal data), updated on every manifest
-- request. It answers "who runs what" (GET /admin/clients, the release scripts' `status`).
--
-- Times are ISO 8601 UTC (TEXT). recent_failed_update_ids is a JSON array of update ids (Expo-Recent-Failed-Update-IDs),
-- parsed with Zod on every read (src/clients.ts).
CREATE TABLE clients (
  client_id TEXT PRIMARY KEY NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  runtime_version TEXT NOT NULL,
  current_update_id TEXT,
  embedded_update_id TEXT,
  recent_failed_update_ids TEXT NOT NULL DEFAULT '[]',
  last_seen TEXT NOT NULL
) WITHOUT ROWID;

CREATE INDEX clients_by_last_seen ON clients (last_seen DESC);
CREATE INDEX clients_by_runtime ON clients (platform, runtime_version, last_seen DESC);
