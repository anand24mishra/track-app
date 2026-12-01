// End to end: the real mock server as a child process, with its injected
// failures and delays, driven by the app's sync engine. Takes about a minute.
//
// MOCK_DIR  the mock repository (default ../track-api-mock)
// FIXTURES  passed through to the server; its checkpoint.json is the answer key
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseDecimal } from '../src/domain/money.ts';
import { normalize } from '../src/domain/normalize.ts';
import { monthTotals } from '../src/domain/totals.ts';
import { createEngine } from '../src/sync/engine.ts';
import { getMeta, loadSnapshot } from '../src/sync/store.ts';
import type { Build } from '../src/sync/store.ts';
import { openNodeDb } from './nodeDb.ts';

const mock = process.env.MOCK_DIR ?? path.resolve(import.meta.dirname, '../../track-api-mock');
const fixtures = process.env.FIXTURES ?? path.join(mock, 'fixtures');
const port = 4100 + (process.pid % 800);
const base = `http://127.0.0.1:${port}`;
let child: ChildProcess | undefined;
const log: string[] = [];

async function start() {
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), FIXTURES: fixtures };
  delete env.SM_CALM;
  child = spawn(process.execPath, [path.join(mock, 'server.js')], { env });
  child.stdout!.on('data', (d) => log.push(String(d)));
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/v1/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('mock server did not start');
}

async function stop() {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child!.once('exit', r));
  child.kill('SIGKILL');
  await gone;
}

describe.skipIf(!existsSync(path.join(mock, 'server.js')))('against the real mock server', () => {
  afterAll(stop);

  it(
    'survives the server dying mid-download and ends exactly on the checkpoint',
    async () => {
      const checkpoint = JSON.parse(readFileSync(path.join(fixtures, 'checkpoint.json'), 'utf8'));
      await start();
      const db = await openNodeDb();
      let pages = 0;
      const engine = createEngine({
        db,
        attempts: 3,
        onData: () => {
          if (++pages === 15) void stop();
        },
      });

      expect(await engine.sync(base, 'launch')).toBe(false);
      const partial = await loadSnapshot(db);
      expect(partial.records.length).toBeGreaterThan(500);
      expect(partial.records.length).toBeLessThan(checkpoint.transaction_count);
      const saved = (await getMeta<Build>(db, 'build'))!;
      expect(saved.cursor).not.toBeNull();

      await start(); // a fresh process, so its failures happen again
      expect(await engine.sync(base, 'timer')).toBe(true);
      const snapshot = await loadSnapshot(db);
      const txns = snapshot.records.map((r) => normalize(r, snapshot.accounts)!);
      expect(txns).toHaveLength(checkpoint.transaction_count);
      expect(new Set(txns.map((t) => t.id)).size).toBe(txns.length);

      const ours = Object.fromEntries(monthTotals(txns).map((m) => [m.month, [m.spend, m.income]]));
      const theirs = Object.fromEntries(
        Object.entries<{ spend: string; income: string }>(checkpoint.months).map(([m, v]) => [
          m,
          [parseDecimal(v.spend), parseDecimal(v.income)],
        ]),
      );
      expect(ours).toEqual(theirs);

      // and a second sync is a no-op that still succeeds (the first changes call 503s)
      expect(await engine.sync(base, 'manual')).toBe(true);
      expect((await loadSnapshot(db)).records).toHaveLength(checkpoint.transaction_count);
    },
    180_000,
  );
});
