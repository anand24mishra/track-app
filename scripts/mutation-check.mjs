#!/usr/bin/env node
// Breaks the code on purpose, one change at a time, and checks that a test
// notices. The original file is written back after each run.
//
//   npm run check:mutations
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const mutations = [
  ['lakh grouping becomes thousands', 'src/domain/money.ts', String.raw`(?=(\d{2})+(?!\d))`, String.raw`(?=(\d{3})+(?!\d))`],
  ['months read in UTC', 'src/domain/time.ts', '(5 * 60 + 30) * 60 * 1000', '0'],
  ['decimal amounts go through floats', 'src/domain/money.ts', "const value = Number(m[2] + fraction.slice(0, digits).padEnd(digits, '0'));", 'const value = Math.trunc(parseFloat(`${m[2]}.${fraction}`) * 10 ** digits);'],
  ['pending counted in totals', 'src/domain/totals.ts', "if (t.status === 'PENDING') return", "if (t.status === 'NEVER') return"],
  ['own transfers counted', 'src/domain/totals.ts', "if (t.own) return 'ownTransfer';", ''],
  ['older shape transfer field ignored', 'src/domain/normalize.ts', 'const linked = text(raw.linked_account);', 'const linked = null as string | null;'],
  ['stale versions overwrite newer ones', 'src/sync/store.ts', 'OR excluded.updated_at > txn.updated_at', 'OR 1 = 1'],
  ['expired token not handled', 'src/sync/engine.ts', 'e.status === 410;', 'e.status === 999;'],
  ['second sync cancels the first', 'src/sync/engine.ts', 'if (current && current.baseUrl === baseUrl && !current.controller.signal.aborted) {', 'if (false as boolean) {\n      // @ts-ignore'],
  ['Retry-After ignored', 'src/sync/api.ts', 'const wait = result.retryAfter ??', 'const wait ='],
  ['new download wipes the visible rows', 'src/sync/engine.ts', "'DELETE FROM txn WHERE gen NOT IN (?, ?)', [active?.gen ?? -1, partial ?? -1]", "'DELETE FROM txn WHERE gen NOT IN (?, ?)', [-1, -1]"],
];

let survived = 0;
for (const [name, file, from, to] of mutations) {
  const original = readFileSync(file, 'utf8');
  if (!original.includes(from)) {
    console.log(`SKIPPED   ${name}: text not found in ${file}`);
    survived++;
    continue;
  }
  let result;
  try {
    writeFileSync(file, original.replace(from, () => to));
    result = spawnSync('npx', ['vitest', 'run', '--exclude', 'tests/server.test.ts'], { encoding: 'utf8', timeout: 120_000 });
  } finally {
    writeFileSync(file, original);
  }
  const failed = /Tests\s+(\d+) failed/.exec(result.stdout)?.[1];
  const caught = result.status !== 0;
  if (!caught) survived++;
  console.log(`${caught ? 'caught   ' : 'SURVIVED '} ${name} (${file}): ${failed ?? 0} test(s) failed`);
}
console.log(`\n${mutations.length - survived} of ${mutations.length} caught`);
process.exit(survived ? 1 : 0);
