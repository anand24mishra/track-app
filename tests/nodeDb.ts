import { DatabaseSync } from 'node:sqlite';
import { serial } from '../src/sync/db.ts';
import type { Db, Queries } from '../src/sync/db.ts';
import { migrate } from '../src/sync/store.ts';

export async function openNodeDb(file = ':memory:'): Promise<Db & { close(): void }> {
  const database = new DatabaseSync(file);
  const direct: Queries = {
    run: async (sql, params = []) => {
      database.prepare(sql).run(...params);
    },
    all: async <T>(sql: string, params: (string | number | null)[] = []) =>
      database.prepare(sql).all(...params) as T[],
  };
  const queue = serial();
  const db = {
    run: (sql: string, params?: (string | number | null)[]) => queue(() => direct.run(sql, params)),
    all: <T>(sql: string, params?: (string | number | null)[]) => queue(() => direct.all<T>(sql, params)),
    transaction: <T>(work: (tx: Queries) => Promise<T>) =>
      queue(async () => {
        database.exec('BEGIN IMMEDIATE');
        try {
          const result = await work(direct);
          database.exec('COMMIT');
          return result;
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      }),
    close: () => database.close(),
  };
  await migrate(db);
  return db;
}
