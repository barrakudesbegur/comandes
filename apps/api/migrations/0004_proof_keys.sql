-- Each API client's proof key (`cpr_…`), which signs the `customerProof` its customers get: sealed with AES-GCM
-- under a key derived from SESSION_PEPPER (src/auth/sealed.ts), never in clear. Made on first use for clients that
-- predate it, `customer-web` included.
-- From now on webhook_endpoints.secret and previous_secret are sealed the same way
-- (src/integrations/webhooks/secrets.ts); a `whsec_` value written before stays readable until it's rotated.
ALTER TABLE api_clients ADD COLUMN proof_key TEXT;
