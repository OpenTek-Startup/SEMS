/**
 * Pure rules of the financial reports (SRS FR-FN-06): the cashier's day,
 * fee aging, and revenue against expenditure by week or month. Amounts are
 * whole francs (FCFA); days are "YYYY-MM-DD".
 */

export const AGING_BUCKETS = ['current', 'days1to30', 'days31to60', 'days61to90', 'over90'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export const BUCKET_NAMES: Record<AgingBucket, string> = {
  current: 'Not yet due',
  days1to30: '1–30 days late',
  days31to60: '31–60 days late',
  days61to90: '61–90 days late',
  over90: 'Over 90 days late',
};

export type Aging = Record<AgingBucket, number>;

export const emptyAging = (): Aging => ({ current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 });

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function bucketOf(dueDate: string | null, today: string): AgingBucket {
  if (dueDate === null || dueDate >= today) return 'current';
  const late = daysBetween(dueDate, today);
  if (late <= 30) return 'days1to30';
  if (late <= 60) return 'days31to60';
  if (late <= 90) return 'days61to90';
  return 'over90';
}

/**
 * What a student still owes, by how late it is. Payments settle the oldest
 * fees first (by due date; fees without a date last), so what remains is
 * the most recent debt.
 */
export function agingOf(fees: readonly { amount: number; dueDate: string | null }[], paid: number, today: string): Aging {
  const sorted = [...fees].sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31'));
  const out = emptyAging();
  let credit = Math.max(0, paid);
  for (const fee of sorted) {
    const settled = Math.min(credit, fee.amount);
    credit -= settled;
    const left = fee.amount - settled;
    if (left > 0) out[bucketOf(fee.dueDate, today)] += left;
  }
  return out;
}

export function addAging(a: Aging, b: Aging): Aging {
  const out = emptyAging();
  for (const k of AGING_BUCKETS) out[k] = a[k] + b[k];
  return out;
}

export const agingTotal = (a: Aging) => AGING_BUCKETS.reduce((s, k) => s + a[k], 0);
export const agingLate = (a: Aging) => agingTotal(a) - a.current;

export interface Money {
  day: string;
  amount: number;
}

export type Period = 'day' | 'week' | 'month';

/** The first day of the period a day falls in: itself, its Monday, or the 1st of its month. */
export function periodStart(day: string, period: Period): string {
  if (period === 'day') return day;
  if (period === 'month') return `${day.slice(0, 7)}-01`;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function nextPeriod(start: string, period: Period): string {
  const d = new Date(`${start}T00:00:00Z`);
  if (period === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (period === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

export interface BalanceRow {
  /** first day of the period */
  start: string;
  fees: number;
  shop: number;
  income: number;
  expenses: number;
  /** income − expenses */
  net: number;
  /** running net since the start of the report */
  cumulative: number;
}

/**
 * Revenue (fees received, shop takings) against expenditure (expenses paid)
 * for every period from `from` to `to`, including the empty ones.
 */
export function balanceSheet(
  data: { fees: readonly Money[]; shop: readonly Money[]; expenses: readonly Money[] },
  from: string,
  to: string,
  period: Period,
): { rows: BalanceRow[]; totals: Omit<BalanceRow, 'start' | 'cumulative'> } {
  const rows = new Map<string, BalanceRow>();
  for (let s = periodStart(from, period); s <= to; s = nextPeriod(s, period)) {
    rows.set(s, { start: s, fees: 0, shop: 0, income: 0, expenses: 0, net: 0, cumulative: 0 });
  }
  const put = (list: readonly Money[], key: 'fees' | 'shop' | 'expenses') => {
    for (const m of list) {
      if (m.day < from || m.day > to) continue;
      const row = rows.get(periodStart(m.day, period));
      if (row) row[key] += m.amount;
    }
  };
  put(data.fees, 'fees');
  put(data.shop, 'shop');
  put(data.expenses, 'expenses');
  let running = 0;
  const list = [...rows.values()].map((r) => {
    const income = r.fees + r.shop;
    const net = income - r.expenses;
    running += net;
    return { ...r, income, net, cumulative: running };
  });
  const sum = (k: 'fees' | 'shop' | 'income' | 'expenses' | 'net') => list.reduce((s, r) => s + r[k], 0);
  return { rows: list, totals: { fees: sum('fees'), shop: sum('shop'), income: sum('income'), expenses: sum('expenses'), net: sum('net') } };
}

export interface Takings {
  kind: 'fee' | 'shop';
  number: string;
  amount: number;
  method: string;
  cashier: string;
  voided: boolean;
}

export interface CashierLine {
  cashier: string;
  count: number;
  total: number;
  fees: number;
  shop: number;
  byMethod: Record<string, number>;
  voided: number;
}

/** What each cashier took in: fee receipts and shop sales, by method; voided ones counted apart. */
export function cashierDay(takings: readonly Takings[]): { cashiers: CashierLine[]; total: number; byMethod: Record<string, number> } {
  const byCashier = new Map<string, CashierLine>();
  const byMethod: Record<string, number> = {};
  for (const t of takings) {
    const line = byCashier.get(t.cashier) ?? { cashier: t.cashier, count: 0, total: 0, fees: 0, shop: 0, byMethod: {}, voided: 0 };
    if (t.voided) {
      line.voided += 1;
    } else {
      line.count += 1;
      line.total += t.amount;
      if (t.kind === 'fee') line.fees += t.amount;
      else line.shop += t.amount;
      line.byMethod[t.method] = (line.byMethod[t.method] ?? 0) + t.amount;
      byMethod[t.method] = (byMethod[t.method] ?? 0) + t.amount;
    }
    byCashier.set(t.cashier, line);
  }
  const cashiers = [...byCashier.values()].sort((a, b) => b.total - a.total || a.cashier.localeCompare(b.cashier));
  return { cashiers, total: cashiers.reduce((s, c) => s + c.total, 0), byMethod };
}
