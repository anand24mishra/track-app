import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEngine } from '../src/sync/engine.ts';
import { applyRecords, getMeta, loadSnapshot } from '../src/sync/store.ts';
import type { Active, Build } from '../src/sync/store.ts';
import { fakeServer, json } from './fakeServer.ts';
import { openNodeDb } from './nodeDb.ts';
import { shapeA, shapeB } from './records.ts';

const URL_A = 'http://a.test';
const row = (n: number, over = {}) =>
  shapeA({ id: `t${n}`, occurred_at: `2026-02-${String(28 - n).padStart(2, '0')}T08:00:00Z`, amount_minor: 100 * (n + 1), ...over });
const rows = (count: number) => Array.from({ length: count }, (_, n) => row(n));

async function setup(server = fakeServer(rows(10)), db?: Awaited<ReturnType<typeof openNodeDb>>) {
  db ??= await openNodeDb();
  const waits: number[] = [];
  const seen: string[][] = [];
  const engine = createEngine({
    db,
    fetch: server.fetch,
    sleep: async (ms) => void waits.push(ms),
    onData: () => seen.push([]),
  });
  return { server, db, engine, waits, seen };
}

const visible = async (db: Awaited<ReturnType<typeof openNodeDb>>) => {
  const snapshot = await loadSnapshot(db);
  return new Map(snapshot.records.map((r) => [String(r.id), r]));
};
const ids = async (db: Awaited<ReturnType<typeof openNodeDb>>) => [...(await visible(db)).keys()].sort();
const allIds = (n: number) => rows(n).map((r) => r.id).sort();

describe('full sync', () => {
  it('stores each row once although pages overlap', async () => {
    const { engine, db, server } = await setup();
    expect(await engine.sync(URL_A, 'launch')).toBe(true);
    expect(server.requests.filter((r) => r.startsWith('/v1/transactions?')).length).toBeGreaterThan(4);
    expect(await ids(db)).toEqual(allIds(10));
    expect((await loadSnapshot(db)).complete).toBe(true);
  });

  it('applies updates, deletions and new rows from the change feed', async () => {
    const server = fakeServer(
      [row(0, { status: 'PENDING' }), row(1), row(2)],
      [
        row(0, { amount_minor: 999, updated_at: '2026-03-01T00:00:00Z' }),
        { id: 't1', deleted: true, updated_at: '2026-03-01T00:00:00Z' },
        row(7),
        // a replay of the original pending version, arriving last
        row(0, { status: 'PENDING' }),
      ],
    );
    const { engine, db } = await setup(server);
    await engine.sync(URL_A, 'launch');
    const v = await visible(db);
    expect([...v.keys()].sort()).toEqual(['t0', 't2', 't7']);
    expect(v.get('t0')).toMatchObject({ amount_minor: 999, status: 'POSTED' });
  });
});

describe('the latest truth wins', () => {
  const at = (updated_at: string, amount_minor = 1) => shapeA({ id: 'x', updated_at, amount_minor });
  const gone = (updated_at: string) => ({ id: 'x', deleted: true, updated_at });
  const apply = async (...records: object[]) => {
    const db = await openNodeDb();
    for (const r of records) await db.transaction((tx) => applyRecords(tx, 1, [r]));
    const [saved] = await db.all<{ raw: string | null; deleted: number }>('SELECT raw, deleted FROM txn');
    return saved.deleted ? 'deleted' : JSON.parse(saved.raw!).amount_minor;
  };
  const T1 = '2026-01-01T00:00:00Z';
  const T2 = '2026-01-02T00:00:00Z';

  it('keeps the newer version in either arrival order', async () => {
    expect(await apply(at(T1, 1), at(T2, 2))).toBe(2);
    expect(await apply(at(T2, 2), at(T1, 1))).toBe(2);
  });
  it('ignores a replay with the same timestamp', async () => {
    expect(await apply(at(T1, 1), at(T1, 5))).toBe(1);
  });
  it('never resurrects a deleted row with an older copy', async () => {
    expect(await apply(at(T1), gone(T2), at(T1))).toBe('deleted');
    expect(await apply(gone(T2), at(T1))).toBe('deleted');
    expect(await apply(gone(T2), shapeB({ id: 'x' }))).toBe('deleted');
  });
  it('lets a deletion win a tie but not beat a newer version', async () => {
    expect(await apply(at(T1), gone(T1))).toBe('deleted');
    expect(await apply(at(T2, 2), gone(T1))).toBe(2);
  });
  it('treats a row with no updated_at as the oldest version', async () => {
    const old = shapeB({ id: 'x', amount: '9.00' });
    expect(await apply(old, at(T1, 3))).toBe(3);
    const db = await openNodeDb();
    for (const r of [at(T1, 3), old]) await db.transaction((tx) => applyRecords(tx, 1, [r]));
    const [saved] = await db.all<{ raw: string }>('SELECT raw FROM txn');
    expect(JSON.parse(saved.raw).amount_minor).toBe(3);
  });
});

describe('incremental sync', () => {
  const synced = async () => {
    const s = await setup(fakeServer(rows(6)));
    await s.engine.sync(URL_A, 'launch');
    s.server.requests.length = 0;
    return s;
  };

  it('asks only for changes', async () => {
    const { engine, server } = await synced();
    expect(await engine.sync(URL_A, 'timer')).toBe(true);
    expect(server.requests).toEqual(['/v1/accounts', '/v1/transactions/changes?since=st_after&limit=100']);
  });

  it('keeps every row and the old token when it fails', async () => {
    const { engine, server, db } = await synced();
    server.fault = (url) => (url.pathname.endsWith('changes') ? 'offline' : undefined);
    expect(await engine.sync(URL_A, 'timer')).toBe(false);
    expect(engine.getState()).toMatchObject({ phase: 'failed', error: "Can't reach the server" });
    expect(await ids(db)).toEqual(allIds(6));
    expect((await getMeta<Active>(db, 'active'))!.token).toBe('st_after');
  });

  it('rebuilds after a 410 while the old rows stay on screen', async () => {
    const s = await synced();
    const { server, db } = s;
    server.token = 'st_new';
    server.nextToken = 'st_new_after';
    server.rows = [row(1), row(2), row(8), row(9)];
    const during: string[][] = [];
    const engine = createEngine({ db, fetch: server.fetch, sleep: async () => {} });
    server.fault = (url) => {
      if (url.pathname === '/v1/transactions') void ids(db).then((x) => during.push(x));
    };
    expect(await engine.sync(URL_A, 'timer')).toBe(true);
    expect(during.length).toBeGreaterThan(0);
    for (const snapshot of during) expect(snapshot).toEqual(allIds(6));
    expect(await ids(db)).toEqual(['t1', 't2', 't8', 't9']);
  });

  it('notices replaced data even when the token is still accepted', async () => {
    const { engine, server, db } = await synced();
    server.rows = [row(20), row(21)]; // same tokens, different rows
    expect(await engine.sync(URL_A, 'manual')).toBe(true);
    expect(await ids(db)).toEqual(['t20', 't21']);
  });
});

describe('interrupted downloads', () => {
  /** Fails every request from the nth list page on. */
  const dieAtPage = (server: ReturnType<typeof fakeServer>, page: number) => {
    let pages = 0;
    server.fault = (url) => (url.pathname === '/v1/transactions' && ++pages >= page ? 'offline' : undefined);
  };

  it('keeps what arrived, then resumes from the saved cursor after a restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'track-'));
    const file = path.join(dir, 'db.sqlite');
    const server = fakeServer(rows(12), [row(30)]);
    dieAtPage(server, 3);
    const first = await setup(server, await openNodeDb(file));
    expect(await first.engine.sync(URL_A, 'launch')).toBe(false);
    expect((await ids(first.db)).length).toBe(5);
    expect((await loadSnapshot(first.db)).complete).toBe(false);
    const saved = (await getMeta<Build>(first.db, 'build'))!;
    expect(saved.cursor).toBe('4');
    first.db.close(); // the app is killed

    server.fault = undefined;
    server.requests.length = 0;
    const second = await setup(server, await openNodeDb(file));
    expect(await second.engine.sync(URL_A, 'launch')).toBe(true);
    expect(server.requests[1]).toBe('/v1/transactions?limit=100&cursor=4');
    expect(await ids(second.db)).toEqual([...allIds(12), 't30'].sort());
    second.db.close();
    rmSync(dir, { recursive: true });
  });

  it('commits a page and its cursor together or not at all', async () => {
    const server = fakeServer(rows(9));
    const db = await openNodeDb();
    let pages = 0;
    const broken = {
      ...db,
      transaction: <T>(work: Parameters<typeof db.transaction<T>>[0]) =>
        db.transaction(async (tx) =>
          work({
            all: tx.all,
            run: async (sql, params) => {
              // die after the second page's rows, before its cursor is saved
              if (params?.[0] === 'build' && String(params[1]).includes('"cursor":"4"')) {
                pages++;
                throw new Error('killed');
              }
              return tx.run(sql, params);
            },
          }),
        ),
    };
    const { engine } = await setup(server, broken as typeof db);
    expect(await engine.sync(URL_A, 'launch')).toBe(false);
    expect(pages).toBe(1);
    expect((await ids(db)).length).toBe(3);
    expect((await getMeta<Build>(db, 'build'))!.cursor).toBe('2');
  });

  it('starts again when the saved token has expired, without blanking the screen', async () => {
    const server = fakeServer(rows(12));
    dieAtPage(server, 3);
    const { engine, db } = await setup(server);
    await engine.sync(URL_A, 'launch');
    const before = await ids(db);

    server.token = 'st_new';
    server.nextToken = 'st_new_after';
    const during: number[] = [];
    server.fault = (url) => {
      if (url.pathname === '/v1/transactions') void ids(db).then((x) => during.push(x.length));
    };
    expect(await engine.sync(URL_A, 'timer')).toBe(true);
    expect(Math.min(...during)).toBeGreaterThanOrEqual(before.length);
    expect(await ids(db)).toEqual(allIds(12));
  });

  it('starts again when the saved cursor is rejected', async () => {
    const server = fakeServer(rows(9));
    dieAtPage(server, 3);
    const { engine, db } = await setup(server);
    await engine.sync(URL_A, 'launch');
    server.fault = (url) => (url.searchParams.get('cursor') === '4' ? json({ error: 'invalid_cursor' }, 400) : undefined);
    let rejected = 0;
    const reject = server.fault;
    server.fault = (url, n) => (rejected++ === 1 ? reject(url, n) : undefined);
    expect(await engine.sync(URL_A, 'timer')).toBe(true);
    expect(await ids(db)).toEqual(allIds(9));
  });
});

describe('racing syncs', () => {
  it('joins a sync that is already running', async () => {
    const { engine, server, db } = await setup();
    const [a, b] = [engine.sync(URL_A, 'launch'), engine.sync(URL_A, 'manual')];
    expect(a).toBe(b);
    expect(await a).toBe(true);
    expect(server.requests.filter((r) => r === '/v1/accounts')).toHaveLength(1);
    expect(await ids(db)).toEqual(allIds(10));
  });

  it('lets only the newest run write, even across two engines', async () => {
    const db = await openNodeDb();
    let release!: () => void;
    const slow = fakeServer([row(40), row(41)]);
    const gate = new Promise<void>((r) => (release = r));
    const slowFetch = (async (url: string, init: never) => {
      if (url.includes('/v1/transactions?')) await gate;
      return slow.fetch(url, init);
    }) as typeof fetch;
    const older = createEngine({ db, fetch: slowFetch, sleep: async () => {} });
    const olderRun = older.sync(URL_A, 'launch');
    await new Promise((r) => setTimeout(r, 20));
    const newer = await setup(fakeServer(rows(5)), db);
    expect(await newer.engine.sync(URL_A, 'manual')).toBe(true);
    release();
    expect(await olderRun).toBe(false);
    expect(await ids(db)).toEqual(allIds(5));
  });

  it('cancels the run for the old server when the address changes', async () => {
    const { engine, server, db } = await setup();
    server.fault = (url) => (url.host === 'a.test' ? 'hang' : undefined);
    const old = engine.sync(URL_A, 'launch');
    await new Promise((r) => setTimeout(r, 20));
    expect(await engine.sync('http://b.test', 'settings')).toBe(true);
    expect(await old).toBe(false);
    expect((await getMeta<Active>(db, 'active'))!.source).toBe('http://b.test');
  });
});

describe('unreliable network', () => {
  it('retries 500, 429 and 503, waiting as long as Retry-After says', async () => {
    const server = fakeServer(rows(4));
    server.fault = (_, n) =>
      n === 2 ? json({}, 500) : n === 3 ? json({}, 429, { 'Retry-After': '3' }) : n === 4 ? json({}, 503, { 'Retry-After': '2' }) : undefined;
    const { engine, db, waits } = await setup(server);
    expect(await engine.sync(URL_A, 'launch')).toBe(true);
    expect(waits.slice(1)).toEqual([3000, 2000]);
    expect(waits[0]).toBeLessThan(700);
    expect(await ids(db)).toEqual(allIds(4));
  });

  it('never stores an error body as data', async () => {
    const server = fakeServer(rows(4));
    server.fault = (url) => (url.pathname === '/v1/transactions' ? json({ error: 'internal_error' }, 500) : undefined);
    const { engine, db } = await setup(server);
    expect(await engine.sync(URL_A, 'launch')).toBe(false);
    expect(server.requests.length).toBe(6); // accounts + 5 attempts
    expect(await ids(db)).toEqual([]);
  });

  it('gives up on a request that never answers', async () => {
    const server = fakeServer(rows(2));
    server.fault = () => 'hang';
    const db = await openNodeDb();
    const engine = createEngine({ db, fetch: server.fetch, sleep: async () => {}, timeoutMs: 30, attempts: 2 });
    expect(await engine.sync(URL_A, 'launch')).toBe(false);
    expect(engine.getState().error).toBe('The server is not responding');
  });
});
