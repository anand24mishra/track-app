#!/usr/bin/env bash
# A foreign-currency row and an own-account transfer, every field. Run after 01.
# QUERY_FX and QUERY_OWN pick the merchants when the data differs.
SCENARIO=${SCENARIO:-04-detail}
source "$(dirname "$0")/lib.sh"
[ -n "$(server_pid)" ] || server_start
app_stop; logs_clear; app_start; wait_synced 180
open_first() { # <query> <name>
  tap "^Search by merchant$"; adb_ shell input text "$1"; sleep 1.5
  adb_ shell input keyevent KEYCODE_ESCAPE; sleep 0.8
  tap ", (paid|received) "; sleep 1.5
  shot "$2-top"; labels >"$OUT/$2-fields.txt"
  for n in 1 2 3; do
    adb_ shell input swipe 540 1900 540 700 400; sleep 1
    shot "$2-scroll$n"; labels >>"$OUT/$2-fields.txt"
  done
}
need() { if grep -Eq -- "$2" "$OUT/$1-fields.txt"; then pass "$1: $2"; else fail "$1: missing $2"; fi; }
open_first "${QUERY_FX:-openai}" fx
for f in "^Merchant: " "^Amount in rupees: ₹" "^Original amount: USD " "^Direction: " "^Status: " "^In your totals: " \
  "^Date and time: .* IST" "^Category: " "^Account: .*··" "^Bank: " "^Last updated by bank: " "^Transaction id: " \
  "^fx.inr_minor: " "^amount_minor: "; do need fx "$f"; done
adb_ shell input keyevent KEYCODE_BACK; sleep 1; tap "Clear search"; sleep 0.5
open_first "${QUERY_OWN:-self%stransfer}" own
need own "^In your totals: Not counted. This is money moving between your own accounts."
need own "^Other account: .*··"
no_crash; save_log
finish
