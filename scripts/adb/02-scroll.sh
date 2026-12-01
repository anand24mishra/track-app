#!/usr/bin/env bash
# Scrolls the whole history, checks every month header against the checkpoint,
# then measures frames over a fixed number of flings. Run after 01.
SCENARIO=${SCENARIO:-02-scroll}
source "$(dirname "$0")/lib.sh"
[ -n "$(server_pid)" ] || server_start
app_stop; logs_clear; app_start; wait_synced 180
months="$(node -p "Object.keys(require('$FIXTURES/checkpoint.json').months).sort().reverse().join(' ')")"
: >"$OUT/headers.txt"
last=""; same=0
for i in $(seq 1 200); do
  dump && labels | grep -E '^[A-Z][a-z]+ [0-9]{4}, spent' >>"$OUT/headers.txt"
  now="$(labels | md5)"
  if [ "$now" = "$last" ]; then same=$((same + 1)); else same=0; fi
  [ $same -ge 2 ] && break
  last="$now"
  for _ in 1 2 3; do scroll_down; done
  sleep 0.6
done
shot bottom
oldest="$(echo "$months" | awk '{print $NF}')"
tail_re="(paid|received) .*, [0-9]+ $(node -p "new Date(Date.UTC(+'$oldest'.slice(0,4), +'$oldest'.slice(5)-1, 15)).toLocaleString('en-US',{month:'short',year:'numeric',timeZone:'UTC'})")"
expect "^Search by merchant" "still on the list after scrolling"
expect "$tail_re" "reached rows of the oldest month"
sort -u "$OUT/headers.txt" -o "$OUT/headers.txt"
for m in $months; do
  want="$(expected_header "$m")"
  if grep -Fq "$want" "$OUT/headers.txt"; then pass "$want"; else fail "$m header not seen as: $want"; fi
done
say "dumps taken: $i"

# Frame timings: back to the top by relaunching, then flings with no dumps in between.
app_stop; logs_clear; app_start; wait_synced 60; sleep 3
adb_ shell dumpsys gfxinfo "$PKG" reset >/dev/null
for _ in $(seq 40); do scroll_down; sleep 0.4; done
for _ in $(seq 20); do scroll_up; sleep 0.4; done
sleep 1; expect "^Search by merchant" "flings did not leave the list"
adb_ shell dumpsys gfxinfo "$PKG" >"$OUT/gfxinfo.txt"
adb_ shell dumpsys meminfo "$PKG" >"$OUT/meminfo.txt"
shot after-flings
grep -E "Total frames rendered|Janky frames|percentile" "$OUT/gfxinfo.txt" | head -12 | tee -a "$OUT/run.log"
grep -E "TOTAL PSS|TOTAL:" "$OUT/meminfo.txt" | head -3 | tee -a "$OUT/run.log"
no_crash; save_log
finish
