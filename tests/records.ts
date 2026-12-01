import type { Account } from '../src/domain/types.ts';

export const accounts: Account[] = [
  { id: 'acc_1111', bank: 'Bank', type: 'SAVINGS', last4: '1111', nickname: 'Savings' },
  { id: 'acc_2222', bank: 'Bank', type: 'CREDIT_CARD', last4: '2222', nickname: 'Card' },
];

export const shapeA = (over: Record<string, unknown> = {}) => ({
  id: 'txn_1',
  account_id: 'acc_1111',
  occurred_at: '2026-02-10T08:00:00Z',
  direction: 'debit',
  amount_minor: 10000,
  currency: 'INR',
  merchant: 'SHOP',
  category: 'SHOPPING',
  status: 'POSTED',
  updated_at: '2026-02-10T09:00:00Z',
  ...over,
});

export const shapeB = (over: Record<string, unknown> = {}) => ({
  id: '100001',
  account: '1111',
  txn_time: Date.parse('2026-02-10T08:00:00Z') / 1000,
  amount: '100.00',
  type: 'DR',
  merchant_name: 'SHOP',
  category: 'SHOPPING',
  status: 'POSTED',
  ...over,
});
