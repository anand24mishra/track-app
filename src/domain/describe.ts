// Every sentence the screens say about money, kept out of React so it can be tested.
import { formatINR, formatMoney } from './money.ts';
import { istDate, istDateTime, monthLabel } from './time.ts';
import { treatment } from './totals.ts';
import type { MonthTotals } from './totals.ts';
import type { Account, Txn } from './types.ts';

export type RowAmount = {
  /** "₹349.00", "+₹349.00" for money in. */
  main: string;
  /** The original amount of a foreign row, "USD 10.00". */
  original: string | null;
  incoming: boolean;
};

export function rowAmount(t: Txn): RowAmount {
  const incoming = t.direction === 'credit';
  const sign = incoming ? '+' : '';
  const original =
    t.amountMinor === null ? null : formatMoney(t.amountMinor, t.currency);
  if (t.inrMinor !== null) {
    return { main: sign + formatINR(t.inrMinor), original: t.currency === 'INR' ? null : original, incoming };
  }
  // A foreign row with no rupee value is shown in its own currency, never as rupees.
  return { main: original === null ? 'Amount unavailable' : sign + original, original: null, incoming };
}

/** A short tag for rows that are not ordinary posted spending or income. */
export function rowNote(t: Txn): string | null {
  switch (treatment(t)) {
    case 'ownTransfer':
      return t.status === 'PENDING' ? 'Pending · own transfer' : 'Own transfer';
    case 'pendingSpend':
    case 'pendingIncome':
      return 'Pending';
    case 'uncounted':
      return t.status !== 'POSTED' && t.status !== 'PENDING' ? `${titleCase(t.status)} · not counted` : 'Not counted';
    default:
      return null;
  }
}

export function rowLabel(t: Txn): string {
  const amount = rowAmount(t);
  const verb = t.direction === 'debit' ? 'paid' : t.direction === 'credit' ? 'received' : 'amount';
  return [
    t.merchant,
    `${verb} ${amount.main.replace(/^\+/, '')}`,
    amount.original,
    istDate(t.at),
    rowNote(t),
  ]
    .filter(Boolean)
    .join(', ');
}

export const titleCase = (value: string) =>
  value
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');

export function accountName(accountId: string, accounts: Account[]): string {
  const account = accounts.find((a) => a.id === accountId);
  if (account) return `${account.nickname} ··${account.last4}`;
  if (accountId.startsWith('last4:')) return `Account ending ${accountId.slice(6)}`;
  return accountId === 'unknown' ? 'Unknown account' : accountId;
}

export function countedText(t: Txn): string {
  const month = monthLabel(t.month);
  switch (treatment(t)) {
    case 'spend':
      return `Counted in spending for ${month}`;
    case 'income':
      return `Counted in income for ${month}`;
    case 'pendingSpend':
    case 'pendingIncome':
      return 'Not counted yet. The bank has not posted it, so it can still change or disappear.';
    case 'ownTransfer':
      return 'Not counted. This is money moving between your own accounts.';
    default:
      if (t.direction === null) return 'Not counted. The record does not say whether money went in or out.';
      if (t.amountMinor === null) return 'Not counted. The amount could not be read exactly.';
      if (t.inrMinor === null) return 'Not counted. There is no rupee value for this foreign amount.';
      return `Not counted. Its status is ${t.status}.`;
  }
}

export type Field = { label: string; value: string };

/** Everything the app knows about a transaction, in reading order. */
export function detailFields(t: Txn, accounts: Account[]): Field[] {
  const account = accounts.find((a) => a.id === t.accountId);
  const fields: (Field | null)[] = [
    { label: 'Merchant', value: t.merchant },
    t.inrMinor === null ? null : { label: 'Amount in rupees', value: formatINR(t.inrMinor) },
    t.currency === 'INR'
      ? null
      : {
          label: 'Original amount',
          value: t.amountMinor === null ? 'Unavailable' : formatMoney(t.amountMinor, t.currency),
        },
    {
      label: 'Direction',
      value: t.direction === 'debit' ? 'Money out (debit)' : t.direction === 'credit' ? 'Money in (credit)' : 'Unknown',
    },
    { label: 'Status', value: titleCase(t.status) },
    { label: 'In your totals', value: countedText(t) },
    { label: 'Date and time', value: istDateTime(t.at) },
    { label: 'Category', value: t.category ? titleCase(t.category) : 'Not categorised' },
    { label: 'Account', value: accountName(t.accountId, accounts) },
    account ? { label: 'Bank', value: `${account.bank} · ${titleCase(account.type)}` } : null,
    t.own ? { label: 'Other account', value: accountName(t.own.accountId, accounts) } : null,
    { label: 'Last updated by bank', value: t.updatedAt === null ? 'Not provided' : istDateTime(t.updatedAt) },
    { label: 'Transaction id', value: t.id },
  ];
  return fields.filter((f): f is Field => f !== null);
}

/** The record exactly as received, one line per value, so nothing is hidden. */
export function rawFields(value: unknown, prefix = ''): Field[] {
  if (value === null || typeof value !== 'object') return [{ label: prefix, value: String(value) }];
  return Object.entries(value).flatMap(([k, v]) => rawFields(v, prefix ? `${prefix}.${k}` : k));
}

export function headerText(totals: MonthTotals, complete: boolean) {
  const notes: string[] = [];
  const pending: string[] = [];
  if (totals.pendingSpend) pending.push(`${formatINR(totals.pendingSpend)} out`);
  if (totals.pendingIncome) pending.push(`${formatINR(totals.pendingIncome)} in`);
  if (pending.length) notes.push(`Pending, not counted: ${pending.join(', ')}`);
  if (totals.uncounted) notes.push(`${totals.uncounted} not counted (open to see why)`);
  if (!complete) notes.push('Still downloading: this month may be incomplete');
  return {
    spent: formatINR(totals.spend),
    earned: formatINR(totals.income),
    notes,
  };
}
