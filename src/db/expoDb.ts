import * as SQLite from 'expo-sqlite';
import { serial } from '../sync/db.ts';
import type { Db, Queries, Value } from '../sync/db.ts';

type Connection = Pick<SQLite.SQLiteDatabase, 'runAsync' | 'getAllAsync'>;

const queries = (c: Connection): Queries => ({
  run: async (sql, params: Value[] = []) => {
    await c.runAsync(sql, params);
  },
  all: <T>(sql: string, params: Value[] = []) => c.getAllAsync<T>(sql, params),
});

export async function openExpoDb(name = 'track.db'): Promise<Db> {
  const connection = await SQLite.openDatabaseAsync(name);
  await connection.execAsync('PRAGMA journal_mode = WAL');
  const direct = queries(connection);
  const queue = serial();
  return {
    run: (sql, params) => queue(() => direct.run(sql, params)),
    all: <T>(sql: string, params?: Value[]) => queue(() => direct.all<T>(sql, params)),
    // The exclusive form keeps other queries out of the transaction.
    transaction: <T>(work: (tx: Queries) => Promise<T>) =>
      queue(async () => {
        let result!: T;
        await connection.withExclusiveTransactionAsync(async (tx) => {
          result = await work(queries(tx));
        });
        return result;
      }),
  };
}
