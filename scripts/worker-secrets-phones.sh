#!/usr/bin/env bash
# Sets the Worker secrets for the phones' own push and update servers (ADR 0016, docs/plan-expo-cloud.md), on
# staging and production, from the files in .secrets/. Run by the user, from the repo root, with their wrangler login:
#   ! scripts/worker-secrets-phones.sh
# It prints only names. Each value goes straight from its file to `wrangler secret put` on stdin.
#   API (apps/api):          APNS_PRIVATE_KEY (the APNs key .p8), FCM_SERVICE_ACCOUNT (the FCM service account JSON)
#   Updates (apps/updates):  PUBLISH_TOKEN (.secrets/updates/<preview|production>/publish-token)
# The update Workers must be deployed first (npm run deploy:<staging|production> -w @comandes/updates).
set -euo pipefail

cd "$(dirname "$0")/.."
root="$PWD"

need() {
  if [[ ! -s "$1" ]]; then
    echo "Missing or empty: $1" >&2
    exit 1
  fi
}

apns="$root/.secrets/apns-AuthKey_VDYG8U4D2F.p8"
fcm="$root/.secrets/fcm-service-account.json"
need "$apns"
need "$fcm"
need "$root/.secrets/updates/preview/publish-token"
need "$root/.secrets/updates/production/publish-token"

put() { # <workspace dir> <env> <name> <file>
  echo "→ $3 on $1 ($2)"
  (cd "$root/$1" && npx wrangler secret put "$3" --env "$2" <"$4" >/dev/null)
}

for env in staging production; do
  put apps/api "$env" APNS_PRIVATE_KEY "$apns"
  put apps/api "$env" FCM_SERVICE_ACCOUNT "$fcm"
done
put apps/updates staging PUBLISH_TOKEN "$root/.secrets/updates/preview/publish-token"
put apps/updates production PUBLISH_TOKEN "$root/.secrets/updates/production/publish-token"

echo "Done. Check with: (cd apps/api && npx wrangler secret list --env <staging|production>)"
