// Runs PR #412's real useTransactions.ts (unmodified) against a live mock server,
// with a tiny stand-in for React's useState/useEffect, and records what happens.
//
//   node server.js        (fresh, in the mock repo, no SM_CALM)
//   node scripts/pr412/run.mjs [path to mock repo]
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const mock = path.resolve(process.argv[2] || new URL('../../../track-api-mock', import.meta.url).pathname);
const work = mkdtempSync(path.join(tmpdir(), 'pr412-'));
mkdirSync(path.join(work, 'node_modules/react'), { recursive: true });
writeFileSync(path.join(work, 'node_modules/react/package.json'), '{"name":"react","type":"module","exports":"./index.js"}');
writeFileSync(path.join(work, 'node_modules/react/index.js'),
  'export const useState = (v) => globalThis.__h.useState(v);\nexport const useEffect = (f) => globalThis.__h.useEffect(f);\n');
copyFileSync(path.join(mock, 'review/useTransactions.ts'), path.join(work, 'useTransactions.ts'));
const hook = await import(pathToFileURL(path.join(work, 'useTransactions.ts')));
// useTransactions.ts hard-codes the Android emulator address; send it to this machine.
const realFetch = globalThis.fetch;
const urls = [];
globalThis.fetch = (u) => { urls.push(u); return realFetch(String(u).replace('10.0.2.2', 'localhost')); };

function mount() {
  const state = []; const effects = []; let i = 0, mounted = false;
  globalThis.__h = {
    useState(init) { const k = i++; if (!(k in state)) state[k] = init; return [state[k], (v) => { state[k] = v; }]; },
    useEffect(f) { if (!mounted) effects.push(f); },
  };
  const render = () => { i = 0; return hook.useTransactions(); };
  render(); mounted = true; effects.forEach((f) => f());
  return render;
}
const idle = async (render) => { do await new Promise((r) => setTimeout(r, 50)); while (render().loading); return render(); };
const tryRun = (f) => { try { return f(); } catch (e) { return `THROWS ${e.constructor.name}: ${e.message}`; } };
const dupes = (l) => l.length - new Set(l.map((t) => t.id)).size;
const say = (...a) => console.log(...a);

say('## 1. Scroll: first load, then loadMore until something breaks');
let render = mount();
let s = await idle(render);
const first = s.transactions;
say(`first page: ${first.length} rows, error=${s.error}`);
for (let page = 2; page <= 7; page++) {
  const before = s.transactions.length;
  s.loadMore(); s = await idle(render);
  say(`page request ${page}: rows ${before} -> ${s.transactions?.length}, duplicate ids ${dupes(s.transactions)}, error=${s.error}`);
  if (s.error) break;
}
say('## 2. Pull to refresh after that error');
s.refresh(); s = await idle(render);
say(`rows after successful refresh: ${s.transactions.length}, error still: ${s.error} (TrackScreen line 31 returns only the error text)`);

say('## 3. Refresh that receives a 429');
// server list request 11 is a 429; walk the counter up to 10 first
for (let n = 8; n <= 10; n++) { s.refresh(); s = await idle(render); }
s.refresh(); s = await idle(render);
say(`transactions is now: ${Array.isArray(s.transactions) ? `array of ${s.transactions.length}` : s.transactions}, error=${s.error}`);
say(`groupByMonth(transactions): ${tryRun(() => hook.groupByMonth(s.transactions))}`);

say('## 4. loadMore in flight, then a refresh that finishes first');
render = mount(); s = await idle(render);
s.loadMore(); s = await idle(render);
const delayed = globalThis.fetch; let hold = true;
globalThis.fetch = async (u) => { const slow = hold; hold = false; const r = await delayed(u); if (slow) await new Promise((x) => setTimeout(x, 6000)); return r; };
s.loadMore(); render().refresh();
await new Promise((r) => setTimeout(r, 5500));
say(`after refresh resolved: ${render().transactions.length} rows, loading=${render().loading}`);
await new Promise((r) => setTimeout(r, 3000));
say(`after the older loadMore resolved: ${render().transactions.length} rows (the refresh was overwritten)`);
globalThis.fetch = delayed;

say('## 5. Two onEndReached calls before a re-render');
render = mount(); s = await idle(render);
const n0 = urls.length; s.loadMore(); s.loadMore(); s = await idle(render); await new Promise((r) => setTimeout(r, 1500));
say(`requests sent: ${urls.length - n0}, same URL twice: ${urls.at(-1) === urls.at(-2)}`);

say('## 6. Whole history (calm data from the fixtures file, same rows the list endpoint serves)');
const all = JSON.parse(readFileSync(path.join(mock, 'fixtures/transactions.json'), 'utf8'));
say(`groupByMonth(all ${all.length} rows): ${tryRun(() => hook.groupByMonth(all))}`);
const a = all.filter((t) => 'occurred_at' in t);
const bIndex = all.findIndex((t) => 'txn_time' in t);
say(`first row without occurred_at is at position ${bIndex + 1} (page ${Math.floor((bIndex) / 49) + 1} at the default limit of 50)`);

say('## 7. What the first screen already gets wrong (first page of 50)');
say(`USD rows: ${first.filter((t) => t.currency !== 'INR').map((t) => `${t.merchant} ${t.currency} ${t.amount_minor / 100}`).join('; ') || 'none'}`);
say(`own-account rows: ${first.filter((t) => t.counterparty).length}, PENDING rows: ${first.filter((t) => t.status === 'PENDING').length}`);
const month = Object.keys(hook.groupByMonth(first))[0];
say(`header for ${month} after one page: ${hook.monthTotal(hook.groupByMonth(first)[month]).toFixed(2)} from ${first.length} rows`);

say('## 8. Totals on every shape A row, PR logic vs checkpoint');
const cp = JSON.parse(readFileSync(path.join(mock, 'fixtures/checkpoint.json'), 'utf8')).months;
const groups = hook.groupByMonth(a);
for (const m of Object.keys(groups)) say(`  ${m}  PR ${hook.monthTotal(groups[m]).toFixed(2).padStart(10)}   checkpoint ${cp[m]?.spend}`);
const moved = a.filter((t) => t.occurred_at.slice(0, 7) !== new Date(Date.parse(t.occurred_at) + 19800000).toISOString().slice(0, 7));
say(`shape A rows put in the wrong month by slice(0,7): ${moved.length}`);

say('## 9. Float and formatting');
let drift = 0;
for (const [m, l] of Object.entries(groups)) {
  const exact = l.filter((t) => t.direction === 'debit').reduce((x, t) => x + t.amount_minor, 0);
  const float = hook.monthTotal(l);
  if (float * 100 !== exact) drift++;
  if (float.toFixed(2) !== (exact / 100).toFixed(2)) say(`  visible float error in ${m}`);
}
say(`months whose float sum is not exactly the integer sum: ${drift} of ${Object.keys(groups).length}`);
say(`PR formatAmount(123456789) = ₹${(123456789 / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}   en-IN grouping = ₹${(123456789 / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
say(`header label for "2026-03" in ${process.env.TZ || 'the local zone'}: ${new Date('2026-03').toLocaleString('en-IN', { month: 'long', year: 'numeric' })}; in America/New_York: ${new Date('2026-03').toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'America/New_York' })}`);
rmSync(work, { recursive: true, force: true });
process.exit(0);
