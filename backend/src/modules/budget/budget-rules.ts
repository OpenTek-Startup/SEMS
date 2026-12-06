import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of budgets and expenses (SRS FR-FN-04): each department's
 * approved budget per category for the year, the expenses paid against it,
 * and alerts when a line runs low or is overdrawn. Amounts are whole francs (XAF).
 */

export const EXPENSE_CATEGORIES = ['utilities', 'supplies', 'maintenance', 'transport', 'events', 'equipment', 'services', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CATEGORY_NAMES: Record<ExpenseCategory, string> = {
  utilities: 'Utilities',
  supplies: 'Supplies',
  maintenance: 'Maintenance',
  transport: 'Transport',
  events: 'Events',
  equipment: 'Equipment',
  services: 'Services',
  other: 'Other',
};

/** At or above this share of the budget spent, the line is flagged. */
export const WARNING_PERCENT = 80;
export const MAX_AMOUNT = 1_000_000_000_000;

export type AlertLevel = 'ok' | 'warning' | 'overdrawn';

const tidy = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');

export interface LineInput {
  department: string;
  category: string;
  amount: number;
  note?: string | null;
}

export function checkLine(input: LineInput): { ok: true; department: string; category: ExpenseCategory; amount: number; note: string | null } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  const department = tidy(input.department);
  if (department.length < 2 || department.length > 60) return bad('DEPARTMENT_INVALID', 'Name the department (2 to 60 characters).');
  if (!(EXPENSE_CATEGORIES as readonly string[]).includes(input.category)) return bad('CATEGORY_INVALID', 'Choose the kind of expense.');
  if (!Number.isInteger(input.amount) || input.amount < 0 || input.amount > MAX_AMOUNT) return bad('AMOUNT_INVALID', 'The budget is a whole number of francs, 0 or more.');
  const note = tidy(input.note) || null;
  return { ok: true, department, category: input.category as ExpenseCategory, amount: input.amount, note };
}

export interface ExpenseInput {
  amount: number;
  date: string;
  payee: string;
  description: string;
  reference?: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (t: string) => DATE.test(t) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t;

export function checkExpense(
  input: ExpenseInput,
  ctx: { today: string; yearStart: string; yearEnd: string },
): { ok: true; amount: number; date: string; payee: string; description: string; reference: string | null } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > MAX_AMOUNT) return bad('AMOUNT_INVALID', 'The amount is a whole number of francs above 0.');
  if (!isDay(input.date)) return bad('DATE_INVALID', 'Give the day the expense was paid.');
  if (input.date > ctx.today) return bad('DATE_IN_FUTURE', 'An expense cannot be paid in the future.');
  if (input.date < ctx.yearStart || input.date > ctx.yearEnd) return bad('DATE_OUTSIDE_YEAR', 'The day must fall within the academic year of the budget.');
  const payee = tidy(input.payee);
  if (payee.length < 2) return bad('PAYEE_REQUIRED', 'Who was paid?');
  const description = tidy(input.description);
  if (description.length < 3) return bad('DESCRIPTION_REQUIRED', 'What was paid for?');
  return { ok: true, amount: input.amount, date: input.date, payee, description, reference: tidy(input.reference) || null };
}

export interface Standing {
  budget: number;
  spent: number;
  remaining: number;
  /** spent / budget as a percentage; null when the budget is 0 */
  percent: number | null;
  level: AlertLevel;
}

export function standing(budget: number, spent: number): Standing {
  const percent = budget === 0 ? null : Math.round((spent / budget) * 1000) / 10;
  const level: AlertLevel = spent > budget ? 'overdrawn' : percent !== null && percent >= WARNING_PERCENT ? 'warning' : 'ok';
  return { budget, spent, remaining: budget - spent, percent, level };
}

/** "EX-2026-00042": the year the school year starts, then a number that only goes up. */
export function expenseNumber(year: number, sequence: number): string {
  return `EX-${year}-${String(sequence).padStart(5, '0')}`;
}

export function nextExpenseSequence(existing: readonly string[], year: number): number {
  const prefix = `EX-${year}-`;
  let max = 0;
  for (const n of existing) {
    if (!n.startsWith(prefix)) continue;
    const v = Number(n.slice(prefix.length));
    if (Number.isInteger(v) && v > max) max = v;
  }
  return max + 1;
}

export function formatXaf(amount: number): string {
  return `${amount.toLocaleString('en-US').replace(/,/g, ' ')} FCFA`;
}
