#!/usr/bin/env bash
# The walkthrough's kill step: the data changes, the app re-downloads, the server
# dies halfway, then returns. The old rows must stay throughout. Run after 01.
SCENARIO=${SCENARIO:-10-killed-redownload}
source "$(dirname "$0")/lib.sh"
ALT="$OUT/fixtures-alt"
server_start; app_stop; logs_clear; app_start; wait_synced 180
old="$(expected_header "$(newest_month)")"
node "$ROOT/scripts/make-alt-fixtures.mjs" "$ALT" "$FIXTURES" | tee -a "$OUT/run.log"
FIXTURES="$ALT"; server_start; logs_clear
scroll_up
wait_log "list page: 100 items, [0-9]{4} rows stored" 90 || fail "re-download did not reach 1000 rows"
server_stop
if wait_log "\\[track\\] failed:" 60; then pass "sync gave up"; else fail "no failure logged"; fi
expect "Can't reach the server" "clear error"
expect "$old" "old totals still on screen"
shot server-down
server_start; tap "Retry sync"; wait_synced 180
if applog | grep -Eq "resuming full sync: phase=list cursor=[A-Za-z0-9]"; then pass "resumed from the saved cursor"; else fail "did not resume"; fi
check_counts
expect "$(expected_header "$(newest_month)")" "new data's newest month matches its checkpoint"
shot recovered
no_crash; save_log
finish
