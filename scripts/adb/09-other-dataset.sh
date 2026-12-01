#!/usr/bin/env bash
# Scenarios 1, 4 and 2's header check again, on a generated second dataset.
source "$(dirname "$0")/lib.sh"
ALT="$(cd "$(dirname "$0")/../.." && pwd)/local-notes/adb/09-fixtures-alt"
node "$ROOT/scripts/make-alt-fixtures.mjs" "$ALT" "$FIXTURES" || exit 1
rc=0
FIXTURES="$ALT" SCENARIO=09a-alt-cold-launch "$ROOT/scripts/adb/01-cold-launch.sh" || rc=1
FIXTURES="$ALT" SCENARIO=09b-alt-scroll "$ROOT/scripts/adb/02-scroll.sh" || rc=1
FIXTURES="$ALT" SCENARIO=09c-alt-detail QUERY_FX=alt%scloud QUERY_OWN=self%stransfer "$ROOT/scripts/adb/04-detail.sh" || rc=1
PORT="${PORT:-4010}"; pid="$(lsof -tiTCP:$PORT -sTCP:LISTEN)"; [ -n "$pid" ] && kill $pid
exit $rc
