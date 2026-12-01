import { minorDigits, parseDecimal } from './money.ts';
import { istMonth, parseTimestamp } from './time.ts';
import type { Account, Direction, RawRecord, Txn } from './types.ts';

// The API mixes two record shapes, and a record's id does not tell you which one
// it is: a numeric id can come back from the change feed in the newer shape. So
// every field is read from whichever name is present.

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const integer = (v: unknown): number | null => (Number.isSafeInteger(v) ? (v as number) : null);
const object = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : null;

export function recordId(raw: unknown): string | null {
  const id = object(raw)?.id;
  if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
  return text(id);
}

function readDirection(raw: RawRecord): Direction | null {
  const v = (text(raw.direction) ?? text(raw.type) ?? '').toUpperCase();
  if (v === 'DEBIT' || v === 'DR') return 'debit';
  if (v === 'CREDIT' || v === 'CR') return 'credit';
  return null;
}

const accountByLast4 = (accounts: Account[], last4: string) => {
  const found = accounts.filter((a) => a.last4 === last4);
  return found.length === 1 ? found[0] : null;
};

/**
 * Own-account money is identified only by the structured fields the bank gives:
 * `counterparty.type = OWN_ACCOUNT`, or a `linked_account` that is one of the
 * user's accounts. Category and merchant text are not used; "TRANSFERS_OUT" to
 * another person is real spending.
 */
function readOwn(raw: RawRecord, accounts: Account[]): Txn['own'] {
  const counterparty = object(raw.counterparty);
  if (counterparty?.type === 'OWN_ACCOUNT') {
    return { accountId: text(counterparty.account_id) ?? 'unknown' };
  }
  const linked = text(raw.linked_account);
  const account = linked ? accountByLast4(accounts, linked) : null;
  return account ? { accountId: account.id } : null;
}

/** Returns null only when the record cannot be placed in time or identified. */
export function normalize(raw: RawRecord, accounts: Account[]): Txn | null {
  const id = recordId(raw);
  const at = parseTimestamp(raw.occurred_at ?? raw.txn_time);
  if (id === null || at === null) return null;

  const currency = (text(raw.currency) ?? 'INR').toUpperCase();
  const digits = minorDigits(currency);
  let amountMinor = 'amount_minor' in raw ? integer(raw.amount_minor) : parseDecimal(raw.amount, digits);
  // Direction carries the sign. A negative amount is something we do not understand.
  if (amountMinor !== null && amountMinor < 0) amountMinor = null;

  const fx = integer(object(raw.fx)?.inr_minor);
  const inrMinor = currency === 'INR' ? amountMinor : fx !== null && fx >= 0 ? fx : null;

  const last4 = text(raw.account);
  const accountId =
    text(raw.account_id) ??
    (last4 ? (accountByLast4(accounts, last4)?.id ?? `last4:${last4}`) : 'unknown');

  return {
    id,
    accountId,
    at,
    month: istMonth(at),
    direction: readDirection(raw),
    amountMinor,
    currency,
    inrMinor,
    merchant: text(raw.merchant) ?? text(raw.merchant_name) ?? 'Unknown merchant',
    category: text(raw.category),
    status: (text(raw.status) ?? 'UNKNOWN').toUpperCase(),
    updatedAt: parseTimestamp(raw.updated_at),
    own: readOwn(raw, accounts),
    raw,
  };
}
