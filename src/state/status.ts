import { istDateTime } from '../domain/time.ts';
import type { SyncState } from '../sync/engine.ts';

export type StatusInput = {
  sync: SyncState;
  online: boolean;
  complete: boolean;
  syncedAt: number | null;
  count: number;
};

export type Status = { tone: 'ok' | 'busy' | 'warn'; title: string; detail: string | null; canRetry: boolean };

/** One honest line about how current the screen is. */
export function statusOf({ sync, online, complete, syncedAt, count }: StatusInput): Status {
  const saved = syncedAt === null ? null : `Last synced ${istDateTime(syncedAt)}`;
  const partial = count > 0 && !complete ? `Download not finished: ${count} transactions saved, totals incomplete` : null;
  const held = saved ?? partial ?? 'Nothing saved on this phone yet';

  if (!online) return { tone: 'warn', title: 'Offline', detail: held, canRetry: true };
  if (sync.phase === 'syncing') {
    if (!complete) {
      return {
        tone: 'busy',
        title: 'Downloading your history',
        detail: count ? `${count} transactions so far, totals incomplete` : null,
        canRetry: false,
      };
    }
    if (sync.received !== null) {
      return { tone: 'busy', title: `Re-downloading everything (${sync.received})`, detail: saved, canRetry: false };
    }
    return { tone: 'busy', title: 'Checking for changes', detail: saved, canRetry: false };
  }
  if (sync.phase === 'failed') {
    return { tone: 'warn', title: sync.error ?? 'Sync failed', detail: held, canRetry: true };
  }
  if (!complete) return { tone: 'warn', title: 'Not synced yet', detail: held, canRetry: true };
  return { tone: 'ok', title: saved as string, detail: null, canRetry: false };
}
