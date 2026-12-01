# Track

This is my take on the Track screen for the Simplify Money React Native intern
assignment. It reads
[track-api-mock](https://github.com/simplify-money/track-api-mock), shows every
transaction month by month with what was spent and earned, lets you search by
merchant and open any row, and keeps working with no network.

## 1. Run it

You need Node 22.18 or newer and an Android emulator or phone.

**Fastest, with the APK** (the link is in my submission email):

```bash
git clone https://github.com/simplify-money/track-api-mock
cd track-api-mock && node server.js      # leave it running, failures stay on
adb install -r track.apk                 # or just open the APK on the phone
```

**From source, one command.** You also need the Android SDK and JDK 17
(`JAVA_HOME`).

```bash
npm install
npm run up                           # emulator
HOST=192.168.1.20 npm run up         # phone on the same Wi-Fi, use your LAN IP
```

It clones the mock repo next to this one if needed, starts the server, builds the
app and opens it. The first native build is slow. On my 8 GB Mac the debug build
alone took 8 min 37 s, so use the APK if you are in a hurry.

`npm run apk` makes a standalone APK in `dist/track.apk`. `npm test` runs the
tests. `npm run check:totals` compares a full sync with the checkpoint while the
server is running.

## 2. Server address

- Emulator: `http://10.0.2.2:4010`. It is the default, so there is nothing to do.
- Real phone: tap **Server** at the top right, type `http://<LAN IP>:4010`
  (`ipconfig getifaddr en0` on a Mac), tap **Save and sync**.
- The address is saved in the app's database on the phone. Clearing app storage
  forgets it.
- When building from source, `EXPO_PUBLIC_API_BASE` changes the default.
  `npm run up` sets it from `HOST`.

To try your own data:

```bash
FIXTURES=/path/to/data node server.js
FIXTURES=/path/to/data npm run check:totals     # uses that folder's checkpoint.json
```

Nothing in the app knows the shipped ids, merchants, months or totals.
`scripts/make-alt-fixtures.mjs` builds a second dataset with different values and
its own checkpoint, and the app was checked against that too.

## 3. Why Expo

I went with Expo (SDK 58) and a generated native project that builds on my
machine. This screen needs a database, navigation and network state, and Expo has
all three ready. Gradle still gives a normal APK and no account is needed. Bare
React Native would have meant more native setup without giving this app anything
extra.

## 4. How it fits together

```
mock API
  -> src/sync/api.ts      timeouts, retries, Retry-After
  -> src/sync/engine.ts   full sync, resume, changes, expired token, one run at a time
  -> src/sync/store.ts    SQLite: raw records by (generation, id), tombstones
  -> src/domain/          reading both shapes, money, IST months, transfers, search
  -> src/state/           when to sync and what the screens get
  -> src/app/, src/ui/    list, detail and server screens
```

`domain`, `sync` and `state` have no React in them, so the tests run the same
code and the same SQL as the phone (`node:sqlite` stands in for `expo-sqlite`).

## 5. Decision log

1. **Expo over bare.** Reason above. Expo Go was out because the assignment wants
   an Android build. Sure.
2. **SQLite, storing records exactly as received.** AsyncStorage cannot save a
   page and its cursor together, so a kill could leave them out of step. Parsed
   columns would bake in any field read wrongly. The cost is that every refresh
   parses every row. Fairly sure.
3. **Read whichever field exists, never guess from the id.** Numeric ids look
   like the older shape, but 3 of them come back from the change feed in the newer
   one. Sure.
4. **Merge by id.** Pages overlap: 47 of 47 following pages start with the row
   the last one ended on. Dropping the first row by position would break the day
   that changes. Sure.
5. **Newest `updated_at` wins, deletes are kept as tombstones.** The feed has a
   replayed change and a stale one. Without this check 12 of 13 months matched the
   checkpoint, with it all 13. A row with no `updated_at` is assumed to be the
   oldest. Fairly sure.
6. **A re-download is built beside what you are looking at**, then swapped in one
   step. Clearing first would leave an empty screen if it failed halfway. Only the
   very first download shows partial data, and it says so. Sure.
7. **15 second timeout, 5 tries, Retry-After obeyed.** The plan began with a
   timeout well under the 4.2 s slow page. That was dropped: it throws away an
   answer that is about to arrive, and on a slow phone network nothing might ever
   finish. The cost is that a dead connection can take 15 s to notice. Medium.
8. **India time by a fixed offset.** The phone's timezone is never read. 42 rows
   fall in a different month in UTC, and UTC months matched 0 of 14. Tests run in
   a New York timezone to catch any leak. Sure.
9. **Own transfers come only from the bank's fields** (`counterparty.type
   OWN_ACCOUNT`, or a `linked_account` that belongs to the user). Category and
   merchant text would be wrong: 44 `TRANSFERS_OUT` rows are money sent to
   another person. If a bank sends neither field, that transfer gets counted.
   Medium.
10. **Totals come from the rows, not `/v1/summary/months`.** The summary can be
    reproduced exactly (14 of 14 months) by using UTC months, counting transfers
    and pending rows and ignoring changes. So it does not agree with the
    checkpoint. Sure.

## 6. What the data made me decide

Counts are from `node scripts/profile.mjs` on the shipped data.

| What was there | What the app does | With more time |
|---|---|---|
| Two record shapes, 2394 and 2281 rows | Turns both into one model | Report unknown fields |
| Overlapping pages, 47 of 47 | Merges by id | |
| 2 groups of rows identical apart from id | Keeps both | Ask if the bank duplicates |
| 68 rows sharing a timestamp | Orders by time, then id | |
| 42 rows in a different month in UTC and IST | Uses IST | |
| 25 own-transfer pairs, card bills included, none one-sided | Neither spending nor income | Flag a lone side |
| 44 transfers to a person | Spending | Let the user mark their own |
| 25 pending rows, none left after changes | Shows them with a separate total, does not count them. The checkpoint cannot settle this, both ways matched 13 of 13 | Ask |
| 19 refunds | Income. Netting them matched only 4 of 13 months | Show them separately |
| 15 USD rows, all with `fx.inr_minor` | Totals in rupees, shows both. Without that value, shows USD and leaves it out | |
| 50 changes for 48 ids: 7 deletes, 18 new, 1 replay, 1 stale | `updated_at` check and tombstones | |
| 3 late rows dated 30 Aug to 1 Sep | Recalculates past months | Tell the user a month changed |
| 3 rows with no category | "Not categorised" | |
| Emoji, Hindi, mixed case, `SWIGGY*BANGALORE` | Search ignores case, symbols, emoji and Latin accents, keeps Hindi vowel marks | Find Hindi names from English typing |
| A 164 character merchant full of numbers | One line in the list, all of it in detail | Mask long numbers |
| Amounts from 0.50 to 12,34,567.89 | Whole paise only, Indian grouping written by hand | |
| Only POSTED and PENDING so far | Any other status is shown but not counted | |
| A sync token that is really a row count | Never reads it. On open and pull to refresh, also looks for unknown rows on the newest page | Ask for a data version |

## 7. Review of PR #412

I would request changes. Most important first, line numbers are for `review/`.
The hook was run unchanged against the mock server using
`scripts/pr412/run.mjs`.

1. **BLOCK.** `useTransactions.ts:57`. Older rows have no `occurred_at`, so
   `.slice` throws at row 2395 and the screen crashes while drawing.
2. **BLOCK.** `useTransactions.ts:30-33`. No `res.ok` check. A 429 or 500 body is
   treated as data, `transactions` becomes `undefined` and `groupByMonth` throws.
3. **BLOCK.** `useTransactions.ts:34-36`, `TrackScreen.tsx:31`. One failed page
   took the list from 250 rows to 0, and the error never clears.
4. **BLOCK.** `useTransactions.ts:63-66`. Totals only cover loaded rows, count own
   transfers and pending, add USD cents as rupees, use floats and leave out
   income. October showed 20,114.55 instead of 1,09,784.98.
5. **BLOCK.** `useTransactions.ts:32`. The repeated boundary row is appended, so
   there were 4 duplicate ids after five pages.
6. **BLOCK.** `useTransactions.ts:57`, `TrackScreen.tsx:40`. Months are UTC, and
   `new Date('2026-03')` reads as February on a phone set to New York.
7. **BLOCK.** `useTransactions.ts:26-49`. Loads overlap: the same URL was asked
   for twice, and a slow `loadMore` overwrote a newer refresh.
8. **LET THROUGH**, with a follow-up before release. No change feed and nothing
   saved, so updates and deletes never arrive.
9. **BLOCK.** `useTransactions.ts:6`. `10.0.2.2` over plain HTTP only works on an
   emulator.
10. **LET THROUGH.** `TrackScreen.tsx:24-36`. Index keys and regrouping on every
    render.

To the first reviewer: none of this shows from reading the diff and opening the
first screen. It shows with failures on, after scrolling into older months, and
when a month is compared with the checkpoint. There are also no tests.

**Does my app have the same problems?**

| # | Here | Test |
|---|---|---|
| 1 | Both shapes read | `domain.test.ts` "same transaction from either" |
| 2 | Status and body checked, then retried | `sync.test.ts` "never stores an error body" |
| 3 | Rows stay, a banner explains | `sync.test.ts` "keeps every row and the old token" |
| 4 | Whole paise over the full history | `domain.test.ts` money and totals, `check:totals` |
| 5 | Merged by id | `sync.test.ts` "stores each row once" |
| 6 | India time | `domain.test.ts` "changes month at midnight in India" |
| 7 | One sync at a time | `sync.test.ts` "racing syncs" |
| 8 | Changes applied and saved on the phone | `sync.test.ts` "the latest truth wins" |
| 9 | Address can be edited. **Still plain HTTP**, because the mock has no TLS | `app.test.ts` "server address" |
| 10 | Keys are ids and months | `domain.test.ts` "unique keys" |

## 8. Stretch: sync that holds up

- **Killed mid-download:** each page is saved together with its cursor, so it
  carries on from where the stored rows end.
- **Expired token or rejected cursor:** downloads again while the old data stays
  on screen.
- **Two syncs at once:** the second joins the first. Changing the server cancels
  the old one, and only the newest run can write.
- **Server down or offline:** rows stay, with the reason and the last sync time.
- It syncs on open, on return to the app, when the network comes back, on pull,
  and every 60 s while open. It does not sync while the app is closed.

Results on an emulator (Pixel 8 profile, Android 15, release APK, failures on),
final run of each script in `scripts/adb/`:

| Scenario | Result |
|---|---|
| 01 empty cache, full download | 4686 rows, each id once, header matches checkpoint |
| 02 scroll everything | all 13 headers match; 2 of 1739 frames janky (Android's older "legacy" count says 40.83%) |
| 03 search with network off | pass |
| 04 every field of a USD row and an own transfer | pass |
| 05 server killed mid-download | killed at 1090 rows, resumed from the saved cursor, ended at 4686 |
| 06 aeroplane mode, force stop, reopen, reconnect | cached totals offline, synced again after |
| 07 token expired by new data | old totals stayed during the new download |
| 08 pull and resume during a sync | only one sync ran |
| 09 second dataset | 4694 rows, 14 months match its checkpoint. Scrolling failed once on a busy machine (a fast scripted swipe opened a row) and passed on rerun |
| 10 server killed during a re-download | old data stayed, then resumed |

## 9. AI disclosure

I used Claude Code (Claude Opus 5.5 for planning and a first look at the data,
Claude Sonnet 5.5 for the rest). It wrote almost all of this repository: the
profiling script, the PR review, the app, the tests, the build and device scripts
and this README. It also ran the tests and the emulator scenarios.

My part was the written brief it worked from (the rules, the order of work, the
checks and the device scenarios to run), checking what was missing, and pushing
the repository. I also ran the tests it had run, myself, and got the same
results.

**A case where its output was wrong.** The list kept FlashList's default, which
holds your scroll position when rows change:

```tsx
<FlashList data={items} stickyHeaderIndices={headers} />
```

Every unit test passed. On the emulator, after the server's data changed, a new
November month was added above the screen while the list still started at
October. The newest transactions were invisible. The fixed version:

```tsx
const [atTop, setAtTop] = useState(true);
<FlashList
  maintainVisibleContentPosition={{ disabled: atTop }}
  onScroll={(e) => setAtTop(e.nativeEvent.contentOffset.y < 8)}
/>
```

Now, if you have scrolled down, a sync does not move you, and if you are at the
top, new rows appear. The expired-token device script caught it. Both versions
came from the AI.

## 10. Unfinished

- Tested on one emulator only. Not yet on a real phone, and not on iOS.
- `npm run up` was checked as far as a successful build. The emulator shut down
  before the install on both tries. Device tests used the release APK.
- Frame timings are from an emulator. FlashList was not compared with FlatList.
- The mock sends no new changes after a full sync, so live updates and deletes
  are covered by tests but were not seen on a device.
- If the server's data changed values but kept the same ids and token, the app
  would not notice.
- Plain HTTP is allowed. A real release should require HTTPS.
- The APK is signed with the debug key.
- Every list refresh reads and parses all rows.
- No TalkBack pass. Rows and headers have spoken labels, but they were only
  checked in the screen dump.
- Search does not match English typing to Hindi names.

## 11. Tests

```bash
npm test                  # all of it, including the real mock server (about a minute)
npm run test:fast         # without the real server
npm run typecheck
npm run check:mutations   # breaks the code 11 ways and expects a failure each time
```

| File | What it protects |
|---|---|
| `tests/domain.test.ts` | Both shapes, exact money, Indian grouping, IST months, transfers, totals, search |
| `tests/sync.test.ts` | Duplicates, change order, deletes, resume, expired token, racing syncs, retries |
| `tests/app.test.ts` | Row and status wording, detail fields, offline start, reconnect |
| `tests/server.test.ts` | Real mock server killed mid-download, ends on the checkpoint |
| `tests/routes.test.ts` | A real launch crash: screens in a folder the router ignored |

`tests/server.test.ts` needs the mock repo. It looks in `../track-api-mock`, or
set `MOCK_DIR`. It runs in `npm test` when the folder is there and shows as
skipped when it is not. To run only that one:

```bash
git clone https://github.com/simplify-money/track-api-mock ../track-api-mock
npx vitest run tests/server.test.ts --reporter=verbose
```

Device scenarios, with an emulator running and the app installed, are
`scripts/adb/01-cold-launch.sh` to `10-killed-redownload.sh`.
