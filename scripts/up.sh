#!/usr/bin/env bash
# One command: start the mock server, build the dev app, run it on the connected
# Android emulator or phone.
#
#   npm run up                       emulator
#   HOST=192.168.1.20 npm run up     real phone: your computer's LAN IP
#
# MOCK_DIR  the mock repository (default ../track-api-mock, cloned if missing)
# FIXTURES  passed to the server
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MOCK_DIR="${MOCK_DIR:-$ROOT/../track-api-mock}"
PORT="${PORT:-4010}"

[ -d "$MOCK_DIR" ] || git clone https://github.com/simplify-money/track-api-mock "$MOCK_DIR"
if curl -sf "http://127.0.0.1:$PORT/v1/health" >/dev/null; then
  echo "using the mock server already on port $PORT"
else
  (cd "$MOCK_DIR" && PORT="$PORT" exec node server.js >"$ROOT/server.log" 2>&1) &
  server=$!
  trap 'kill $server 2>/dev/null || true' EXIT
  echo "mock server started, log in server.log"
fi
cd "$ROOT"
EXPO_PUBLIC_API_BASE="http://${HOST:-10.0.2.2}:$PORT" npx expo run:android
