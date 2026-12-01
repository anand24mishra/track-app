// An in-memory stand-in for the mock API, with the same paging quirk, that tests
// can break on purpose.
import { accounts } from './records.ts';

type Fault = (url: URL, n: number) => Response | 'offline' | 'hang' | void;

export function fakeServer(rows: object[] = [], changes: object[] = []) {
  const server = {
    rows,
    changes,
    token: 'st_full',
    nextToken: 'st_after',
    pageSize: 3,
    requests: [] as string[],
    fault: undefined as Fault | undefined,
    fetch: (async (input: string, init?: { signal?: AbortSignal }) => {
      const url = new URL(input);
      server.requests.push(url.pathname + url.search);
      const fault = server.fault?.(url, server.requests.length);
      if (fault === 'offline') throw new TypeError('Network request failed');
      if (fault === 'hang') {
        return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      if (fault) return fault;
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      if (url.pathname === '/v1/accounts') return json({ items: accounts });
      if (url.pathname === '/v1/transactions') {
        const end = offset + server.pageSize >= server.rows.length;
        return json({
          items: server.rows.slice(offset, offset + server.pageSize),
          // Like the real mock, the next page starts on the last row of this one.
          next_cursor: end ? null : String(offset + server.pageSize - 1),
          sync_token: server.token,
        });
      }
      const since = url.searchParams.get('since');
      if (since !== server.token && since !== server.nextToken) return json({ error: 'sync_token_expired' }, 410);
      const list = since === server.nextToken ? [] : server.changes;
      const end = offset + server.pageSize >= list.length;
      return json({
        items: list.slice(offset, offset + server.pageSize),
        next_cursor: end ? null : String(offset + server.pageSize),
        sync_token: end ? server.nextToken : since,
      });
    }) as unknown as typeof fetch,
  };
  return server;
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
