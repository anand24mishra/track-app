import type { Txn } from './types.ts';

/** What a transaction does to its month. Exactly one of these applies. */
export type Treatment =
  | 'spend'
  | 'income'
  | 'pendingSpend'
  | 'pendingIncome'
  | 'ownTransfer'
  | 'uncounted';

export function treatment(t: Txn): Treatment {
  if (t.own) return 'ownTransfer';
  if (t.direction === null || t.inrMinor === null) return 'uncounted';
  // Pending money can change amount or disappear, so it is shown beside the
  // totals and never inside them.
  if (t.status === 'PENDING') return t.direction === 'debit' ? 'pendingSpend' : 'pendingIncome';
  // A status we have never seen (a failed or reversed payment, say) is not
  // assumed to be money that moved.
  if (t.status !== 'POSTED') return 'uncounted';
  // Refunds are credits and count as income. This is what the checkpoint does.
  return t.direction === 'debit' ? 'spend' : 'income';
}

export type MonthTotals = {
  month: string;
  /** All in integer paise. */
  spend: number;
  income: number;
  pendingSpend: number;
  pendingIncome: number;
  /** Rows deliberately or unavoidably left out (not counting own transfers). */
  uncounted: number;
  count: number;
};

export function emptyTotals(month: string): MonthTotals {
  return { month, spend: 0, income: 0, pendingSpend: 0, pendingIncome: 0, uncounted: 0, count: 0 };
}

export function addToTotals(totals: MonthTotals, t: Txn): void {
  totals.count++;
  const kind = treatment(t);
  if (kind === 'uncounted') totals.uncounted++;
  else if (kind !== 'ownTransfer') totals[kind] += t.inrMinor as number;
}

/** Newest month first. */
export function monthTotals(txns: Txn[]): MonthTotals[] {
  const months = new Map<string, MonthTotals>();
  for (const t of txns) {
    let m = months.get(t.month);
    if (!m) months.set(t.month, (m = emptyTotals(t.month)));
    addToTotals(m, t);
  }
  return [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1));
}
