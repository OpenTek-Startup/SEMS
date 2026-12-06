import { agingOf, balanceSheet, bucketOf, cashierDay, periodStart } from './analytics-rules';

describe('financial report rules', () => {
  it('ages debts by how late they are', () => {
    const today = '2026-12-06';
    expect(bucketOf(null, today)).toBe('current');
    expect(bucketOf('2026-12-06', today)).toBe('current');
    expect(bucketOf('2026-11-06', today)).toBe('days1to30');
    expect(bucketOf('2026-10-07', today)).toBe('days31to60');
    expect(bucketOf('2026-09-07', today)).toBe('days61to90');
    expect(bucketOf('2026-09-06', today)).toBe('over90');
    const fees = [
      { amount: 50_000, dueDate: '2026-09-07' },
      { amount: 30_000, dueDate: '2026-11-20' },
      { amount: 20_000, dueDate: '2027-01-10' },
      { amount: 5_000, dueDate: null },
    ];
    // 60 000 paid: the September fee is settled, 10 000 of November's too
    expect(agingOf(fees, 60_000, today)).toEqual({ current: 25_000, days1to30: 20_000, days31to60: 0, days61to90: 0, over90: 0 });
    expect(agingOf(fees, 0, today)).toEqual({ current: 25_000, days1to30: 30_000, days31to60: 0, days61to90: 50_000, over90: 0 });
    expect(agingOf(fees, 200_000, today)).toEqual({ current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 });
  });

  it('puts days into weeks and months', () => {
    expect(periodStart('2026-12-06', 'week')).toBe('2026-11-30'); // a Sunday: its Monday
    expect(periodStart('2026-12-07', 'week')).toBe('2026-12-07');
    expect(periodStart('2026-12-06', 'month')).toBe('2026-12-01');
  });

  it('sets revenue against expenditure, period by period', () => {
    const sheet = balanceSheet(
      {
        fees: [{ day: '2026-10-05', amount: 100_000 }, { day: '2026-11-15', amount: 50_000 }],
        shop: [{ day: '2026-11-02', amount: 12_000 }],
        expenses: [{ day: '2026-10-20', amount: 30_000 }, { day: '2026-12-01', amount: 90_000 }, { day: '2027-01-01', amount: 1 }],
      },
      '2026-10-01',
      '2026-12-31',
      'month',
    );
    expect(sheet.rows.map((r) => [r.start, r.income, r.expenses, r.net, r.cumulative])).toEqual([
      ['2026-10-01', 100_000, 30_000, 70_000, 70_000],
      ['2026-11-01', 62_000, 0, 62_000, 132_000],
      ['2026-12-01', 0, 90_000, -90_000, 42_000],
    ]);
    expect(sheet.totals).toEqual({ fees: 150_000, shop: 12_000, income: 162_000, expenses: 120_000, net: 42_000 });
    expect(balanceSheet({ fees: [], shop: [], expenses: [] }, '2026-12-01', '2026-12-14', 'week').rows.map((r) => r.start)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
    ]);
  });

  it("adds up a cashier's day", () => {
    const day = cashierDay([
      { kind: 'fee', number: 'RC-1', amount: 50_000, method: 'cash', cashier: 'Peter', voided: false },
      { kind: 'shop', number: 'SL-1', amount: 4_500, method: 'mobile_money', cashier: 'Peter', voided: false },
      { kind: 'fee', number: 'RC-2', amount: 20_000, method: 'cash', cashier: 'Clara', voided: false },
      { kind: 'fee', number: 'RC-3', amount: 9_999, method: 'cash', cashier: 'Clara', voided: true },
    ]);
    expect(day.total).toBe(74_500);
    expect(day.byMethod).toEqual({ cash: 70_000, mobile_money: 4_500 });
    expect(day.cashiers.map((c) => [c.cashier, c.count, c.total, c.fees, c.shop, c.voided])).toEqual([
      ['Peter', 2, 54_500, 50_000, 4_500, 0],
      ['Clara', 1, 20_000, 20_000, 0, 1],
    ]);
  });
});
