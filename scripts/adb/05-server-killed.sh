#!/usr/bin/env bash
# Kill the server while the first download is running, then bring it back.
SCENARIO=${SCENARIO:-05-server-killed}
source "$(dirname "$0")/lib.sh"
server_stop; : >"$SERVER_LOG"; server_start
app_stop; app_clear; logs_clear; app_start
wait_log "list page: 100 items, [0-9]{4} rows stored" 60 || fail "download did not reach 1000 rows"
server_stop
if wait_log "\\[track\\] failed:" 60; then pass "sync gave up"; else fail "no failure logged"; fi
expect "Can't reach the server" "clear error"
expect "Download not finished: [0-9]+ transactions saved, totals incomplete" "says how much is saved"
expect ", (paid|received) " "downloaded rows still on screen"
shot server-down
saved="$(applog | grep -o '[0-9]* rows stored' | tail -1)"; say "before the kill: $saved"
server_start
tap "Retry sync"
wait_synced 180
if applog | grep -Eq "resuming full sync: phase=list cursor=[A-Za-z0-9]"; then pass "resumed from the saved cursor"; else fail "did not resume"; fi
applog | grep -E "resuming full sync" | tail -1 | tee -a "$OUT/run.log"
check_counts
expect "$(expected_header "$(newest_month)")" "newest month header matches checkpoint.json"
shot recovered
no_crash; save_log
finish
