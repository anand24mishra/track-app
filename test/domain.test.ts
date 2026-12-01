import { describe, expect, it } from 'vitest';
import { formatINR, formatMoney, parseDecimal } from '../src/domain/money.ts';
import { normalize } from '../src/domain/normalize.ts';
import { fold, matcher, searchKey } from '../src/domain/search.ts';
import { buildList, sortNewestFirst } from '../src/domain/sections.ts';
import { istDateTime, istMonth, monthLabel, parseTimestamp } from '../src/domain/time.ts';
import { monthTotals, treatment } from '../src/domain/totals.ts';
import { accounts, shapeA, shapeB } from './records.ts';

const read = (raw: object) => normalize(raw as Record<string, unknown>, accounts)!;

describe('money', () => {
  it('reads decimal strings as exact paise', () => {
    expect(parseDecimal('516.49')).toBe(51649);
    expect(parseDecimal('0.50')).toBe(50);
    expect(parseDecimal('7')).toBe(700);
    expect(parseDecimal('7.5')).toBe(750);
    expect(parseDecimal('1234567.89')).toBe(123456789);
    // 1.005 * 100 is 100.49999999999999 in floating point.
    expect(parseDecimal('1.0050')).toBeNull();
    expect(parseDecimal('10.0100')).toBe(1001);
  });

  it('refuses anything that is not an exact amount', () => {
    for (const bad of ['', 'abc', '1,000.00', '1e3', '12.3.4', null, 12.5]) expect(parseDecimal(bad)).toBeNull();
  });

  it('does not drift when many amounts are added', () => {
    const txns = Array.from({ length: 1000 }, (_, i) => read(shapeB({ id: String(i), amount: '0.10' })));
    expect(monthTotals(txns)[0].spend).toBe(10000);
  });

  it('prints rupees with Indian grouping', () => {
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(5)).toBe('₹0.05');
    expect(formatINR(99999)).toBe('₹999.99');
    expect(formatINR(100000)).toBe('₹1,000.00');
    expect(formatINR(10000000)).toBe('₹1,00,000.00');
    expect(formatINR(123456789)).toBe('₹12,34,567.89');
    expect(formatINR(1234567890000)).toBe('₹12,34,56,78,900.00');
    expect(formatINR(-150000)).toBe('-₹1,500.00');
  });

  it('never prints a foreign amount as rupees', () => {
    expect(formatMoney(299, 'USD')).toBe('USD 2.99');
    expect(formatMoney(123456789, 'USD')).toBe('USD 1,234,567.89');
    expect(formatMoney(1500, 'JPY')).toBe('JPY 1,500');
  });
});

describe('Indian time', () => {
  it('changes month at midnight in India, not in UTC or on the device', () => {
    expect(istMonth(Date.parse('2026-03-31T18:29:59Z'))).toBe('2026-03');
    expect(istMonth(Date.parse('2026-03-31T18:30:00Z'))).toBe('2026-04');
    expect(istMonth(Date.parse('2025-12-31T18:40:00Z'))).toBe('2026-01');
    expect(istDateTime(Date.parse('2026-03-31T18:40:00Z'))).toBe('1 Apr 2026, 12:10 am IST');
    expect(monthLabel('2026-03')).toBe('March 2026');
  });

  it('applies the same rule to epoch seconds', () => {
    const seconds = Date.parse('2026-03-31T18:40:00Z') / 1000;
    expect(read(shapeB({ txn_time: seconds })).month).toBe('2026-04');
  });

  it('rejects a timestamp with no zone instead of guessing', () => {
    expect(parseTimestamp('2026-03-31T18:40:00')).toBeNull();
    expect(parseTimestamp('2026-04-01T00:10:00+05:30')).toBe(Date.parse('2026-03-31T18:40:00Z'));
  });
});

describe('normalising the two record shapes', () => {
  const at = '2026-02-10T08:00:00Z';
  const a = read(shapeA({ occurred_at: at, amount_minor: 51649, merchant: 'ZOMATO', category: 'FOOD' }));
  const b = read(shapeB({ txn_time: Date.parse(at) / 1000, amount: '516.49', merchant_name: 'ZOMATO', category: 'FOOD' }));

  it('produces the same transaction from either', () => {
    const same = ({ accountId, at, month, direction, amountMinor, currency, inrMinor, merchant, category, status }: typeof a) =>
      ({ accountId, at, month, direction, amountMinor, currency, inrMinor, merchant, category, status });
    expect(same(b)).toEqual(same(a));
    expect(a.accountId).toBe('acc_1111');
  });

  it('goes by the fields, not the id, because ids change shape in the change feed', () => {
    const t = read(shapeA({ id: '104535', amount_minor: 4200 }));
    expect(t.amountMinor).toBe(4200);
  });

  it('keeps a row it cannot fully read, and leaves it out of totals', () => {
    for (const raw of [
      shapeA({ amount_minor: -100 }),
      shapeA({ direction: 'sideways' }),
      shapeB({ amount: '1,000.00' }),
      shapeA({ currency: 'EUR' }), // foreign with no INR value
      shapeA({ status: 'FAILED' }),
    ]) {
      const t = read(raw);
      expect(t).not.toBeNull();
      expect(treatment(t)).toBe('uncounted');
    }
  });

  it('converts foreign money only with the value the API gave', () => {
    const t = read(shapeA({ currency: 'USD', amount_minor: 1000, fx: { inr_minor: 86661 } }));
    expect([t.amountMinor, t.currency, t.inrMinor]).toEqual([1000, 'USD', 86661]);
    expect(monthTotals([t])[0].spend).toBe(86661);
  });

  it('survives a missing category and an unknown account', () => {
    const t = read(shapeB({ category: null, account: '9999' }));
    expect(t.category).toBeNull();
    expect(t.accountId).toBe('last4:9999');
  });
});

describe('own-account transfers', () => {
  const counted = (raw: object) => monthTotals([read(raw)])[0];

  it('is excluded in the newer shape (counterparty)', () => {
    for (const direction of ['debit', 'credit']) {
      const m = counted(shapeA({ direction, counterparty: { type: 'OWN_ACCOUNT', account_id: 'acc_2222' } }));
      expect([m.spend, m.income, m.count]).toEqual([0, 0, 1]);
    }
  });

  it('is excluded in the older shape (linked_account)', () => {
    for (const type of ['DR', 'CR']) {
      const m = counted(shapeB({ type, linked_account: '2222' }));
      expect([m.spend, m.income, m.count]).toEqual([0, 0, 1]);
    }
  });

  it('does not exclude money sent to someone else, whatever it is called', () => {
    expect(counted(shapeA({ category: 'TRANSFERS_OUT', merchant: 'UPI/RAHUL SHARMA' })).spend).toBeGreaterThan(0);
    expect(counted(shapeA({ category: 'TRANSFER', merchant: 'SELF TRANSFER TO XX9075' })).spend).toBeGreaterThan(0);
    expect(counted(shapeA({ counterparty: { type: 'MERCHANT', account_id: 'x' } })).spend).toBeGreaterThan(0);
    expect(counted(shapeB({ linked_account: '7777' })).spend).toBeGreaterThan(0);
  });
});

describe('month totals', () => {
  it('shows pending money separately', () => {
    const [m] = monthTotals([
      read(shapeA({ id: 'p', status: 'PENDING', amount_minor: 500 })),
      read(shapeA({ id: 'q', amount_minor: 100 })),
    ]);
    expect([m.spend, m.pendingSpend]).toEqual([100, 500]);
  });

  it('counts a refund as income, not as negative spending', () => {
    const [m] = monthTotals([read(shapeA({ direction: 'credit', category: 'REFUND', amount_minor: 900 }))]);
    expect([m.spend, m.income]).toEqual([0, 900]);
  });

  it('counts two identical purchases with different ids twice', () => {
    const [m] = monthTotals([read(shapeA({ id: 'x1', amount_minor: 4000 })), read(shapeA({ id: 'x2', amount_minor: 4000 }))]);
    expect([m.spend, m.count]).toEqual([8000, 2]);
  });
});

describe('merchant search', () => {
  const finds = (merchant: string, query: string) => matcher(query)!(searchKey(merchant));

  it('ignores case, punctuation, emoji and accents', () => {
    expect(finds('SWIGGY*BANGALORE', 'swiggy bangalore')).toBe(true);
    expect(finds('SWIGGY*BANGALORE', 'Swig')).toBe(true);
    expect(finds('UPI/CHAI POINT', 'chaipoint')).toBe(true);
    expect(finds('☕ Third Wave Coffee', 'third wave')).toBe(true);
    expect(finds('☕ Third Wave Coffee', 'THIRDWAVE')).toBe(true);
    expect(finds('H&M INDIA', 'h&m')).toBe(true);
    expect(finds('Café Coffee Day', 'cafe')).toBe(true);
    expect(finds('ZOMATO', 'swiggy')).toBe(false);
  });

  it('keeps Devanagari vowel signs', () => {
    expect(finds('राम किराना स्टोर', 'किराना')).toBe(true);
    expect(fold('किराना')).not.toBe(fold('करन'));
    expect(finds('राम किराना स्टोर', 'करन')).toBe(false);
  });

  it('treats an empty or symbol-only query as no search', () => {
    expect(matcher('  ')).toBeNull();
    expect(matcher('☕')).toBeNull();
  });
});

describe('list building', () => {
  const txns = sortNewestFirst([
    read(shapeA({ id: 'mar', occurred_at: '2026-03-31T18:29:00Z', merchant: 'ZOMATO' })),
    read(shapeA({ id: 'apr', occurred_at: '2026-03-31T18:31:00Z', merchant: 'UBER' })),
  ]);
  const keys = new Map(txns.map((t) => [t.id, searchKey(t.merchant)]));

  it('puts one header before each month, newest first, with unique keys', () => {
    const items = buildList(txns, keys, '');
    expect(items.map((i) => i.key)).toEqual(['month:2026-04', 'apr', 'month:2026-03', 'mar']);
  });

  it('shows no totals for a filtered month', () => {
    const items = buildList(txns, keys, 'zom');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ type: 'month', totals: null, matches: 1 });
  });
});
