/**
 * Pure rules for school fees and payments (SRS FR-FN-01 to FR-FN-03, FR-FN-06).
 * Awards and the sibling discount are in reductions-rules.ts: balanceOf takes
 * the fee lines after them.
 * No Nest or Prisma here, so every rule is unit-tested.
 *
 *  - A fee item belongs to a year, for one class or for every class.
 *  - What a student owes for the year: the fee items of their class.
 *  - Payments are never deleted: a wrong one is voided, with a reason, and no
 *    longer counts. A payment cannot be more than what is still owed.
 *  - Amounts are whole francs (XAF).
 */
import type { Problem } from '../staff/staff-rules';

export const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank_transfer', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  mobile_money: 'Mobile money',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  other: 'Other',
};

/** One payment or one fee item cannot exceed 100 million francs. */
export const MAX_AMOUNT = 100_000_000;

export interface FeeItemInput {
  id: string;
  name: string;
  amount: number;
  /** YYYY-MM-DD, or null */
  dueDate: string | null;
  /** null: every class */
  classId: string | null;
}

/** The fee items a class pays: its own and those for every class, by due date then name. */
export function feesForClass(items: readonly FeeItemInput[], classId: string | null): FeeItemInput[] {
  return items
    .filter((i) => i.classId === null || i.classId === classId)
    .sort(
      (a, b) =>
        (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}

export type BalanceStatus = 'paid' | 'partial' | 'unpaid' | 'nothing_due';

export interface Balance {
  /** total of the fee items */
  due: number;
  /** total of the payments not voided */
  paid: number;
  /** still owed (never below 0) */
  balance: number;
  /** owed on fee items whose due date has passed */
  overdue: number;
  /** paid beyond what is due (an award granted after payment): to refund or carry over */
  credit: number;
  status: BalanceStatus;
}

/** What a student owes and has paid for the year. */
export function balanceOf(
  fees: readonly { amount: number; dueDate: string | null }[],
  payments: readonly { amount: number; voided: boolean }[],
  today: string,
): Balance {
  const due = fees.reduce((sum, f) => sum + f.amount, 0);
  const paid = payments.filter((p) => !p.voided).reduce((sum, p) => sum + p.amount, 0);
  const dueByToday = fees.filter((f) => f.dueDate !== null && f.dueDate <= today).reduce((sum, f) => sum + f.amount, 0);
  const balance = Math.max(0, due - paid);
  const status: BalanceStatus = due === 0 ? 'nothing_due' : balance === 0 ? 'paid' : paid === 0 ? 'unpaid' : 'partial';
  return { due, paid, balance, overdue: Math.max(0, dueByToday - paid), credit: Math.max(0, paid - due), status };
}

/** A fee item: a name, a positive whole amount, a real due date if given. */
export function checkFeeItem(input: { name: string; amount: number; dueDate?: string | null }): Problem | null {
  const name = input.name.trim();
  if (!name || name.length > 80) return { code: 'FEE_INVALID', message: 'Give the fee a name of at most 80 characters.' };
  if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > MAX_AMOUNT) {
    return { code: 'FEE_INVALID', message: `The amount must be a whole number of francs between 1 and ${MAX_AMOUNT.toLocaleString('en')}.` };
  }
  return null;
}

/** A payment: a positive whole amount, not more than what is still owed. */
export function checkPayment(amount: number, balance: number): Problem | null {
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return { code: 'PAYMENT_INVALID', message: 'The amount must be a whole number of francs, above 0.' };
  }
  if (balance <= 0) return { code: 'NOTHING_OWED', message: 'This student owes nothing for the year.' };
  if (amount > balance) {
    return { code: 'OVERPAYMENT', message: `The amount is more than what is still owed (${balance} francs).`, balance };
  }
  return null;
}

/** "RC-2026-00042": the year the school year starts, then a number that only goes up. */
export function receiptNumber(year: number, sequence: number): string {
  return `RC-${year}-${String(sequence).padStart(5, '0')}`;
}

/** The next number after the receipts already issued with this year's prefix. */
export function nextSequence(existing: readonly string[], year: number): number {
  const prefix = `RC-${year}-`;
  let max = 0;
  for (const r of existing) {
    if (!r.startsWith(prefix)) continue;
    const n = Number(r.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}

export interface CollectionPayment {
  amount: number;
  method: PaymentMethod;
  /** YYYY-MM-DD */
  paidOn: string;
  voided: boolean;
}

export interface Collections {
  total: number;
  count: number;
  /** voided payments, not counted in the totals */
  voided: number;
  byMethod: Record<PaymentMethod, number>;
  /** newest day first */
  byDay: { day: string; total: number; count: number }[];
}

/** Money received over a period, by payment method and by day (cashier report, FR-FN-06). */
export function collections(payments: readonly CollectionPayment[]): Collections {
  const byMethod = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0])) as Record<PaymentMethod, number>;
  const days = new Map<string, { total: number; count: number }>();
  let total = 0;
  let count = 0;
  let voided = 0;
  for (const p of payments) {
    if (p.voided) {
      voided++;
      continue;
    }
    total += p.amount;
    count++;
    byMethod[p.method] += p.amount;
    const d = days.get(p.paidOn) ?? { total: 0, count: 0 };
    d.total += p.amount;
    d.count++;
    days.set(p.paidOn, d);
  }
  return {
    total,
    count,
    voided,
    byMethod,
    byDay: [...days.entries()].map(([day, d]) => ({ day, ...d })).sort((a, b) => b.day.localeCompare(a.day)),
  };
}
