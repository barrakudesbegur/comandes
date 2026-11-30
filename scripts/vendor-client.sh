#!/usr/bin/env bash
# Copies a self-contained build of @comandes/client into another repo (quina-musical), until it's on npm.
#
#   scripts/vendor-client.sh <dest>      e.g. scripts/vendor-client.sh ../quina-musical/vendor/comandes-client
#
# The build is packages/client/dist: ESM plus .d.ts for @comandes/client and @comandes/client/contract, with the
# contract and the domain inlined, and a package.json whose only dependencies are zod and oRPC. The commit it came
# from is in each file's header and in package.json's `gitHead`. In the other repo, depend on it with
# `"@comandes/client": "file:vendor/comandes-client"` and run npm install.
#
# <dest> is replaced, but only if it's empty or an earlier copy of @comandes/client.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $# -ne 1 || -z "$1" ]]; then
  sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
fi
DEST="$1"

if [[ -e "$DEST" && ! -d "$DEST" ]]; then
  echo "vendor-client.sh: $DEST exists and isn't a folder" >&2
  exit 1
fi
if [[ -d "$DEST" && -n "$(ls -A "$DEST")" ]] && ! grep -qs '"name": "@comandes/client"' "$DEST/package.json"; then
  echo "vendor-client.sh: $DEST isn't empty and isn't a vendored @comandes/client: not replacing it" >&2
  exit 1
fi
case "$(cd "$(dirname "$DEST")" 2>/dev/null && pwd)/$(basename "$DEST")" in
  "$ROOT" | "$ROOT"/packages* | "$ROOT"/apps*)
    echo "vendor-client.sh: $DEST is inside comandes' own packages" >&2
    exit 1
    ;;
esac

COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
if [[ -n "$(git -C "$ROOT" status --porcelain -- packages/client packages/contract packages/domain)" ]]; then
  echo "vendor-client.sh: warning: packages/client, contract or domain have uncommitted changes; the header says so" >&2
fi

(cd "$ROOT" && COMANDES_COMMIT="$COMMIT" npm run build --silent -w @comandes/client)

rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$ROOT/packages/client/dist/." "$DEST/"
echo "vendor-client.sh: @comandes/client from comandes $COMMIT is in $DEST"
