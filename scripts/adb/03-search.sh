#!/usr/bin/env bash
# Merchant search in several spellings, with the network off. Run after 01.
SCENARIO=${SCENARIO:-03-search}
source "$(dirname "$0")/lib.sh"
trap 'airplane disable' EXIT
[ -n "$(server_pid)" ] || server_start
app_stop; logs_clear; app_start; wait_synced 180
airplane enable
app_stop; logs_clear; app_start
expect "Offline" "offline indicator"
search() { # <typed> <expected row regex> <name>
  tap "^Search by merchant$"; adb_ shell input text "$1"; sleep 1.5
  expect "$2" "search '$1' finds $3"
  expect "[0-9]+ match" "month headers show a match count"
  shot "$3"
  tap "Clear search"; sleep 0.5
}
search "zomato" "^ZOMATO, paid" lowercase
search "ZoMaTo" "^ZOMATO, paid" mixed-case
search "bangal" "^SWIGGY\\*BANGALORE, paid" partial-word
search "third%swave" "Third Wave Coffee, paid" emoji-merchant
search "swiggybangalore" "^SWIGGY\\*BANGALORE, paid" no-spaces
tap "^Search by merchant$"; adb_ shell input text "qqqqq"; sleep 1.5
expect "No merchant matches" "empty result is explained"; shot no-match
no_crash; save_log
finish
