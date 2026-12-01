#!/usr/bin/env bash
# Aeroplane mode, kill the app, relaunch, then reconnect. Run after 01.
SCENARIO=${SCENARIO:-06-airplane-restart}
source "$(dirname "$0")/lib.sh"
trap 'airplane disable' EXIT
[ -n "$(server_pid)" ] || server_start
app_stop; logs_clear; app_start; wait_synced 180
header="$(expected_header "$(newest_month)")"
airplane enable
if adb_ shell ping -c1 -W2 10.0.2.2 >/dev/null 2>&1; then say "note: ping to host still answers"; else say "ping to host fails, as expected"; fi
app_stop; logs_clear; app_start
expect "Sync status: Offline. Last synced" "offline indicator with last sync time"
expect "$header" "cached totals match checkpoint.json"
expect ", (paid|received) " "cached rows shown"
shot offline-after-restart
labels | grep "Sync status" | tee -a "$OUT/run.log"
say "waiting 65 s so the last-synced minute must change"; sleep 65
mark="$(date +%s)"
airplane disable
if wait_log "network is back" 40; then pass "app noticed the network"; else fail "no reconnect event"; fi
wait_log "incremental: [0-9]+ changes applied|full sync complete" 90 && pass "synced after reconnect" || fail "no sync after reconnect"
expect "Sync status: Last synced" "online status" 60
expect "$header" "totals unchanged"
shot back-online
labels | grep "Sync status" | tee -a "$OUT/run.log"
check_counts
no_crash; save_log
finish
