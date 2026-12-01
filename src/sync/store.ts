import { recordId } from '../domain/normalize.ts';
import { parseTimestamp } from '../domain/time.ts';
import type { Account, RawRecord } from '../domain/types.ts';
import type { Db, Queries, Value } from './db.ts';

// Transactions live in "generations". The screen shows one complete generation
// while a full sync fills the next one beside it; the switch is a single commit.
// So re-downloading everything never blanks or rolls back what the user sees.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS txn (
     gen INTEGER NOT NULL,
     id TEXT NOT NULL,
     updated_at INTEGER,
     deleted INTEGER NOT NULL DEFAULT 0,
     raw TEXT,
     PRIMARY KEY (gen, id)
   )`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

export async function migrate(db: Db): Promise<void> {
  for (const sql of SCHEMA) await db.run(sql);
}

export async function getMeta<T>(q: Queries, key: string): Promise<T | null> {
  const rows = await q.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return rows.length ? (JSON.parse(rows[0].value) as T) : null;
}

export async function setMeta(q: Queries, key: string, value: unknown): Promise<void> {
  if (value === null || value === undefined) {
    await q.run('DELETE FROM meta WHERE key = ?', [key]);
  } else {
    await q.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  }
}

/** The complete generation on screen. */
export type Active = { gen: number; token: string; source: string; syncedAt: number };
/** A full sync in progress: everything needed to resume it after a kill. */
export type Build = {
  gen: number;
  source: string;
  phase: 'list' | 'changes';
  cursor: string | null;
  /** sync_token of the first list page; changes are requested from here. */
  token: string | null;
};

const COLUMNS = 5;
const BATCH = 100;

/**
 * Writes records from a list or changes page. The newest version of a row wins,
 * judged by updated_at:
 *   - a row without updated_at is the oldest possible version;
 *   - an older or equal version never replaces a newer one, so replayed changes
 *     do nothing;
 *   - a deletion stays as a tombstone so an older copy cannot bring the row
 *     back, and it wins a tie.
 * Returns how many records had no usable id.
 */
export async function applyRecords(q: Queries, gen: number, records: unknown[]): Promise<number> {
  const rows: Value[][] = [];
  for (const record of records) {
    const id = recordId(record);
    if (id === null) continue;
    const raw = record as RawRecord;
    const deleted = raw.deleted === true;
    rows.push([gen, id, parseTimestamp(raw.updated_at), deleted ? 1 : 0, deleted ? null : JSON.stringify(raw)]);
  }
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const placeholders = batch.map(() => `(${Array(COLUMNS).fill('?').join(',')})`).join(',');
    await q.run(
      `INSERT INTO txn (gen, id, updated_at, deleted, raw) VALUES ${placeholders}
       ON CONFLICT (gen, id) DO UPDATE SET
         updated_at = excluded.updated_at, deleted = excluded.deleted, raw = excluded.raw
       WHERE (excluded.updated_at IS NOT NULL AND (
                (txn.updated_at IS NULL AND txn.deleted = 0)
                OR excluded.updated_at > txn.updated_at
                OR (excluded.updated_at = txn.updated_at AND excluded.deleted = 1)))
          OR (excluded.updated_at IS NULL AND excluded.deleted = 1)
          OR (excluded.updated_at IS NULL AND txn.updated_at IS NULL AND txn.deleted = 0)`,
      batch.flat(),
    );
  }
  return records.length - rows.length;
}

export type Snapshot = {
  records: RawRecord[];
  accounts: Account[];
  /** false while the very first download is still running. */
  complete: boolean;
  syncedAt: number | null;
};

/** What the screen should show right now, read consistently. */
export function loadSnapshot(db: Db): Promise<Snapshot> {
  return db.transaction(async (tx) => {
    const active = await getMeta<Active>(tx, 'active');
    const gen =
      active?.gen ?? (await getMeta<number>(tx, 'partial')) ?? (await getMeta<Build>(tx, 'build'))?.gen;
    if (gen === undefined) return { records: [], accounts: [], complete: false, syncedAt: null };
    const rows = await tx.all<{ raw: string }>('SELECT raw FROM txn WHERE gen = ? AND deleted = 0', [gen]);
    return {
      records: rows.map((r) => JSON.parse(r.raw) as RawRecord),
      accounts: (await getMeta<Account[]>(tx, `accounts:${gen}`)) ?? [],
      complete: active !== null,
      syncedAt: active?.syncedAt ?? null,
    };
  });
}
