// Downloads everything from a running mock server with the app's own sync engine
// and database code, then compares every month with checkpoint.json.
//
//   npm run check:totals
//
// API_BASE  server URL (default http://localhost:4010)
// FIXTURES  the directory the server was started with, for its checkpoint.json
//           (default ../track-api-mock/fixtures)

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { formatINR, parseDecimal } from '../src/domain/money.ts';
import { normalize } from '../src/domain/normalize.ts';
import { emptyTotals, monthTotals } from '../src/domain/totals.ts';
import type { Txn } from '../src/domain/types.ts';
import { createEngine } from '../src/sync/engine.ts';
import { loadSnapshot } from '../src/sync/store.ts';
import { openNodeDb } from '../tests/nodeDb.ts';

const base = process.env.API_BASE ?? 'http://localhost:4010';
const fixtures = process.env.FIXTURES ?? path.resolve(import.meta.dirname, '../../track-api-mock/fixtures');
const checkpoint = JSON.parse(readFileSync(path.join(fixtures, 'checkpoint.json'), 'utf8'));

const db = await openNodeDb();
const engine = createEngine({ db, log: (m) => console.log(`  [sync] ${m}`) });
const started = Date.now();
if (!(await engine.sync(base, 'launch'))) {
  console.error('sync failed:', engine.getState().error);
  process.exit(1);
}
const snapshot = await loadSnapshot(db);
const txns = snapshot.records.map((r) => normalize(r, snapshot.accounts)).filter((t): t is Txn => t !== null);
console.log(`synced in ${((Date.now() - started) / 1000).toFixed(1)} s\n`);

let failures = 0;
const check = (ok: boolean) => (ok ? 'ok' : (failures++, 'MISMATCH'));
console.log(
  `transactions: ${txns.length}, checkpoint ${checkpoint.transaction_count}, unreadable ${snapshot.records.length - txns.length}  ${check(txns.length === checkpoint.transaction_count)}`,
);
console.log(`distinct ids: ${new Set(txns.map((t) => t.id)).size}  ${check(new Set(txns.map((t) => t.id)).size === txns.length)}\n`);

const ours = new Map(monthTotals(txns).map((m) => [m.month, m]));
const months = [...new Set([...ours.keys(), ...Object.keys(checkpoint.months)])].sort();
console.log('month    ' + 'spend (app)'.padStart(16) + 'diff'.padStart(14) + 'income (app)'.padStart(18) + 'diff'.padStart(14));
for (const month of months) {
  const t = ours.get(month) ?? emptyTotals(month);
  const expected = checkpoint.months[month] ?? { spend: '0', income: '0' };
  const spendDiff = t.spend - parseDecimal(expected.spend)!;
  const incomeDiff = t.income - parseDecimal(expected.income)!;
  console.log(
    `${month}  ${formatINR(t.spend).padStart(15)} ${formatINR(spendDiff).padStart(13)} ${formatINR(t.income).padStart(17)} ${formatINR(incomeDiff).padStart(13)}  ${check(spendDiff === 0 && incomeDiff === 0)}`,
  );
}
console.log(failures ? `\n${failures} check(s) failed` : `\nall ${months.length} months match`);
process.exit(failures ? 1 : 0);
