// The few database operations the app needs. expo-sqlite implements it on the
// phone and node:sqlite in tests, so tests run the same SQL as the app.

export type Value = string | number | null;

export interface Queries {
  run(sql: string, params?: Value[]): Promise<void>;
  all<T>(sql: string, params?: Value[]): Promise<T[]>;
}

export interface Db extends Queries {
  /** All statements commit together or not at all. Transactions never overlap. */
  transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
}

/** Runs tasks one after another, in the order they were asked for. */
export function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
}
