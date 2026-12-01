#!/usr/bin/env node
// Writes a second dataset with the same kinds of mess and different values.
//
//   node scripts/make-alt-fixtures.mjs <out-dir> [source-fixtures-dir]
//
// The new checkpoint.json is derived from the source checkpoint by this file's
// own arithmetic (scale everything, then add the effect of each edit). It does
// not use any code from the app, so the app is not marking its own work.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [out, source = path.resolve(import.meta.dirname, '../../track-api-mock/fixtures')] = process.argv.slice(2);
if (!out) {
  console.error('usage: make-alt-fixtures.mjs <out-dir> [source-fixtures-dir]');
  process.exit(1);
}
if (path.resolve(out) === path.resolve(source)) throw new Error('refusing to overwrite the source fixtures');
const load = (f) => JSON.parse(readFileSync(path.join(source, f), 'utf8'));

const SCALE = 3n;
const toPaise = (s) => {
  const [whole, fraction = ''] = String(s).split('.');
  return BigInt(whole + fraction.padEnd(2, '0').slice(0, 2));
};
const toDecimal = (p) => `${p / 100n}.${String(p % 100n).padStart(2, '0')}`;

// New account numbers and new ids, applied consistently everywhere.
const LAST4 = { 4821: '1934', 9075: '5502', 3310: '7788' };
const last4 = (v) => LAST4[v] ?? v;
const accountId = (v) => v.replace(/\d{4}$/, (d) => last4(d));
const newId = (id) => (id.startsWith('txn_') ? `txn_Z${id.slice(4)}` : `9${id}`);

function remap(r) {
  const c = structuredClone(r);
  c.id = newId(c.id);
  if (c.account_id) c.account_id = accountId(c.account_id);
  if (c.account) c.account = last4(c.account);
  if (c.linked_account) c.linked_account = last4(c.linked_account);
  if (c.counterparty?.account_id) c.counterparty.account_id = accountId(c.counterparty.account_id);
  if (c.amount_minor !== undefined) c.amount_minor = Number(BigInt(c.amount_minor) * SCALE);
  if (c.amount !== undefined) c.amount = toDecimal(toPaise(c.amount) * SCALE);
  if (c.fx) c.fx.inr_minor = Number(BigInt(c.fx.inr_minor) * SCALE);
  return c;
}

const accounts = load('accounts.json').map((a) => ({
  ...a,
  id: accountId(a.id),
  last4: last4(a.last4),
  nickname: `${a.nickname} (alt)`,
}));
const transactions = load('transactions.json').map(remap);
const changes = load('changes.json').map(remap);
const original = load('checkpoint.json');
const months = Object.fromEntries(
  Object.entries(original.months).map(([m, v]) => [
    m,
    { spend: toPaise(v.spend) * SCALE, income: toPaise(v.income) * SCALE },
  ]),
);
let count = original.transaction_count;

const add = (row) => {
  transactions.push(row);
  count++;
};
const a = (id, occurred_at, amount_minor, more = {}) => ({
  id,
  account_id: 'acc_1934',
  occurred_at,
  direction: 'debit',
  amount_minor,
  currency: 'INR',
  merchant: 'ALT STORE',
  category: 'SHOPPING',
  status: 'POSTED',
  updated_at: occurred_at,
  ...more,
});
const b = (id, iso, amount, more = {}) => ({
  id,
  account: '1934',
  txn_time: Date.parse(iso) / 1000,
  amount,
  type: 'DR',
  merchant_name: 'ALT KIRANA',
  category: 'GROCERIES',
  status: 'POSTED',
  ...more,
});

// 1 April 00:00 IST, and one second earlier.
add(a('txn_ALT_APR', '2026-03-31T18:30:00Z', 77777, { merchant: '🍕 Pizzéria Alt' }));
months['2026-04'].spend += 77777n;
add(a('txn_ALT_MAR', '2026-03-31T18:29:59Z', 11111));
months['2026-03'].spend += 11111n;
// A foreign row.
add(a('txn_ALT_USD', '2026-01-15T06:00:00Z', 4200, { currency: 'USD', fx: { inr_minor: 363363 }, merchant: 'ALT CLOUD INC' }));
months['2026-01'].spend += 363363n;
// An own-account transfer in the older shape: neither spending nor income.
add(b('8800001', '2026-02-10T06:00:00Z', '25000.00', { linked_account: '5502', category: 'TRANSFER', merchant_name: 'SELF TRANSFER TO XX5502' }));
add(b('8800002', '2026-02-10T06:01:00Z', '25000.00', { account: '5502', linked_account: '1934', type: 'CR', category: 'TRANSFER', merchant_name: 'SELF TRANSFER FROM XX1934' }));
// A payment to a person is spending even if the category says transfer.
add(b('8800003', '2026-02-11T06:00:00Z', '1234.56', { category: 'TRANSFERS_OUT', merchant_name: 'UPI/SOMEONE ELSE' }));
months['2026-02'].spend += 123456n;
// Pending and a status the app has never seen: listed, not counted.
add(a('txn_ALT_PENDING', '2026-10-09T06:00:00Z', 50000, { status: 'PENDING' }));
add(a('txn_ALT_FAILED', '2026-10-09T07:00:00Z', 60000, { status: 'FAILED' }));
// A month the original data does not have.
add(a('txn_ALT_NOV', '2026-10-31T18:45:00Z', 4999, { merchant: 'NOVEMBER SHOP' }));
months['2026-11'] = { spend: 4999n, income: 0n };

// A deletion in the change feed of a posted debit the feed did not already touch.
const touched = new Set(changes.map((c) => c.id));
const victim = transactions.find(
  (t) => t.occurred_at?.startsWith('2026-07-15') && t.direction === 'debit' && t.currency === 'INR' && t.status === 'POSTED' && !t.counterparty && !touched.has(t.id),
);
if (!victim) throw new Error('no row suitable for deletion');
changes.push({ id: victim.id, deleted: true, updated_at: '2026-10-11T00:00:00Z' });
months['2026-07'].spend -= BigInt(victim.amount_minor);
count--;

transactions.sort((x, y) => {
  const at = (t) => (t.occurred_at ? Date.parse(t.occurred_at) : t.txn_time * 1000);
  return at(y) - at(x);
});

mkdirSync(out, { recursive: true });
const save = (f, v) => writeFileSync(path.join(out, f), JSON.stringify(v, null, 1));
save('accounts.json', accounts);
save('transactions.json', transactions);
save('changes.json', changes);
save('summary_months.json', load('summary_months.json'));
save('checkpoint.json', {
  description: 'Derived by scripts/make-alt-fixtures.mjs',
  transaction_count: count,
  months: Object.fromEntries(
    Object.entries(months)
      .sort()
      .map(([m, v]) => [m, { spend: toDecimal(v.spend), income: toDecimal(v.income) }]),
  ),
});
console.log(`wrote ${out}: ${transactions.length} list rows, ${changes.length} changes, expect ${count} after sync`);
