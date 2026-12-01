#!/usr/bin/env node
// Profiles the Track mock API over HTTP, with whatever failures it injects.
//
//   node server.js                      (in the mock repo, without SM_CALM)
//   node scripts/profile.mjs            (here)
//
// API_BASE  server URL            (default http://localhost:4010)
// FIXTURES  directory holding checkpoint.json; use the same one as the server
//           (default ../track-api-mock/fixtures)
//
// This is a throwaway-quality normalizer on purpose. It exists to find out what
// the data contains; the app has its own, tested one.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const API = process.env.API_BASE || 'http://localhost:4010';
const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = process.env.FIXTURES || path.resolve(here, '../../track-api-mock/fixtures');
const checkpoint = JSON.parse(readFileSync(path.join(FIX, 'checkpoint.json'), 'utf8'));

const h = (title) => console.log(`\n## ${title}`);
const p = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (list, key) => {
  const m = {};
  for (const x of list) { const k = String(key(x)); m[k] = (m[k] || 0) + 1; }
  return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
};

const attempts = { list: 0, changes: 0 };
async function get(url, kind) {
  for (let tryNo = 1; tryNo <= 6; tryNo++) {
    const n = kind ? ++attempts[kind] : 0;
    const t0 = Date.now();
    const res = await fetch(API + url, { signal: AbortSignal.timeout(15000) });
    const ms = Date.now() - t0;
    const body = await res.json();
    if (kind && (res.status !== 200 || ms > 2000)) {
      p(`  ${kind} request ${n}: HTTP ${res.status} in ${ms} ms, Retry-After=${res.headers.get('retry-after')}`);
    }
    if (![429, 500, 503].includes(res.status)) return { status: res.status, body };
    await sleep(1000 * Number(res.headers.get('retry-after') || tryNo));
  }
  throw new Error('gave up on ' + url);
}

// ---------- fetch ----------
h('Fetch (only failed or >2000 ms requests are listed)');
const accounts = (await get('/v1/accounts')).body.items;
const raw = [];
const pages = [];
let cursor = null, token = null;
do {
  const { status, body } = await get(`/v1/transactions?limit=100${cursor ? `&cursor=${cursor}` : ''}`, 'list');
  if (status !== 200) throw new Error(`list ${status}`);
  pages.push(body);
  raw.push(...body.items);
  cursor = body.next_cursor;
  token = body.sync_token;
} while (cursor);

const changes = [];
const changePages = [];
cursor = null;
let nextToken;
do {
  const { status, body } = await get(`/v1/transactions/changes?since=${token}&limit=20${cursor ? `&cursor=${cursor}` : ''}`, 'changes');
  if (status !== 200) throw new Error(`changes ${status}`);
  changePages.push(body);
  changes.push(...body.items);
  cursor = body.next_cursor;
  nextToken = body.sync_token;
} while (cursor);
const bogus = await get(`/v1/transactions/changes?since=st_not_real`);
const again = await get(`/v1/transactions/changes?since=${nextToken}`);
const summary = (await get('/v1/summary/months')).body;

// ---------- paging ----------
h('Paging and tokens');
const unique = new Map(raw.map((t) => [t.id, t]));
const rows = [...unique.values()];
let boundary = 0;
for (let i = 1; i < pages.length; i++) {
  if (pages[i].items[0]?.id === pages[i - 1].items.at(-1)?.id) boundary++;
}
p(`list pages: ${pages.length}, rows received: ${raw.length}, unique ids: ${rows.length}`);
p(`pages starting with the previous page's last row: ${boundary} of ${pages.length - 1}`);
p(`same id with different content across pages: ${raw.filter((t) => JSON.stringify(unique.get(t.id)) !== JSON.stringify(t)).length}`);
const dec = (t) => Buffer.from(t.slice(3), 'base64url').toString();
p(`list sync_token ${token} decodes to "${dec(token)}"; token after changes ${nextToken} decodes to "${dec(nextToken)}"`);
p(`unknown token: HTTP ${bogus.status} ${bogus.body.error}; reusing the newest token: ${again.body.items.length} items`);
p(`changes pages (limit 20): ${changePages.map((c) => c.items.length).join(' + ')}; sync_token on non-final pages equals the "since" token: ${changePages.slice(0, -1).every((c) => c.sync_token === token)}`);

// ---------- normalize ----------
const byLast4 = Object.fromEntries(accounts.map((a) => [a.last4, a.id]));
const isB = (t) => 'txn_time' in t;
const minor = (s) => {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error('bad amount ' + s);
  return (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0')));
};
function norm(t) {
  const b = isB(t);
  const own = b ? t.linked_account : t.counterparty?.type === 'OWN_ACCOUNT' ? t.counterparty.account_id : undefined;
  const amount = b ? minor(t.amount) : t.amount_minor;
  const currency = b ? 'INR' : t.currency;
  return {
    id: t.id, shape: b ? 'B' : 'A',
    account: b ? byLast4[t.account] : t.account_id,
    ts: b ? t.txn_time * 1000 : Date.parse(t.occurred_at),
    debit: b ? t.type === 'DR' : t.direction === 'debit',
    amount, currency, fx: t.fx?.inr_minor,
    inr: currency === 'INR' ? amount : t.fx?.inr_minor,
    merchant: b ? t.merchant_name : t.merchant,
    category: t.category, status: t.status,
    updated: b ? null : Date.parse(t.updated_at),
    own: own ?? null,
  };
}
const R = rows.map(norm);
const IST = 330 * 60000;
const month = (ts, off = IST) => new Date(ts + off).toISOString().slice(0, 7);
const rs = (v) => (v < 0 ? '-' : '') + `${Math.floor(Math.abs(v) / 100)}.${String(Math.abs(v) % 100).padStart(2, '0')}`;
const when = (ts) => new Date(ts + IST).toISOString().slice(0, 16).replace('T', ' ') + ' IST';
const line = (r) => `${r.id} ${r.shape} ${when(r.ts)} ${r.debit ? 'DR' : 'CR'} ${r.currency} ${rs(r.amount)} ${r.status} ${r.category} "${r.merchant}"`;

// ---------- shape ----------
h('Accounts');
for (const a of accounts) p(`  ${a.id} ${a.bank} ${a.type} ${a.last4} "${a.nickname}"`);

h('Record shapes (list rows, deduplicated)');
p('shape counts:', count(R, (r) => r.shape));
p('key sets:', count(rows, (t) => Object.keys(t).sort().join(',')));
p('id format x shape:', count(rows, (t) => `${/^\d+$/.test(t.id) ? 'numeric' : t.id.replace(/_.*/, '_*')} / ${isB(t) ? 'B' : 'A'}`));
p('value types:', count(rows.flatMap((t) => Object.entries(t).map(([k, v]) => `${k}:${v === null ? 'null' : typeof v}`)), (x) => x));
const digits = (s) => String(s).replace(/\d/g, '9');
p('timestamp formats (A):', count(rows.filter((t) => !isB(t)).flatMap((t) => [t.occurred_at, t.updated_at]), digits));
p('txn_time digit lengths (B):', count(rows.filter(isB), (t) => String(t.txn_time).length));
p('amount string formats (B):', count(rows.filter(isB), (t) => digits(t.amount)));
for (const s of ['A', 'B']) {
  const l = R.filter((r) => r.shape === s).map((r) => r.ts).sort((a, b) => a - b);
  p(`shape ${s} dates: ${when(l[0])} to ${when(l.at(-1))}`);
}
p(`list is newest-first (inversions): ${R.filter((r, i) => i && r.ts > R[i - 1].ts).length}`);
p(`rows sharing a timestamp with another row: ${Object.values(count(R, (r) => r.ts)).filter((n) => n > 1).reduce((a, b) => a + b, 0)}`);

h('Fields');
p('currency x shape:', count(R, (r) => `${r.shape} ${r.currency}`));
p('status:', count(R, (r) => r.status));
p('direction:', count(R, (r) => (r.debit ? 'debit' : 'credit')));
p('category x direction:', count(R, (r) => `${r.category} ${r.debit ? 'DR' : 'CR'}`));
p('account:', count(R, (r) => r.account ?? 'UNKNOWN'));
p('null category:'); R.filter((r) => !r.category).forEach((r) => p('  ' + line(r)));

h('Foreign currency');
const fx = R.filter((r) => r.currency !== 'INR');
p(`non-INR rows: ${fx.length}, without fx.inr_minor: ${fx.filter((r) => r.fx == null).length}`);
const rates = fx.map((r) => r.fx / r.amount).sort((a, b) => a - b);
if (fx.length) p(`implied INR per unit: ${rates[0].toFixed(4)} to ${rates.at(-1).toFixed(4)}`);
fx.slice(0, 3).forEach((r) => p(`  ${line(r)} -> INR ${rs(r.fx)}`));

h('Amounts');
p(`zero or negative: ${R.filter((r) => r.amount <= 0).length}`);
const sorted = [...R].sort((a, b) => a.amount - b.amount);
p('smallest 4:'); sorted.slice(0, 4).forEach((r) => p('  ' + line(r)));
p('largest 4:'); sorted.slice(-4).forEach((r) => p('  ' + line(r)));

h('Merchants');
const names = count(R, (r) => r.merchant);
p(`distinct merchant strings: ${Object.keys(names).length}`);
for (const [m, n] of Object.entries(names)) {
  const flags = [
    /\p{Extended_Pictographic}/u.test(m) && 'emoji',
    /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(m) && 'non-Latin',
    m.length > 40 && `long(${m.length})`,
    /\d{6,}/.test(m) && 'long digit run',
    m !== m.trim() && 'untrimmed',
    m !== m.normalize('NFC') && 'not NFC',
  ].filter(Boolean);
  p(`  ${String(n).padStart(4)}  ${m}${flags.length ? '   [' + flags.join(', ') + ']' : ''}`);
}

h('Duplicates');
p(`duplicate ids after paging dedupe: ${rows.length - new Set(rows.map((r) => r.id)).size}`);
const natural = new Map();
for (const r of R) {
  const k = [r.account, r.ts, r.debit, r.amount, r.currency, r.merchant].join('|');
  natural.set(k, [...(natural.get(k) || []), r]);
}
const twins = [...natural.values()].filter((v) => v.length > 1);
p(`groups with same account, time, direction, amount, merchant but different ids: ${twins.length}`);
twins.forEach((v) => v.forEach((r) => p('  ' + line(r))));

h('Month boundaries: UTC vs IST');
const moved = R.filter((r) => month(r.ts) !== month(r.ts, 0));
p(`rows whose month differs between UTC and IST: ${moved.length}`, count(moved, (r) => `${month(r.ts, 0)} -> ${month(r.ts)}`));
p('months (IST):', Object.fromEntries(Object.entries(count(R, (r) => month(r.ts))).sort()));
p('months (UTC):', Object.fromEntries(Object.entries(count(R, (r) => month(r.ts, 0))).sort()));

// ---------- transfers ----------
h('Own-account transfers');
const own = R.filter((r) => r.own);
p(`rows with counterparty OWN_ACCOUNT or linked_account: ${own.length}`, count(own, (r) => `${r.shape} ${r.category} ${r.debit ? 'DR' : 'CR'} "${r.merchant}"`));
p('counterparty types seen:', count(rows.filter((t) => t.counterparty), (t) => t.counterparty.type));
p(`linked_account values not matching any account: ${rows.filter((t) => t.linked_account && !byLast4[t.linked_account]).length}`);
const otherId = (r) => (r.shape === 'B' ? byLast4[r.own] : r.own);
const used = new Set();
let paired = 0, split = 0, maxGap = 0;
const lone = [];
for (const d of own.filter((r) => r.debit)) {
  const c = own.filter((x) => !x.debit && !used.has(x.id) && x.account === otherId(d) && x.amount === d.amount && Math.abs(x.ts - d.ts) < 3 * 86400000)
    .sort((a, b) => Math.abs(a.ts - d.ts) - Math.abs(b.ts - d.ts))[0];
  if (!c) { lone.push(d); continue; }
  used.add(c.id); paired++; maxGap = Math.max(maxGap, Math.abs(c.ts - d.ts) / 1000);
  if (month(c.ts) !== month(d.ts)) split++;
}
lone.push(...own.filter((r) => !r.debit && !used.has(r.id)));
p(`debit+credit pairs: ${paired}, unmatched sides: ${lone.length}, pairs split across IST months: ${split}, largest gap: ${maxGap} s`);
lone.forEach((r) => p('  ' + line(r)));
const textLike = R.filter((r) => !r.own && /TRANSFER|PAYMENT RECEIVED|CARD BILL/i.test(`${r.category} ${r.merchant}`));
p('rows that LOOK like transfers by text/category but have no own-account signal:', count(textLike, (r) => `${r.category} "${r.merchant}"`));

// ---------- changes ----------
h('Change feed');
p(`items: ${changes.length}, distinct ids: ${new Set(changes.map((c) => c.id)).size}`);
const live = new Map(R.map((r) => [r.id, r]));
const kinds = [];
const notes = [];
for (const c of changes) {
  const old = live.get(c.id);
  const at = Date.parse(c.updated_at);
  const stale = old?.updated != null && at <= old.updated;
  if (stale) {
    kinds.push(at === old.updated ? 'replay (same updated_at)' : 'stale (older updated_at)');
    notes.push(`  ${kinds.at(-1)}: ${c.id} would set ${c.status} ${c.amount_minor}; held ${old.status} ${old.amount}`);
    continue;
  }
  if (c.deleted) { kinds.push(old ? `delete of ${old.status} row` : 'delete of unknown id'); live.delete(c.id); continue; }
  const n = norm(c);
  if (!old) {
    kinds.push('new');
    notes.push('  new: ' + line(n));
  } else {
    const diff = ['account', 'ts', 'debit', 'amount', 'currency', 'merchant', 'category', 'status'].filter((k) => old[k] !== n[k]);
    kinds.push(`update ${diff.join('+') || '(nothing)'}${old.status !== n.status ? ` ${old.status}->${n.status}` : ''}`);
    if (old.shape !== n.shape) notes.push(`  shape changed ${old.shape}->${n.shape}: ${c.id} ${old.category} -> ${n.category}`);
  }
  live.set(c.id, n);
}
p(count(kinds, (k) => k));
p('numeric ids arriving in shape A:', changes.filter((c) => /^\d+$/.test(c.id) && !isB(c)).length);
p('changes in shape B:', changes.filter(isB).length);
notes.forEach((n) => p(n));
const F = [...live.values()];
p(`rows after list + changes: ${F.length}; checkpoint: ${checkpoint.transaction_count}; PENDING left: ${F.filter((r) => r.status === 'PENDING').length}`);

// ---------- totals ----------
h('Which rules reproduce checkpoint.json?');
const cp = Object.fromEntries(Object.entries(checkpoint.months).map(([m, v]) => [m, [minor(v.spend), minor(v.income)]]));
const base = { tz: IST, pending: false, transfers: false, refunds: 'income', fx: true, guard: true, applyChanges: true };
function build(o) {
  const m = new Map(R.map((r) => [r.id, r]));
  if (o.applyChanges) for (const c of changes) {
    const old = m.get(c.id);
    if (o.guard && old?.updated != null && Date.parse(c.updated_at) <= old.updated) continue;
    if (c.deleted) m.delete(c.id); else m.set(c.id, norm(c));
  }
  return [...m.values()];
}
function totals(list, o) {
  const t = {};
  for (const r of list) {
    if (r.own && !o.transfers) continue;
    if (r.status === 'PENDING' && !o.pending) continue;
    const k = month(r.ts, o.tz);
    t[k] ||= [0, 0, 0];
    const v = o.fx ? r.inr : r.amount;
    t[k][2]++;
    if (!r.debit && r.category === 'REFUND' && o.refunds === 'net') t[k][0] -= v;
    else t[k][r.debit ? 0 : 1] += v;
  }
  return t;
}
function compare(label, patch) {
  const o = { ...base, ...patch };
  const t = totals(build(o), o);
  const months = [...new Set([...Object.keys(t), ...Object.keys(cp)])].sort();
  const ok = months.filter((m) => t[m] && cp[m] && t[m][0] === cp[m][0] && t[m][1] === cp[m][1]).length;
  p(`  ${label.padEnd(44)} ${ok} / ${months.length} months match exactly`);
  return { t, months };
}
const { t, months } = compare('baseline', {});
p('  baseline = IST months, PENDING excluded, own-account excluded, refunds as income, USD via fx, changes applied with updated_at guard');
compare('UTC months', { tz: 0 });
compare('PENDING counted', { pending: true });
compare('own-account transfers counted', { transfers: true });
compare('refunds netted against spend', { refunds: 'net' });
compare('USD amount_minor summed as rupees', { fx: false });
compare('changes applied without updated_at guard', { guard: false });
compare('changes ignored', { applyChanges: false });
p('\n  month     spend(baseline)  diff      income(baseline)  diff');
for (const m of months) {
  const [s, i] = t[m] || [0, 0]; const [cs, ci] = cp[m] || [0, 0];
  p(`  ${m}  ${rs(s).padStart(15)}  ${rs(s - cs).padEnd(8)}  ${rs(i).padStart(16)}  ${rs(i - ci)}`);
}

h('/v1/summary/months compared with other sources');
p(`computed_at ${summary.computed_at}; months ${Object.keys(summary.months).length}, checkpoint months ${months.length}`);
const so = { tz: 0, pending: true, transfers: true, refunds: 'income', fx: true };
const hyp = totals(R, so);
const exact = Object.entries(summary.months).filter(([m, v]) => hyp[m] && hyp[m][0] === minor(v.spend) && hyp[m][1] === minor(v.income) && hyp[m][2] === v.count).length;
p(`reproduced from the raw list (UTC months, transfers and PENDING counted, no changes): ${exact} / ${Object.keys(summary.months).length} months match spend, income and count`);
