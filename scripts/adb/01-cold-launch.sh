#!/usr/bin/env bash
# Empty cache, failures on. Full history must arrive, each row once.
SCENARIO=${SCENARIO:-01-cold-launch}
source "$(dirname "$0")/lib.sh"
server_stop; : >"$SERVER_LOG"; server_start
app_stop; app_clear; logs_clear
app_start
if wait_screen "Downloading your history" 15; then shot downloading; else say "download finished before a mid-way screenshot"; fi
wait_synced 180
check_counts
expect "$(expected_header "$(newest_month)")" "newest month header matches checkpoint.json"
shot synced
for p in "retry .* HTTP 500" "retry .*3000 ms after HTTP 429" "retry .*2000 ms after HTTP 503"; do
  if applog | grep -Eq "$p"; then pass "log shows: $p"; else fail "log lacks: $p"; fi
done
no_crash; save_log
finish
