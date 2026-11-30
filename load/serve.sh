#!/usr/bin/env bash
# Serves a frozen build of apps/api for the load test, beside any `npm run dev -w @comandes/api` on :8787:
# - its own port (default 8788) and inspector port (default 9230);
# - its own local state in load/.wrangler/state (D1, the rooms, R2), so the night starts from nothing;
# - the Worker bundled once into load/.wrangler/build, and apps/api's wrangler.jsonc and .dev.vars copied next to it,
#   so edits to apps/api don't reload it mid-run (wrangler watches its config too; a reload drops every stream and
#   restarts the room, losing its rows-written counters).
# PUBLIC_ORIGIN stays http://localhost:8787 whatever the port: it only names the origin the customer web app's
# requests carry.
#
#   load/serve.sh            build, migrate, serve (Ctrl+C stops it)
#   load/serve.sh --clean    delete load/.wrangler first (a fresh night)
#   PORT=8790 load/serve.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API="$ROOT/apps/api"
OUT="$ROOT/load/.wrangler"
PORT="${PORT:-8788}"
INSPECTOR_PORT="${INSPECTOR_PORT:-9230}"

if [[ "${1:-}" == "--clean" ]]; then rm -rf "$OUT"; fi
if [[ ! -f "$API/.dev.vars" ]]; then
  echo "No apps/api/.dev.vars: cp apps/api/.dev.vars.example apps/api/.dev.vars" >&2
  exit 1
fi
mkdir -p "$OUT/build" "$OUT/assets" "$OUT/state" "$OUT/config"
# A snapshot of the config and the local secrets (load/.wrangler is gitignored; delete it when done).
cp "$API/wrangler.jsonc" "$OUT/config/wrangler.jsonc"
install -m 600 "$API/.dev.vars" "$OUT/config/.dev.vars"

cd "$API"
echo "Bundling apps/api…"
npx wrangler deploy --dry-run --outdir "$OUT/build" > "$OUT/build.log" 2>&1 || { cat "$OUT/build.log" >&2; exit 1; }
rm -f "$OUT/build/index.js.map" "$OUT/build/README.md"

echo "Applying the D1 migrations to load/.wrangler/state…"
npx wrangler d1 migrations apply DB --local --persist-to "$OUT/state" > "$OUT/migrate.log" 2>&1 \
  || { cat "$OUT/migrate.log" >&2; exit 1; }

echo "Serving on http://localhost:$PORT"
# Hundreds of SSE streams: make sure workerd may open enough sockets.
ulimit -n 10240 2> /dev/null || true
# `--config` must be explicit: with a script path and no `--config`, wrangler reads no bindings at all.
exec npx wrangler dev "$OUT/build/index.js" --config "$OUT/config/wrangler.jsonc" --no-bundle \
  --port "$PORT" --inspector-port "$INSPECTOR_PORT" \
  --persist-to "$OUT/state" --assets "$OUT/assets" \
  --log-level "${LOG_LEVEL:-warn}"
