# Shared helpers for the device scenarios. Source this file.
#
# Needs: an emulator or device visible to adb, the app installed, and the mock
# repository next to this one (or MOCK_DIR).
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ADB="${ADB:-$SDK/platform-tools/adb}"
PKG=com.anandmishra.track
MOCK_DIR="${MOCK_DIR:-$ROOT/../track-api-mock}"
FIXTURES="${FIXTURES:-$MOCK_DIR/fixtures}"
PORT="${PORT:-4010}"
OUT="${OUT:-$ROOT/local-notes/adb/${SCENARIO:-adhoc}}"
mkdir -p "$OUT"
SERVER_LOG="$OUT/server.log"
UI="$OUT/.ui.xml"
FAILED=0

say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$OUT/run.log"; }
pass() { say "PASS: $*"; }
fail() { say "FAIL: $*"; FAILED=1; }
finish() { if [ $FAILED = 0 ]; then say "scenario passed"; else say "scenario FAILED"; fi; exit $FAILED; }

adb_() { "$ADB" "$@"; }

server_pid() { lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null; }
server_stop() {
  local pid; pid="$(server_pid)"
  [ -n "$pid" ] && kill -9 $pid && say "mock server killed (pid $pid)"
  while [ -n "$(server_pid)" ]; do sleep 0.2; done
}
# A fresh process, with the injected failures on.
server_start() {
  server_stop
  echo "--- start $(date +%H:%M:%S) FIXTURES=$(basename "$FIXTURES")" >>"$SERVER_LOG"
  # Every stream is redirected so the server never holds the caller's pipe open.
  env -u SM_CALM FIXTURES="$FIXTURES" PORT="$PORT" nohup node "$MOCK_DIR/server.js" >>"$SERVER_LOG" 2>&1 </dev/null &
  for _ in $(seq 50); do curl -sf "http://127.0.0.1:$PORT/v1/health" >/dev/null && return 0; sleep 0.2; done
  fail "mock server did not start"; finish
}

app_clear() { adb_ shell pm clear "$PKG" >/dev/null; }
app_stop() { adb_ shell am force-stop "$PKG"; }
app_start() { adb_ shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; }
app_home() { adb_ shell input keyevent KEYCODE_HOME; }

dump() {
  for _ in 1 2 3 4 5; do
    if adb_ shell uiautomator dump /sdcard/ui.xml 2>/dev/null | grep -q dumped; then
      adb_ pull /sdcard/ui.xml "$UI" >/dev/null 2>&1 && return 0
    fi
    sleep 0.5
  done
  return 1
}
labels() { node "$ROOT/scripts/adb/ui.mjs" "$UI" labels; }
# on_screen <regex>
# A swipe injected quickly on a busy emulator can arrive as press and release with
# no movement between them, which taps the row under the first point. Keep
# swipes at 250 ms or more.
scroll_down() { adb_ shell input swipe 540 1900 540 500 250; }
scroll_up() { adb_ shell input swipe 540 600 540 2000 250; }
on_screen() { dump && labels | grep -Eiq -- "$1"; }
# wait_screen <regex> [seconds]
wait_screen() {
  local end=$((SECONDS + ${2:-30}))
  while [ $SECONDS -lt $end ]; do on_screen "$1" && return 0; sleep 1; done
  return 1
}
# expect <regex> <description> [seconds]
expect() { if wait_screen "$1" "${3:-15}"; then pass "$2"; else fail "$2 (not on screen: $1)"; fi; }
tap() {
  local at
  dump && at="$(node "$ROOT/scripts/adb/ui.mjs" "$UI" find "$1" "${2:-0}")" || { fail "nothing to tap for: $1"; return 1; }
  adb_ shell input tap $at
}
# Saves a screenshot and the matching UI dump under one name.
shot() {
  adb_ exec-out screencap -p >"$OUT/$1.png"
  dump && cp "$UI" "$OUT/$1.xml"
  say "saved $1.png and $1.xml"
}
logs_clear() { adb_ logcat -c; }
applog() { adb_ logcat -d -v time 2>/dev/null | grep -E "ReactNativeJS|AndroidRuntime|ANR in" ; }
save_log() { applog >"$OUT/${1:-logcat}.txt"; say "saved ${1:-logcat}.txt"; }
# wait_log <regex> [seconds]
wait_log() {
  local end=$((SECONDS + ${2:-60}))
  while [ $SECONDS -lt $end ]; do applog | grep -Eq -- "$1" && return 0; sleep 0.5; done
  return 1
}
no_crash() {
  if applog | grep -Eq "FATAL EXCEPTION|AndroidRuntime: |ANR in $PKG"; then fail "crash or ANR in logcat"; else pass "no crash or ANR in logcat"; fi
}
airplane() {
  adb_ shell cmd connectivity airplane-mode "$1"
  sleep 3
  say "airplane mode $1 (device reports: $(adb_ shell cmd connectivity airplane-mode | tr -d '\r'))"
}
expected_count() { node -p "require('$FIXTURES/checkpoint.json').transaction_count"; }
# expected_header <YYYY-MM> -> "March 2026, spent ₹..., earned ₹..."
expected_header() {
  node -e '
    const m = process.argv[2], v = require(process.argv[1]).months[m];
    const inr = (s) => { const [w, f = ""] = s.split("."); const head = w.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ",");
      return "₹" + (w.length > 3 ? head + "," + w.slice(-3) : w) + "." + f.padEnd(2, "0"); };
    const name = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1, 15)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    console.log(`${name}, spent ${inr(v.spend)}, earned ${inr(v.income)}`);
  ' "$FIXTURES/checkpoint.json" "$1"
}
newest_month() { node -p "Object.keys(require('$FIXTURES/checkpoint.json').months).sort().at(-1)"; }
# Waits for the sync that reaches a complete data set, then checks the log's counts.
wait_synced() {
  wait_log "\[track\] done$" "${1:-150}" || { fail "sync did not finish"; return 1; }
  wait_screen "Last synced" 30 || { fail "no 'Last synced' on screen"; shot no-last-synced; return 1; }
}
check_counts() {
  local want got; want="$(expected_count)"
  got="$(applog | grep -o 'screen data: .*' | tail -1)"
  say "app says: $got (checkpoint: $want)"
  if echo "$got" | grep -q "screen data: $want rows, $want distinct ids, complete=true"; then
    pass "$want rows, each id once"
  else fail "row count differs from checkpoint"; fi
}
