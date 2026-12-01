import { describe, expect, it } from 'vitest';
import { countedText, detailFields, headerText, rawFields, rowAmount, rowLabel, rowNote } from '../src/domain/describe.ts';
import { normalize } from '../src/domain/normalize.ts';
import { monthTotals } from '../src/domain/totals.ts';
import { createController } from '../src/state/controller.ts';
import { statusOf } from '../src/state/status.ts';
import { parseBaseUrl } from '../src/state/url.ts';
import { fakeServer } from './fakeServer.ts';
import { openNodeDb } from './nodeDb.ts';
import { accounts, shapeA, shapeB } from './records.ts';

const read = (raw: object) => normalize(raw as Record<string, unknown>, accounts)!;
const usd = (over = {}) => read(shapeA({ currency: 'USD', amount_minor: 1000, fx: { inr_minor: 86661 }, ...over }));

describe('what a row says', () => {
  it('shows a foreign row in rupees with the original beside it', () => {
    expect(rowAmount(usd())).toEqual({ main: '₹866.61', original: 'USD 10.00', incoming: false });
  });
  it('never prints a foreign amount as rupees when there is no rupee value', () => {
    const t = usd({ fx: undefined });
    expect(rowAmount(t).main).toBe('USD 10.00');
    expect(countedText(t)).toMatch(/no rupee value/);
    expect(rowNote(t)).toBe('Not counted');
  });
  it('marks money in, pending rows, own transfers and unknown statuses', () => {
    expect(rowAmount(read(shapeB({ type: 'CR' }))).main).toBe('+₹100.00');
    expect(rowNote(read(shapeA({ status: 'PENDING' })))).toBe('Pending');
    expect(rowNote(read(shapeB({ linked_account: '2222' })))).toBe('Own transfer');
    expect(rowNote(read(shapeA({ status: 'FAILED' })))).toBe('Failed · not counted');
    expect(rowNote(read(shapeA()))).toBeNull();
  });
  it('reads as a sentence for a screen reader', () => {
    expect(rowLabel(read(shapeA({ status: 'PENDING' })))).toBe('SHOP, paid ₹100.00, 10 Feb 2026, Pending');
  });
});

describe('detail screen', () => {
  it('names the accounts and keeps the original foreign amount', () => {
    const fields = Object.fromEntries(
      detailFields(usd({ counterparty: undefined }), accounts).map((f) => [f.label, f.value]),
    );
    expect(fields['Original amount']).toBe('USD 10.00');
    expect(fields['Amount in rupees']).toBe('₹866.61');
    expect(fields['Account']).toBe('Savings ··1111');
    expect(fields['Date and time']).toBe('10 Feb 2026, 1:30 pm IST');
    const own = detailFields(read(shapeB({ linked_account: '2222' })), accounts);
    expect(own).toContainEqual({ label: 'Other account', value: 'Card ··2222' });
  });
  it('lists every value of the original record, including ones the app ignores', () => {
    expect(rawFields({ a: 1, fx: { inr_minor: 5 }, surprise: null })).toEqual([
      { label: 'a', value: '1' },
      { label: 'fx.inr_minor', value: '5' },
      { label: 'surprise', value: 'null' },
    ]);
  });
});

describe('month header', () => {
  it('says what is left out, and that a partial download is partial', () => {
    const [m] = monthTotals([read(shapeA()), read(shapeA({ id: 'p', status: 'PENDING' }))]);
    expect(headerText(m, true)).toEqual({
      spent: '₹100.00',
      earned: '₹0.00',
      notes: ['Pending, not counted: ₹100.00 out'],
    });
    expect(headerText(m, false).notes.at(-1)).toMatch(/may be incomplete/);
  });
});

describe('status line', () => {
  const base = { sync: { phase: 'idle' as const, received: null, error: null, dropped: 0 }, online: true, complete: true, syncedAt: Date.parse('2026-10-10T12:00:00Z'), count: 5 };
  it('says offline even while a retry is running', () => {
    const s = statusOf({ ...base, online: false, sync: { ...base.sync, phase: 'syncing' } });
    expect(s.title).toBe('Offline');
    expect(s.detail).toBe('Last synced 10 Oct 2026, 5:30 pm IST');
  });
  it('keeps the last sync time next to an error', () => {
    const s = statusOf({ ...base, sync: { ...base.sync, phase: 'failed', error: "Can't reach the server" } });
    expect(s).toMatchObject({ tone: 'warn', canRetry: true, detail: 'Last synced 10 Oct 2026, 5:30 pm IST' });
  });
  it('never claims to be current when the download did not finish', () => {
    const s = statusOf({ ...base, complete: false, syncedAt: null });
    expect(s.tone).toBe('warn');
    expect(s.detail).toMatch(/totals incomplete/);
  });
});

describe('server address', () => {
  it('accepts a bare host and rejects nonsense', () => {
    expect(parseBaseUrl(' 192.168.1.20:4010/ ')).toBe('http://192.168.1.20:4010');
    expect(parseBaseUrl('https://api.example.com')).toBe('https://api.example.com');
    for (const bad of ['', 'ftp://x', 'two words', 'http://', 'http://x?y=1']) expect(parseBaseUrl(bad)).toBeNull();
  });
});

describe('controller', () => {
  const rows = [shapeA({ id: 'a', occurred_at: '2026-02-11T00:00:00Z' }), shapeB({ id: 'b' }), { id: 'no-date' }];
  const make = (db: Awaited<ReturnType<typeof openNodeDb>>, server = fakeServer(rows)) => ({
    server,
    controller: createController({ db, fetch: server.fetch, sleep: async () => {}, defaultBaseUrl: 'http://a.test', reloadGapMs: 1 }),
  });

  it('publishes rows newest first and counts what it cannot show', async () => {
    const { controller } = make(await openNodeDb());
    await controller.start();
    const view = controller.getView();
    expect(view.txns.map((t) => t.id)).toEqual(['a', 'b']);
    expect(view).toMatchObject({ ready: true, complete: true, unreadable: 1 });
  });

  it('shows saved rows after a restart with no network', async () => {
    const db = await openNodeDb();
    await make(db).controller.start();
    const second = make(db);
    second.server.fault = () => 'offline';
    expect(await second.controller.start()).toBe(false);
    expect(second.controller.getView().txns).toHaveLength(2);
    expect(second.controller.getView().sync.phase).toBe('failed');
  });

  it('syncs again when the network returns', async () => {
    const { controller, server } = make(await openNodeDb());
    server.fault = () => 'offline';
    await controller.start();
    await controller.setOnline(false);
    server.fault = undefined;
    await controller.setOnline(true);
    expect(controller.getView().txns).toHaveLength(2);
    expect(controller.getView().sync.phase).toBe('idle');
  });

  it('remembers the server address and ignores an unusable one', async () => {
    const db = await openNodeDb();
    const first = make(db).controller;
    await first.start();
    expect(await first.setBaseUrl('not a url')).toBe(false);
    expect(await first.setBaseUrl('b.test:1')).toBe(true);
    await first.sync('manual');
    const second = make(db).controller;
    await second.start();
    expect(second.getView().baseUrl).toBe('http://b.test:1');
  });
});
