#!/usr/bin/env bash
# The server comes back with a different dataset, so the stored token gets 410.
# Old rows must stay visible until the new download is complete. Run after 01.
SCENARIO=${SCENARIO:-07-expired-token}
source "$(dirname "$0")/lib.sh"
ALT="$(mktemp -d)/alt"
[ -n "$(server_pid)" ] || server_start
app_stop; logs_clear; app_start; wait_synced 180
old="$(expected_header "$(newest_month)")"
node "$ROOT/scripts/make-alt-fixtures.mjs" "$ALT" "$FIXTURES" | tee -a "$OUT/run.log"
FIXTURES="$ALT"; server_start
logs_clear
adb_ shell input swipe 540 800 540 1800 300
if wait_log "410 sync token expired" 30; then pass "410 handled"; else fail "no 410 in log"; fi
sleep 4
expect "Re-downloading everything" "says it is re-downloading"
expect "$old" "old totals stay on screen during the re-download" 5
shot during-resync
wait_synced 180
check_counts
expect "$(expected_header "$(newest_month)")" "new data's newest month matches its checkpoint"
shot after-resync
no_crash; save_log
rm -rf "$(dirname "$ALT")"
finish
