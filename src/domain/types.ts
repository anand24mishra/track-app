export type Account = {
  id: string;
  bank: string;
  type: string;
  last4: string;
  nickname: string;
};

/** A record exactly as the API sent it. Two shapes exist; see normalize.ts. */
export type RawRecord = Record<string, unknown>;

export type Direction = 'debit' | 'credit';

/** One transaction, whichever shape it arrived in. */
export type Txn = {
  id: string;
  /** Account id from /v1/accounts, or "last4:XXXX" if it matches none. */
  accountId: string;
  /** Epoch milliseconds. */
  at: number;
  /** Calendar month in India, "YYYY-MM". */
  month: string;
  /** null when the record's direction is not one we recognise. */
  direction: Direction | null;
  /** Integer minor units of `currency`. null when the amount cannot be read. */
  amountMinor: number | null;
  currency: string;
  /** Integer paise. null for a foreign row that came without an INR value. */
  inrMinor: number | null;
  merchant: string;
  category: string | null;
  status: string;
  updatedAt: number | null;
  /** Set when the money moved to or from another account of the same user. */
  own: { accountId: string } | null;
  raw: RawRecord;
};
