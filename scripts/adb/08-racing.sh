#!/usr/bin/env bash
# Pull to refresh and a background/foreground resume while the first sync runs.
SCENARIO=${SCENARIO:-08-racing}
source "$(dirname "$0")/lib.sh"
server_stop; : >"$SERVER_LOG"; server_start
app_stop; app_clear; logs_clear; app_start
wait_log "list page: 100 items, [0-9]{3} rows stored" 60 || fail "download did not start"
adb_ shell input swipe 540 800 540 1800 300; sleep 1
app_home; sleep 2; app_start; sleep 1
adb_ shell input swipe 540 800 540 1800 300
shot during
wait_synced 180
for r in manual resume; do
  if applog | grep -q "$r: joined the sync already running"; then pass "$r joined the running sync"; else fail "$r did not join"; fi
done
n="$(applog | grep -c 'start (')"; say "sync runs started: $n"
check_counts
shot after
no_crash; save_log
finish
