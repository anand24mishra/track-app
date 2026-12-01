// Owns the data the screens show and decides when to sync. No React in here.
import { normalize } from '../domain/normalize.ts';
import { searchKey } from '../domain/search.ts';
import type { SearchKey } from '../domain/search.ts';
import { sortNewestFirst } from '../domain/sections.ts';
import type { Account, Txn } from '../domain/types.ts';
import { createEngine } from '../sync/engine.ts';
import type { EngineOptions, SyncReason, SyncState } from '../sync/engine.ts';
import { getMeta, loadSnapshot, migrate, setMeta } from '../sync/store.ts';
import { parseBaseUrl } from './url.ts';

export type View = {
  /** false until the saved data has been read from the phone. */
  ready: boolean;
  /** Newest first. */
  txns: Txn[];
  byId: Map<string, Txn>;
  keys: Map<string, SearchKey>;
  accounts: Account[];
  complete: boolean;
  syncedAt: number | null;
  /** Records the app received but could not show. */
  unreadable: number;
  sync: SyncState;
  online: boolean;
  baseUrl: string;
};

export type ControllerOptions = Omit<EngineOptions, 'onData'> & {
  defaultBaseUrl: string;
  /** Shortest pause between two re-reads of the database during a sync. */
  reloadGapMs?: number;
};

export function createController(options: ControllerOptions) {
  const { db, defaultBaseUrl } = options;
  const log = options.log ?? (() => {});
  const gap = options.reloadGapMs ?? 700;
  let reloading: Promise<void> | null = null;
  let dirty = false;

  const engine = createEngine({ ...options, onData: () => void reload() });

  let view: View = {
    ready: false,
    txns: [],
    byId: new Map(),
    keys: new Map(),
    accounts: [],
    complete: false,
    syncedAt: null,
    unreadable: 0,
    sync: engine.getState(),
    online: true,
    baseUrl: defaultBaseUrl,
  };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<View>) => {
    view = { ...view, ...patch };
    listeners.forEach((l) => l());
  };
  engine.subscribe((sync) => publish({ sync }));

  const merchantKeys = new Map<string, SearchKey>();

  async function readOnce() {
    const started = Date.now();
    const snapshot = await loadSnapshot(db);
    const txns: Txn[] = [];
    const keys = new Map<string, SearchKey>();
    for (const record of snapshot.records) {
      const t = normalize(record, snapshot.accounts);
      if (!t) continue;
      txns.push(t);
      let key = merchantKeys.get(t.merchant);
      if (!key) merchantKeys.set(t.merchant, (key = searchKey(t.merchant)));
      keys.set(t.id, key);
    }
    sortNewestFirst(txns);
    publish({
      ready: true,
      txns,
      keys,
      byId: new Map(txns.map((t) => [t.id, t])),
      accounts: snapshot.accounts,
      complete: snapshot.complete,
      syncedAt: snapshot.syncedAt,
      unreadable: snapshot.records.length - txns.length + engine.getState().dropped,
    });
    log(
      `screen data: ${txns.length} rows, ${view.byId.size} distinct ids, complete=${snapshot.complete}, read in ${Date.now() - started} ms`,
    );
  }

  /**
   * Re-reads the database. Pages arrive faster than a screen needs repainting,
   * so requests made during a read collapse into one more read after it.
   */
  function reload(): Promise<void> {
    dirty = true;
    reloading ??= (async () => {
      try {
        while (dirty) {
          dirty = false;
          await readOnce();
          if (dirty && engine.getState().phase === 'syncing') await new Promise((r) => setTimeout(r, gap));
        }
      } catch (error) {
        // The previous view stays on screen.
        log(`could not read saved data: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        reloading = null;
      }
    })();
    return reloading;
  }

  async function sync(reason: SyncReason): Promise<boolean> {
    const ok = await engine.sync(view.baseUrl, reason);
    await reload();
    return ok;
  }

  return {
    getView: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Shows saved data first, then syncs. */
    async start() {
      await migrate(db);
      publish({ baseUrl: (await getMeta<string>(db, 'baseUrl')) ?? defaultBaseUrl });
      await reload();
      return sync('launch');
    },
    sync,
    async setOnline(online: boolean) {
      const cameBack = online && !view.online;
      if (online !== view.online) {
        log(online ? 'network is back' : 'network lost');
        publish({ online });
      }
      // The first attempt may join a run that began while offline and is
      // about to give up, so a failure is tried once more.
      if (cameBack && !(await sync('reconnect')) && view.online) await sync('reconnect');
    },
    /** Returns false, and changes nothing, if the address is unusable. */
    async setBaseUrl(input: string): Promise<boolean> {
      const baseUrl = parseBaseUrl(input);
      if (!baseUrl) return false;
      await db.transaction((tx) => setMeta(tx, 'baseUrl', baseUrl));
      publish({ baseUrl });
      void sync('settings');
      return true;
    },
    stop: () => engine.stop(),
  };
}

export type Controller = ReturnType<typeof createController>;
