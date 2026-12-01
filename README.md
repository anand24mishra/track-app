# Track

My Track screen for the Simplify Money React Native intern assignment. It reads
[track-api-mock](https://github.com/simplify-money/track-api-mock) and shows
every transaction month by month, with search, a detail screen and an offline
copy.

## 1. Run it

You need Node 22.18 or newer and an Android emulator or phone.

**With the APK (the under five minute way).** APK: [ANAND: build link]

```bash
git clone https://github.com/simplify-money/track-api-mock
cd track-api-mock && node server.js      # leave it running, failures on
adb install -r track.apk                 # or open the APK on the phone
```

**From source, one command.** Needs the Android SDK and JDK 17 (`JAVA_HOME`).

```bash
npm install
npm run up                           # emulator
HOST=192.168.1.20 npm run up         # phone on the same Wi-Fi, use your LAN IP
```

`npm run up` clones the mock repo next to this one if it is missing, starts the
server, builds the app and opens it. It is slow the first time: on my 8 GB Mac
the debug build alone took 8 min 37 s and `npm run apk` took 7 min 48 s, so use
the APK if you want to be quick.

`npm run apk` builds a standalone APK into `dist/track.apk`.

Tests: `npm test`. Totals against the checkpoint, with the server running:
`npm run check:totals`.

## 2. Server address

- Android emulator: `http://10.0.2.2:4010`. This is the default, nothing to do.
- Real phone: tap **Server** at the top right, enter `http://<LAN IP>:4010`
  (`ipconfig getifaddr en0` on a Mac), tap **Save and sync**.
- The address is saved on the phone in the app's SQLite database, so it
  survives restarts. Clearing app storage forgets it.
- Building from source, `EXPO_PUBLIC_API_BASE` changes the default
  (`npm run up` sets it from `HOST`).

**Different data.** Start the same server with your folder:

```bash
FIXTURES=/path/to/data node server.js
FIXTURES=/path/to/data npm run check:totals     # compares with that folder's checkpoint.json
```

The app has no ids, merchants, months or totals from the shipped files in it. It
is also checked on a second dataset made by `scripts/make-alt-fixtures.mjs`.

## 3. Expo, and why

Expo (SDK 58) with a generated native project, built locally. SQLite, routing
and network state come ready, and Gradle still gives a normal APK without an
account. Bare React Native meant more native setup for nothing this screen
needs. [ANAND: confirm, in your own words]

## 4. How it fits together

```
mock API
  -> src/sync/api.ts      timeout, retry, Retry-After
  -> src/sync/engine.ts   full sync, resume, changes, 410, one run at a time
  -> src/sync/store.ts    SQLite: raw records by (generation, id), tombstones
  -> src/domain/          normalise, money, IST months, transfers, totals, search
  -> src/state/           when to sync, what the screens get
  -> src/app/, src/ui/    list, detail, server screen
```

`domain`, `sync` and `state` do not import React. The tests run the same code and
the same SQL as the phone, with `node:sqlite` in place of `expo-sqlite`.

## 5. Decision log

1. **Expo, not bare.** Reason above. Rejected Expo Go as delivery because the
   assignment asks for an Android build. Sure.
2. **SQLite holding the raw records.** Rejected AsyncStorage, which cannot save a
   page and its cursor in one transaction. Rejected parsed columns, because a
   field I read wrongly would be baked into storage. Cost: every read parses
   every row. Fairly sure.
3. **Read fields, not ids, to handle the two shapes.** A numeric id looks like
   it means the older shape, but 3 numeric ids come back from the change feed in
   the newer one. Rejected choosing a parser by id format. Sure.
4. **Merge by id.** 47 of 47 following pages start with the previous page's last
   row. Rejected dropping the first row by position, which breaks if the quirk
   changes. Sure.
5. **Newest `updated_at` wins and deletions stay as tombstones.** The feed has a
   replay and a stale version. Without the guard 12 of 13 months matched, with it
   13 of 13. A row with no `updated_at` counts as oldest, which is my
   assumption. Fairly sure.
6. **A re-download is built beside the visible data** and swapped in one commit,
   and each page commits with its cursor. Rejected clearing the table first.
   Only the very first download shows partial rows, labelled incomplete. Sure.
7. **15 second timeout, 5 attempts, Retry-After obeyed.** I rejected a timeout
   under the 4.2 s slow page: it throws away answers that were about to arrive,
   and on a slow phone network nothing might finish. Cost: a dead connection can
   take 15 s to notice. Medium. [ANAND: agree?]
8. **IST months by fixed offset**, no Intl and no device timezone. 42 rows change
   month between UTC and IST, and UTC months matched 0 of 14. Tests run in a New
   York timezone. Sure.
9. **Own transfers from bank fields only** (`counterparty.type OWN_ACCOUNT`, or
   `linked_account` that is my account). Rejected category and merchant text: 44
   `TRANSFERS_OUT` rows are payments to another person. If a bank sends neither
   field, the transfer gets counted. Medium.
10. **Totals come from rows, not `/v1/summary/months`.** The summary is
    reproduced exactly (14 of 14 months) by UTC months with transfers and pending
    counted and no changes applied, so it disagrees with the checkpoint. Sure.

[ANAND: replace or add the entry where you changed your mind]

## 6. What the data made me decide

Counts come from `node scripts/profile.mjs` on the shipped data.

| Seen | Chosen | With more time |
|---|---|---|
| 2394 rows in one shape, 2281 in another | One internal model | Report unknown fields |
| Pages overlap, 47 of 47 | Merge by id | |
| 2 groups identical except id | Keep both | Ask if the bank duplicates |
| 68 rows share a timestamp | Order by time then id | |
| 42 rows differ in month between UTC and IST | IST | |
| 25 own-transfer pairs including card bills, none one-sided | Not spending or income | Flag a lone side |
| 44 transfers to a person | Spending | Let the user mark their own |
| 25 pending rows, none left after changes | Shown, summed separately, not counted. The checkpoint cannot confirm this: both ways matched 13 of 13 | Ask |
| 19 refunds | Income. Netting them matched 4 of 13 | Show separately |
| 15 USD rows, all with `fx.inr_minor` | Total in rupees with it, show both. If missing, show USD and do not count | |
| 50 changes for 48 ids, 7 deletes, 18 new, 1 replay, 1 stale | `updated_at` guard, tombstones | |
| 3 late rows dated 30 Aug to 1 Sep | Past months are recomputed | Tell the user a month changed |
| 3 rows without a category | "Not categorised" | |
| Emoji, Devanagari, mixed case, `SWIGGY*BANGALORE` | Search folds case, symbols, emoji and Latin accents, keeps Indian vowel marks | Match Latin typing to Devanagari |
| A 164 character merchant with long numbers | One line in the list, full in detail | Mask long numbers |
| Amounts from 0.50 to 12,34,567.89 | Integer paise, own Indian grouping | |
| Only POSTED and PENDING | Any other status is shown, not counted | |
| `sync_token` is a row count underneath | Treated as opaque. Launch and manual refresh also look for unknown ids on the newest page | A dataset version from the server |

## 7. Review of PR #412

Request changes. In order of importance, line numbers from `review/`. The
unmodified hook was run against the mock server with `scripts/pr412/run.mjs`.

1. **BLOCK.** `useTransactions.ts:57`. Older rows have no `occurred_at`, so
   `.slice` throws at row 2395 and the screen goes down while rendering.
2. **BLOCK.** `useTransactions.ts:30-33`. No `res.ok` check. A 429 or 500 body
   becomes data, `transactions` turns `undefined` and `groupByMonth` throws.
3. **BLOCK.** `useTransactions.ts:34-36`, `TrackScreen.tsx:31`. One failed page
   wiped 250 rows to 0, and the error never clears.
4. **BLOCK.** `useTransactions.ts:63-66`. Totals cover only loaded rows, count own
   transfers and pending, add USD cents as rupees, use floats and show no income.
   October read 20,114.55 against 1,09,784.98.
5. **BLOCK.** `useTransactions.ts:32`. The re-sent boundary row is appended: 4
   duplicate ids after five pages.
6. **BLOCK.** `useTransactions.ts:57`, `TrackScreen.tsx:40`. UTC months, and
   `new Date('2026-03')` shows February on a phone set to New York.
7. **BLOCK.** `useTransactions.ts:26-49`. Overlapping loads: the same URL was
   requested twice, and a slow `loadMore` overwrote a newer refresh.
8. **LET THROUGH**, with a follow-up before release. No change feed and nothing
   offline, so updates and deletes never arrive.
9. **BLOCK.** `useTransactions.ts:6`. `10.0.2.2` over plain HTTP only works on an
   emulator.
10. **LET THROUGH.** `TrackScreen.tsx:24-36`. Index keys and regrouping on every
    render.

For the first approver: none of this shows in a diff plus one look at the first
screen. It shows with failures on, after scrolling into older rows, and by
comparing a month with the checkpoint. There are also no tests.
[ANAND: confirm each block or let through call]

**My app against the same list:**

| # | Here | Test |
|---|---|---|
| 1 | Both shapes normalised | `domain.test.ts` "same transaction from either" |
| 2 | Status and body checked, retried | `sync.test.ts` "never stores an error body" |
| 3 | Rows stay, banner explains | `sync.test.ts` "keeps every row and the old token" |
| 4 | Integer paise over full history | `domain.test.ts` money and totals, `check:totals` |
| 5 | Merged by id | `sync.test.ts` "stores each row once" |
| 6 | IST | `domain.test.ts` "changes month at midnight in India" |
| 7 | One run at a time | `sync.test.ts` "racing syncs" |
| 8 | Changes applied, saved on phone | `sync.test.ts` "the latest truth wins" |
| 9 | Address editable. **Still plain HTTP**, because the mock has no TLS | `app.test.ts` "server address" |
| 10 | Keys are ids and months | `domain.test.ts` "unique keys" |

## 8. Stretch: sync that holds up

- Killed mid-download: every page commits with the cursor after it, so a restart
  continues from the stored rows.
- Expired token (410) or rejected cursor: downloads again beside the visible data.
- Two syncs: a second request joins the first. A change of server cancels it.
  Every write checks it belongs to the newest run.
- Server down or offline: rows stay, the banner says why and when it last synced.
- Retries on launch, return to the app, network return, pull, and every 60 s
  while open. There is no sync while the app is closed.

Evidence: the tests in `sync.test.ts` and `server.test.ts` (which kills the real
mock server mid-download), and scripts `05`, `07` and `08` in `scripts/adb/`.

**On the emulator** (Pixel 8 profile, Android 15, release APK, failures on),
final run of every scenario:

| Scenario | Result |
|---|---|
| 01 empty cache, full download | 4686 rows, each id once, header equals checkpoint |
| 02 scroll everything | 13 headers equal the checkpoint; 2 of 1739 frames janky (the older "legacy" count says 40.83%) |
| 03 search with network off | pass |
| 04 every field of a USD row and an own transfer | pass |
| 05 server killed mid-download | killed at 1090 rows, resumed from the saved cursor, 4686 at the end |
| 06 aeroplane mode, force stop, relaunch, reconnect | cached totals offline, synced again after |
| 07 token expired by new data | old totals stayed during the re-download |
| 08 pull and resume during a sync | one sync run |
| 09 second dataset | 4694 rows, 14 months equal its checkpoint. The scroll step failed once on a busy machine (a fast injected swipe opened a row) and passed on rerun |
| 10 server killed during a re-download | old data stayed, resumed |

## 9. AI disclosure

I used Claude Code (Claude Opus 5.5 for planning and a first look at the data,
Claude Sonnet 5.5 after that). It wrote close to all of this repository: the
profiling script, the PR harness and review draft, the app, the tests, the build
and device scripts and the draft of this README. It also ran them on an emulator.
[ANAND: say exactly what you decided, read, changed and tested yourself]

**One case where its output was wrong.** The list used FlashList's default of
holding the scroll position when rows change:

```tsx
<FlashList data={items} stickyHeaderIndices={headers} />
```

All unit tests passed. On the emulator, after the server's data was replaced, a
new month (November) had been inserted above the screen. The list still started
at October, so the newest transactions were invisible. Final version:

```tsx
const [atTop, setAtTop] = useState(true);
<FlashList
  maintainVisibleContentPosition={{ disabled: atTop }}
  onScroll={(e) => setAtTop(e.nativeEvent.contentOffset.y < 8)}
/>
```

The difference: scrolled down, a sync still does not move you; at the top, new
rows appear. The device script for the expired token caught it and passes now.
[ANAND: if you have a case where your own version beat the AI's, put it here]

## 10. Unfinished

- `npm run up` was checked only as far as a successful build. The emulator shut
  down on this machine before it could install, on both tries. The device tests
  used the release APK. [ANAND: run it once and delete this line if it works]
- Tested on one emulator (Pixel 8 profile, Android 15, arm64). Not on a real
  phone yet, and not on iOS. [ANAND: update after your phone run]
- Frame timings are from an emulator. FlashList was not compared with FlatList.
- The mock sends no new changes after a full sync, so live updates and deletes
  are covered by tests, not seen on the device.
- If the server's data changed values while keeping the same ids and token, the
  app would not notice.
- Plain HTTP is allowed. A shipped build should require HTTPS.
- The APK is signed with the debug key.
- Every refresh of the list re-reads and parses all rows.
- No TalkBack pass. Rows and headers have spoken labels, checked only in the UI
  dump.
- Search does not match English typing to Devanagari names.

## 11. Tests

```bash
npm test                  # everything, includes the real mock server (about a minute)
npm run test:fast         # without the real server
npm run typecheck
npm run check:mutations   # breaks the code 11 ways and expects a failure each time
```

| File | Protects |
|---|---|
| `tests/domain.test.ts` | Both shapes, exact money, Indian grouping, IST months, transfers, totals, search |
| `tests/sync.test.ts` | Duplicates, change order, deletes, resume, 410, racing syncs, retries |
| `tests/app.test.ts` | Row and status wording, detail fields, offline start, reconnect |
| `tests/server.test.ts` | Real mock server killed mid-download, ends on the checkpoint |
| `tests/routes.test.ts` | A real launch crash: screens in a folder the router ignored |

`tests/server.test.ts` needs the mock repo. It looks in `../track-api-mock`, or
set `MOCK_DIR`. It runs as part of `npm test` when the folder is there and shows
as skipped when it is not. To run it alone and see its name:

```bash
git clone https://github.com/simplify-money/track-api-mock ../track-api-mock
npx vitest run tests/server.test.ts --reporter=verbose
```

Device scenarios, with an emulator running and the app installed:
`scripts/adb/01-cold-launch.sh` to `09-other-dataset.sh`.
