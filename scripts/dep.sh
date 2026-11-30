#!/usr/bin/env bash
# Installs dependencies while holding a repo-wide lock, so parallel agents never run npm at the same time.
#
#   scripts/dep.sh <workspace> [-D] <pkg>…      add packages (exact pins: .npmrc has save-exact)
#   scripts/dep.sh apps/member --expo <pkg>…    add with `npx expo install` (Expo's SDK-compatible versions)
#   scripts/dep.sh <workspace> --remove <pkg>…  remove packages
#   scripts/dep.sh sync                         plain `npm install` (after editing a package.json by hand)
#   scripts/dep.sh npm <args>…                  any other npm command under the lock (`npm dedupe`, `npm rebuild`)
#
# <workspace> is a path (apps/api), a name (@comandes/api) or `root`.
# Any version range a tool wrote (Expo writes `~`) is pinned to the installed version afterwards.
#
# The lock is a directory (mkdir is atomic; macOS has no flock). It records the holder's pid and start time.
# A lock is broken when its holder is dead, or when it is older than DEP_LOCK_STALE seconds (default 900).
# Waiting gives up after DEP_LOCK_WAIT seconds (default 1800).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCK="$ROOT/.dep.lock"
STALE="${DEP_LOCK_STALE:-900}"
WAIT="${DEP_LOCK_WAIT:-1800}"

usage() {
  sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

[[ $# -ge 1 ]] || usage

now() { date +%s; }

# The lock directory's age in seconds (BSD stat on macOS, GNU stat elsewhere).
lock_age() {
  local mtime
  if mtime="$(stat -f %m "$LOCK" 2>/dev/null)" && [[ "$mtime" =~ ^[0-9]+$ ]]; then
    :
  elif mtime="$(stat -c %Y "$LOCK" 2>/dev/null)" && [[ "$mtime" =~ ^[0-9]+$ ]]; then
    :
  else
    mtime="$(now)"
  fi
  echo $(($(now) - mtime))
}

# Breaks the lock only if it is still the one judged stale (same pid and time), so two waiters can't both break
# it and remove the lock a third process has just taken.
break_lock() {
  local pid="$1" time="$2" reason="$3"
  if [[ "$(cat "$LOCK/pid" 2>/dev/null || true)" == "$pid" && "$(cat "$LOCK/time" 2>/dev/null || true)" == "$time" ]]; then
    echo "dep.sh: breaking the install lock: $reason" >&2
    rm -rf "$LOCK"
  fi
}

acquire() {
  local started waited=0 holder_pid holder_time age
  started="$(now)"
  while ! mkdir "$LOCK" 2>/dev/null; do
    holder_pid="$(cat "$LOCK/pid" 2>/dev/null || true)"
    holder_time="$(cat "$LOCK/time" 2>/dev/null || true)"
    if [[ -n "$holder_pid" ]] && ! kill -0 "$holder_pid" 2>/dev/null; then
      break_lock "$holder_pid" "$holder_time" "pid $holder_pid is no longer running"
      continue
    fi
    if [[ "$holder_time" =~ ^[0-9]+$ ]]; then
      age=$(($(now) - holder_time))
      if ((age > STALE)); then
        break_lock "$holder_pid" "$holder_time" "held for ${age}s (more than ${STALE}s) by pid ${holder_pid:-?}"
        continue
      fi
    elif [[ -z "$holder_pid" ]] && (($(lock_age) > 30)); then
      # A holder that never wrote its pid (killed between mkdir and writing). A fresh one gets 30 s to write it.
      break_lock "" "" "it was left empty"
      continue
    fi
    waited=$(($(now) - started))
    if ((waited > WAIT)); then
      echo "dep.sh: gave up after waiting ${waited}s for the lock held by pid ${holder_pid:-?} ($LOCK)" >&2
      exit 1
    fi
    if ((waited % 15 == 0)); then
      echo "dep.sh: waiting for the install lock (held by pid ${holder_pid:-?}, ${waited}s so far)…" >&2
    fi
    sleep 1
  done
  echo "$$" >"$LOCK/pid"
  now >"$LOCK/time"
  trap release EXIT INT TERM HUP
}

release() {
  if [[ "$(cat "$LOCK/pid" 2>/dev/null || true)" == "$$" ]]; then
    rm -rf "$LOCK"
  fi
}

resolve_workspace() {
  local ws="$1"
  case "$ws" in
    root | . | "$ROOT") echo "." ;;
    @comandes/*)
      local dir
      for dir in "$ROOT"/packages/* "$ROOT"/apps/*; do
        if [[ -f "$dir/package.json" ]] && grep -q "\"name\": \"$ws\"" "$dir/package.json"; then
          echo "${dir#"$ROOT"/}"
          return
        fi
      done
      echo "dep.sh: no workspace is named $ws" >&2
      exit 2
      ;;
    *)
      ws="${ws%/}"
      ws="${ws#./}"
      if [[ ! -f "$ROOT/$ws/package.json" ]]; then
        echo "dep.sh: $ws has no package.json" >&2
        exit 2
      fi
      echo "$ws"
      ;;
  esac
}

cd "$ROOT"

if [[ "$1" == "sync" ]]; then
  acquire
  npm install --no-audit --no-fund
  exit 0
fi

if [[ "$1" == "npm" ]]; then
  shift
  [[ $# -ge 1 ]] || usage
  acquire
  npm "$@"
  exit 0
fi

WS="$(resolve_workspace "$1")"
shift

MODE=add
if [[ "${1:-}" == "--expo" ]]; then
  MODE=expo
  shift
elif [[ "${1:-}" == "--remove" ]]; then
  MODE=remove
  shift
fi
[[ $# -ge 1 ]] || usage

acquire

case "$MODE" in
  add)
    if [[ "$WS" == "." ]]; then
      npm install --no-audit --no-fund "$@"
    else
      npm install --no-audit --no-fund --workspace "$WS" "$@"
    fi
    ;;
  remove)
    if [[ "$WS" == "." ]]; then
      npm uninstall --no-audit --no-fund "$@"
    else
      npm uninstall --no-audit --no-fund --workspace "$WS" "$@"
    fi
    ;;
  expo)
    (cd "$WS" && npx expo install "$@")
    ;;
esac

# Pin whatever ranges a tool wrote to the installed versions, then let npm record that in the lockfile.
set +e
node "$ROOT/scripts/pin-exact.ts" "$WS"
pinned=$?
set -e
if ((pinned == 3)); then
  npm install --no-audit --no-fund
elif ((pinned != 0)); then
  exit "$pinned"
fi
