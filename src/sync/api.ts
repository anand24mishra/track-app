import type { Account } from '../domain/types.ts';

export class ApiError extends Error {
  kind: 'network' | 'timeout' | 'http' | 'bad_response' | 'aborted';
  status: number | null;
  constructor(kind: ApiError['kind'], message: string, status: number | null = null) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export type ListPage = { items: unknown[]; next_cursor: string | null; sync_token: string };

export type ApiOptions = {
  baseUrl: string;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  log?: (message: string) => void;
  /**
   * Long enough for a slow page to finish. A shorter limit would abandon
   * responses that were about to arrive, and on a slow network none ever would.
   */
  timeoutMs?: number;
  attempts?: number;
};

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const MAX_RETRY_AFTER_MS = 60_000;

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ApiError('aborted', 'cancelled'));
    const stop = () => {
      clearTimeout(timer);
      reject(new ApiError('aborted', 'cancelled'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Retry-After is either seconds or an HTTP date. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const ms = /^\s*\d+\s*$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isNaN(ms) ? null : Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

export function createApi(options: ApiOptions) {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? abortableSleep;
  const log = options.log ?? (() => {});
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = options.attempts ?? 5;

  async function once(path: string, signal: AbortSignal) {
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const res = await doFetch(base + path, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) {
        const error = new ApiError('http', `HTTP ${res.status}`, res.status);
        return { error, retryAfter: retryAfterMs(res.headers.get('Retry-After')) };
      }
      try {
        return { body: (await res.json()) as unknown };
      } catch (cause) {
        // A body cut off mid-way looks the same as invalid JSON.
        if (controller.signal.aborted) throw cause;
        return { error: new ApiError('bad_response', 'unreadable response') };
      }
    } catch {
      if (signal.aborted) throw new ApiError('aborted', 'cancelled');
      return {
        error: timedOut
          ? new ApiError('timeout', `no response in ${timeoutMs} ms`)
          : new ApiError('network', 'could not reach the server'),
      };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }

  async function get<T>(path: string, signal: AbortSignal, valid: (body: any) => boolean): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      if (signal.aborted) throw new ApiError('aborted', 'cancelled');
      const result = await once(path, signal);
      let error = result.error;
      if (!error) {
        if (valid(result.body)) return result.body as T;
        error = new ApiError('bad_response', 'unexpected response shape');
      }
      const retryable = error.status === null || RETRYABLE.has(error.status);
      if (!retryable || attempt >= attempts) throw error;
      const backoff = Math.min(500 * 2 ** (attempt - 1), 8000);
      const wait = result.retryAfter ?? Math.round(backoff * (0.8 + Math.random() * 0.4));
      log(`retry ${attempt}/${attempts - 1} in ${wait} ms after ${error.message}: ${path.split('?')[0]}`);
      await sleep(wait, signal);
    }
  }

  const query = (params: Record<string, string | null>) => {
    const parts = Object.entries(params)
      .filter(([, v]) => v !== null)
      .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`);
    return parts.length ? `?${parts.join('&')}` : '';
  };
  const cursorOk = (b: any) => b.next_cursor === null || typeof b.next_cursor === 'string';
  const pageOk = (b: any) => !!b && Array.isArray(b.items) && cursorOk(b);
  const tokenOk = (b: any) => typeof b.sync_token === 'string' && b.sync_token !== '';

  return {
    accounts: (signal: AbortSignal) =>
      get<{ items: Account[] }>('/v1/accounts', signal, (b) => !!b && Array.isArray(b.items)),
    list: (cursor: string | null, signal: AbortSignal) =>
      get<ListPage>(`/v1/transactions${query({ limit: '100', cursor })}`, signal, (b) => pageOk(b) && tokenOk(b)),
    changes: (since: string, cursor: string | null, signal: AbortSignal) =>
      get<ListPage>(
        `/v1/transactions/changes${query({ since, limit: '100', cursor })}`,
        signal,
        // Only the last page has to carry the next token.
        (b) => pageOk(b) && (b.next_cursor !== null || tokenOk(b)),
      ),
  };
}

export type Api = ReturnType<typeof createApi>;
