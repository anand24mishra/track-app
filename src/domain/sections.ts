import { matcher } from './search.ts';
import type { SearchKey } from './search.ts';
import { monthTotals } from './totals.ts';
import type { MonthTotals } from './totals.ts';
import type { Txn } from './types.ts';

export type ListItem =
  | { type: 'month'; key: string; month: string; totals: MonthTotals | null; matches: number }
  | { type: 'txn'; key: string; txn: Txn };

/** Newest first, ties broken by id so the order never shuffles between loads. */
export function sortNewestFirst(txns: Txn[]): Txn[] {
  return txns.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * Flattens sorted transactions into month headers and rows. While searching, a
 * header says how many rows match and shows no totals: a total of a filtered
 * list would read as the month's total.
 */
export function buildList(sorted: Txn[], keys: Map<string, SearchKey>, query: string): ListItem[] {
  const matches = matcher(query);
  const visible = matches ? sorted.filter((t) => matches(keys.get(t.id) as SearchKey)) : sorted;
  const totals = new Map(monthTotals(visible).map((m) => [m.month, m]));
  const items: ListItem[] = [];
  let month = '';
  for (const txn of visible) {
    if (txn.month !== month) {
      month = txn.month;
      const m = totals.get(month) as MonthTotals;
      items.push({ type: 'month', key: `month:${month}`, month, totals: matches ? null : m, matches: m.count });
    }
    items.push({ type: 'txn', key: txn.id, txn });
  }
  return items;
}
