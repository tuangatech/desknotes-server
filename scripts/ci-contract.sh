#!/usr/bin/env bash
# Runs `npm run contract` against `npm run dev`, with secrets made up for this run (design 13).
# The tests give the Worker its keys themselves, so only this shows that `npm run dev` has what it needs
# (once it had not: wrangler reads from .dev.vars only the names a config lists). Used by CI, and by hand:
#   bash scripts/ci-contract.sh
# It writes .dev.vars, which git ignores, and refuses to replace one that is there.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -e .dev.vars ]; then
  echo "A .dev.vars is there already: this script would replace it. Move it away first." >&2
  exit 1
fi

secret() { node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"; }
printf 'SESSION_SECRET=%s\nNOTE_KEY_1=%s\nADMIN_EMAILS=admin@example.com\n' "$(secret)" "$(secret)" > .dev.vars

log="$(mktemp)"
server=""
cleanup() {
  [ -n "$server" ] && kill "$server" 2>/dev/null || true
  rm -f .dev.vars
}
trap cleanup EXIT

npm run migrate:local > /dev/null
npm run dev > "$log" 2>&1 &
server=$!

for _ in $(seq 1 90); do
  curl -fs http://127.0.0.1:8099/health > /dev/null && break
  kill -0 "$server" 2>/dev/null || break
  sleep 1
done

if ! curl -fs http://127.0.0.1:8099/health > /dev/null; then
  echo "The local server did not start:" >&2
  cat "$log" >&2
  exit 1
fi

if ! npm run contract; then
  echo "--- server log ---" >&2
  cat "$log" >&2
  exit 1
fi
