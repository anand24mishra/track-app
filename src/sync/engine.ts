import { ApiError, createApi } from './api.ts';
import type { Api, ApiOptions } from './api.ts';
import type { Db, Queries } from './db.ts';
import { applyRecords, getMeta, setMeta } from './store.ts';
import type { Active, Build } from './store.ts';

export type SyncReason = 'launch' | 'manual' | 'resume' | 'reconnect' | 'timer' | 'settings';

export type SyncState = {
  phase: 'idle' | 'syncing' | 'failed';
  /** Rows received so far by a full download. */
  received: number | null;
  error: string | null;
  /** Records that arrived without a usable id and could not be stored. */
  dropped: number;
};

export type EngineOptions = Omit<ApiOptions, 'baseUrl'> & {
  db: Db;
  now?: () => number;
  /** Called after anything the screen shows has been committed. */
  onData?: () => void;
};

/** Thrown when another run has taken over; its writes are the ones that count. */
class Superseded extends Error {}

const MAX_RESTARTS = 2;
const isExpired = (e: unknown) => e instanceof ApiError && e.status === 410;
/** The server no longer accepts a cursor we saved. */
const isBadCursor = (e: unknown) => e instanceof ApiError && e.status === 400;

export function describe(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return "Can't reach the server";
    if (error.kind === 'timeout') return 'The server is not responding';
    if (error.kind === 'bad_response') return 'The server sent something unreadable';
    return `The server returned an error (${error.status})`;
  }
  return 'Sync failed';
}

export function createEngine(options: EngineOptions) {
  const { db } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => {});
  const onData = options.onData ?? (() => {});

  let state: SyncState = { phase: 'idle', received: null, error: null, dropped: 0 };
  const listeners = new Set<(s: SyncState) => void>();
  const publish = (patch: Partial<SyncState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };

  let current: { promise: Promise<boolean>; controller: AbortController; baseUrl: string } | null = null;
  let runCounter = 0;

  /**
   * Starts a sync, or joins the one already running. Only a change of server
   * cancels a running sync. Resolves true when the data is fully up to date.
   */
  function sync(baseUrl: string, reason: SyncReason): Promise<boolean> {
    if (current && current.baseUrl === baseUrl && !current.controller.signal.aborted) {
      log(`${reason}: joined the sync already running`);
      return current.promise;
    }
    current?.controller.abort();
    const controller = new AbortController();
    const runId = `${now()}-${++runCounter}`;
    const promise = run(baseUrl, reason, runId, controller.signal).finally(() => {
      if (current?.controller === controller) current = null;
    });
    current = { promise, controller, baseUrl };
    return promise;
  }

  async function run(baseUrl: string, reason: SyncReason, runId: string, signal: AbortSignal): Promise<boolean> {
    const api = createApi({ ...options, baseUrl });
    /** Every write goes through here, so a superseded run can write nothing. */
    const write = <T>(work: (tx: Queries) => Promise<T>) =>
      db.transaction(async (tx) => {
        if (signal.aborted || (await getMeta<string>(tx, 'run')) !== runId) throw new Superseded();
        return work(tx);
      });

    publish({ phase: 'syncing', error: null, received: null });
    log(`start (${reason}) ${baseUrl}`);
    try {
      await db.transaction((tx) => setMeta(tx, 'run', runId));
      const accounts = (await api.accounts(signal)).items;
      const before = await write(async (tx) => {
        const active = await getMeta<Active>(tx, 'active');
        const build = await getMeta<Build>(tx, 'build');
        if (active?.source === baseUrl) await setMeta(tx, `accounts:${active.gen}`, accounts);
        return { active, build };
      });

      const { active, build } = before;
      if (build?.source === baseUrl) {
        log(`resuming full sync: phase=${build.phase} cursor=${build.cursor}`);
        await fullSync(api, baseUrl, accounts, build, write, signal);
      } else if (!active || active.source !== baseUrl) {
        await fullSync(api, baseUrl, accounts, null, write, signal);
      } else {
        try {
          await incremental(api, active, write, signal);
          // Tokens can fail to notice that the data behind them was replaced, so
          // when the user is looking, check that the newest rows are ones we know.
          if ((reason === 'launch' || reason === 'manual') && (await hasUnknownRows(api, active.gen, signal))) {
            log('newest page has rows we never received: full sync');
            await fullSync(api, baseUrl, accounts, null, write, signal);
          }
        } catch (error) {
          if (!isExpired(error)) throw error;
          log('410 sync token expired: full sync, keeping current rows on screen');
          await fullSync(api, baseUrl, accounts, null, write, signal);
        }
      }
      publish({ phase: 'idle', received: null });
      log('done');
      return true;
    } catch (error) {
      if (signal.aborted || error instanceof Superseded) {
        log('run superseded, stopping');
        return false;
      }
      log(`failed: ${error instanceof Error ? error.message : String(error)}`);
      publish({ phase: 'failed', error: describe(error), received: null });
      return false;
    }
  }

  type Write = <T>(work: (tx: Queries) => Promise<T>) => Promise<T>;

  async function startBuild(source: string, write: Write): Promise<Build> {
    return write(async (tx) => {
      const active = await getMeta<Active>(tx, 'active');
      const old = await getMeta<Build>(tx, 'build');
      const gen = Math.max(active?.gen ?? 0, old?.gen ?? 0) + 1;
      // During the very first download the half-built rows are what is on
      // screen, so they are kept as "partial" until a complete set replaces
      // them. Any other half-built generation is thrown away.
      const partial =
        !active && old?.source === source ? ((await getMeta<number>(tx, 'partial')) ?? old.gen) : null;
      await setMeta(tx, 'partial', partial);
      await tx.run('DELETE FROM txn WHERE gen NOT IN (?, ?)', [active?.gen ?? -1, partial ?? -1]);
      const build: Build = { gen, source, phase: 'list', cursor: null, token: null };
      await setMeta(tx, 'build', build);
      publish({ dropped: 0 });
      return build;
    });
  }

  /**
   * Downloads the whole history and every change since, into a new generation.
   * Each page's rows and the cursor after it commit together, so a killed app
   * continues from exactly where its stored rows end.
   */
  async function fullSync(
    api: Api,
    source: string,
    accounts: unknown,
    resume: Build | null,
    write: Write,
    signal: AbortSignal,
  ): Promise<void> {
    let build = resume ?? (await startBuild(source, write));
    await write((tx) => setMeta(tx, `accounts:${build.gen}`, accounts));
    onData();

    for (let restarts = 0; ; ) {
      try {
        if (build.phase === 'list') {
          const page = await api.list(build.cursor, signal);
          const next: Build = {
            ...build,
            token: build.token ?? page.sync_token,
            cursor: page.next_cursor,
            phase: page.next_cursor === null ? 'changes' : 'list',
          };
          const received = await write(async (tx) => {
            await store(tx, next.gen, page.items);
            await setMeta(tx, 'build', next);
            return countRows(tx, next.gen);
          });
          build = next;
          publish({ received });
          log(`list page: ${page.items.length} items, ${received} rows stored`);
          onData();
        } else {
          const page = await api.changes(build.token as string, build.cursor, signal);
          if (page.next_cursor !== null) {
            const next: Build = { ...build, cursor: page.next_cursor };
            await write(async (tx) => {
              await store(tx, next.gen, page.items);
              await setMeta(tx, 'build', next);
            });
            build = next;
            log(`changes page: ${page.items.length} items`);
            onData();
            continue;
          }
          // The last page and the switch to the new generation are one commit.
          const done = build;
          await write(async (tx) => {
            await store(tx, done.gen, page.items);
            await setMeta(tx, 'active', {
              gen: done.gen,
              token: page.sync_token,
              source,
              syncedAt: now(),
            } satisfies Active);
            await setMeta(tx, 'build', null);
            await setMeta(tx, 'partial', null);
            await tx.run('DELETE FROM txn WHERE gen != ?', [done.gen]);
            await tx.run("DELETE FROM meta WHERE key LIKE 'accounts:%' AND key != ?", [`accounts:${done.gen}`]);
          });
          log(`full sync complete: generation ${done.gen}`);
          onData();
          return;
        }
      } catch (error) {
        if (!(isExpired(error) || isBadCursor(error)) || ++restarts > MAX_RESTARTS) throw error;
        log(`saved position rejected (${(error as ApiError).status}): starting the download again`);
        build = await startBuild(source, write);
        await write((tx) => setMeta(tx, `accounts:${build.gen}`, accounts));
        onData();
      }
    }
  }

  /**
   * Fetches every change since the stored token and applies them with the new
   * token in one commit. If anything fails, the screen keeps the previous
   * consistent state and the same token is asked for again.
   */
  async function incremental(api: Api, active: Active, write: Write, signal: AbortSignal): Promise<void> {
    const items: unknown[] = [];
    let cursor: string | null = null;
    let token: string;
    do {
      const page: Awaited<ReturnType<Api['changes']>> = await api.changes(active.token, cursor, signal);
      items.push(...page.items);
      cursor = page.next_cursor;
      token = page.sync_token;
    } while (cursor !== null);
    await write(async (tx) => {
      await store(tx, active.gen, items);
      await setMeta(tx, 'active', { ...active, token, syncedAt: now() } satisfies Active);
    });
    log(`incremental: ${items.length} changes applied`);
    onData();
  }

  async function hasUnknownRows(api: Api, gen: number, signal: AbortSignal): Promise<boolean> {
    let ids: string[];
    try {
      const page = await api.list(null, signal);
      ids = page.items.map((r: any) => String(r?.id));
    } catch (error) {
      if (signal.aborted) throw error;
      return false; // a failed extra check does not undo a successful sync
    }
    if (!ids.length) return false;
    const [{ n }] = await db.all<{ n: number }>(
      `SELECT COUNT(*) AS n FROM txn WHERE gen = ? AND id IN (${ids.map(() => '?').join(',')})`,
      [gen, ...ids],
    );
    return n < new Set(ids).size;
  }

  async function store(tx: Queries, gen: number, items: unknown[]) {
    const dropped = await applyRecords(tx, gen, items);
    if (dropped) publish({ dropped: state.dropped + dropped });
  }

  async function countRows(tx: Queries, gen: number): Promise<number> {
    const [{ n }] = await tx.all<{ n: number }>('SELECT COUNT(*) AS n FROM txn WHERE gen = ? AND deleted = 0', [gen]);
    return n;
  }

  return {
    sync,
    /** Cancels the running sync, if any. */
    stop: () => current?.controller.abort(),
    getState: () => state,
    subscribe(listener: (s: SyncState) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
