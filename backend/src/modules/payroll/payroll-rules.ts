import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of payroll (SRS FR-HR-03): a monthly payslip from the staff
 * member's salary scale and allowances, less unpaid absence, then the
 * deductions in order. A deduction is a percentage (of the gross, the basic
 * salary or an earlier deduction, with an optional ceiling on that base), a
 * fixed amount, or progressive brackets. Amounts are whole francs (FCFA);
 * every computed amount is rounded to the franc.
 */

export const DEDUCTION_KINDS = ['percent', 'fixed', 'brackets'] as const;
export type DeductionKind = (typeof DEDUCTION_KINDS)[number];

export interface Bracket {
  /** upper end of the band (inclusive); null: no end */
  upTo: number | null;
  /** percent charged on the part of the base inside the band */
  rate: number;
}

export interface DeductionRule {
  code: string;
  name: string;
  kind: DeductionKind;
  /** "gross", "basic", or the code of an earlier deduction */
  base: string;
  /** percent, for kind "percent" (4.2 = 4.2 %) */
  rate: number | null;
  /** francs, for kind "fixed" */
  amount: number | null;
  /** the base is counted up to this amount at most (percent and brackets) */
  cap: number | null;
  brackets: Bracket[] | null;
}

export interface Allowance {
  name: string;
  amount: number;
}

export const MAX_SALARY = 100_000_000;

const tidy = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');

export function checkScale(input: { code: string; name: string; basicSalary: number }): { ok: true; code: string; name: string; basicSalary: number } | { ok: false; problem: Problem } {
  const code = tidy(input.code).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(code)) return { ok: false, problem: { code: 'SCALE_CODE_INVALID', message: 'The scale code is 1 to 20 letters, digits or dashes, for example T2.' } };
  const name = tidy(input.name);
  if (name.length < 2 || name.length > 80) return { ok: false, problem: { code: 'SCALE_NAME_INVALID', message: 'Name the scale (2 to 80 characters).' } };
  if (!Number.isInteger(input.basicSalary) || input.basicSalary < 0 || input.basicSalary > MAX_SALARY) {
    return { ok: false, problem: { code: 'SALARY_INVALID', message: 'The basic salary is a whole number of francs, 0 or more.' } };
  }
  return { ok: true, code, name, basicSalary: input.basicSalary };
}

export function checkAllowances(list: readonly Allowance[]): { ok: true; allowances: Allowance[] } | { ok: false; problem: Problem } {
  const out: Allowance[] = [];
  const seen = new Set<string>();
  for (const a of list) {
    const name = tidy(a.name);
    if (name.length < 2 || name.length > 60) return { ok: false, problem: { code: 'ALLOWANCE_INVALID', message: 'Name each allowance (2 to 60 characters).' } };
    if (!Number.isInteger(a.amount) || a.amount <= 0 || a.amount > MAX_SALARY) {
      return { ok: false, problem: { code: 'ALLOWANCE_INVALID', message: `${name}: the amount is a whole number of francs above 0.` } };
    }
    if (seen.has(name.toLowerCase())) return { ok: false, problem: { code: 'ALLOWANCE_INVALID', message: `${name} is listed twice.` } };
    seen.add(name.toLowerCase());
    out.push({ name, amount: a.amount });
  }
  return { ok: true, allowances: out };
}

/** Checks the deductions as a whole: codes unique, each base known and computed before it. */
export function checkDeductions(rules: readonly DeductionRule[]): Problem | null {
  const known = new Set(['gross', 'basic']);
  for (const [i, r] of rules.entries()) {
    const at = `Deduction ${i + 1}`;
    if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(r.code)) return { code: 'DEDUCTION_INVALID', message: `${at}: the code is 1 to 20 capital letters, digits or _, for example CNPS.` };
    if (known.has(r.code)) return { code: 'DEDUCTION_INVALID', message: `${at}: the code ${r.code} is used twice.` };
    if (tidy(r.name).length < 2) return { code: 'DEDUCTION_INVALID', message: `${at}: give it a name.` };
    if (!known.has(r.base)) return { code: 'DEDUCTION_INVALID', message: `${r.code}: its base must be the gross, the basic salary or a deduction listed before it.` };
    if (r.cap !== null && (!Number.isInteger(r.cap) || r.cap <= 0)) return { code: 'DEDUCTION_INVALID', message: `${r.code}: the ceiling is a whole number of francs above 0.` };
    if (r.kind === 'percent' && (r.rate === null || !(r.rate > 0 && r.rate <= 100))) return { code: 'DEDUCTION_INVALID', message: `${r.code}: the rate is a percentage above 0, up to 100.` };
    if (r.kind === 'fixed' && (r.amount === null || !Number.isInteger(r.amount) || r.amount <= 0)) return { code: 'DEDUCTION_INVALID', message: `${r.code}: the amount is a whole number of francs above 0.` };
    if (r.kind === 'brackets') {
      const b = r.brackets ?? [];
      if (b.length === 0) return { code: 'DEDUCTION_INVALID', message: `${r.code}: give at least one band.` };
      for (const [j, band] of b.entries()) {
        if (!(band.rate >= 0 && band.rate <= 100)) return { code: 'DEDUCTION_INVALID', message: `${r.code}: band ${j + 1} has a rate between 0 and 100.` };
        const last = j === b.length - 1;
        if (last !== (band.upTo === null)) return { code: 'DEDUCTION_INVALID', message: `${r.code}: only the last band is open-ended.` };
        if (band.upTo !== null && (!Number.isInteger(band.upTo) || band.upTo <= (j > 0 ? (b[j - 1].upTo ?? 0) : 0))) {
          return { code: 'DEDUCTION_INVALID', message: `${r.code}: the bands go up, each ending above the one before.` };
        }
      }
    }
    known.add(r.code);
  }
  return null;
}

/** Progressive bands: each rate applies only to the part of the base inside its band. */
export function bracketTax(base: number, brackets: readonly Bracket[]): number {
  let tax = 0;
  let lower = 0;
  for (const b of brackets) {
    const upper = b.upTo ?? Infinity;
    if (base > lower) tax += ((Math.min(base, upper) - lower) * b.rate) / 100;
    lower = upper;
  }
  return tax;
}

export interface PayInput {
  basic: number;
  allowances: readonly Allowance[];
  /** working days without pay in the month (unpaid leave, unexcused absence) */
  unpaidDays: number;
  workingDays: number;
}

export interface Payslip {
  basic: number;
  allowances: Allowance[];
  allowancesTotal: number;
  unpaidDays: number;
  /** basic ÷ working days × unpaid days */
  absenceDeduction: number;
  gross: number;
  deductions: { code: string; name: string; amount: number }[];
  totalDeductions: number;
  net: number;
}

export function computePayslip(input: PayInput, rules: readonly DeductionRule[]): Payslip {
  const allowancesTotal = input.allowances.reduce((s, a) => s + a.amount, 0);
  const days = Math.max(0, Math.min(input.unpaidDays, input.workingDays));
  const absenceDeduction = input.workingDays > 0 ? Math.round((input.basic / input.workingDays) * days) : 0;
  const gross = Math.max(0, input.basic + allowancesTotal - absenceDeduction);
  const values = new Map<string, number>([
    ['gross', gross],
    ['basic', input.basic],
  ]);
  const deductions: Payslip['deductions'] = [];
  for (const r of rules) {
    const raw = values.get(r.base) ?? 0;
    const base = r.cap !== null ? Math.min(raw, r.cap) : raw;
    let amount = 0;
    if (r.kind === 'percent') amount = (base * (r.rate ?? 0)) / 100;
    else if (r.kind === 'fixed') amount = gross > 0 ? (r.amount ?? 0) : 0;
    else amount = bracketTax(base, r.brackets ?? []);
    const rounded = Math.round(amount);
    values.set(r.code, rounded);
    deductions.push({ code: r.code, name: r.name, amount: rounded });
  }
  const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0);
  return {
    basic: input.basic,
    allowances: [...input.allowances],
    allowancesTotal,
    unpaidDays: days,
    absenceDeduction,
    gross,
    deductions,
    totalDeductions,
    net: gross - totalDeductions,
  };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (m: string) => MONTH.test(m);

/** Every Monday-to-Friday of a month "YYYY-MM". */
export function workingDaysOf(month: string): string[] {
  const out: string[] = [];
  const d = new Date(`${month}-01T00:00:00Z`);
  while (d.toISOString().slice(0, 7) === month) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Working days of the month with no pay: approved unpaid leave and recorded absences, each day counted once. */
export function unpaidDaysOf(month: string, unpaidLeave: readonly { start: string; end: string }[], absences: readonly string[]): string[] {
  const days = new Set<string>();
  for (const day of workingDaysOf(month)) {
    if (unpaidLeave.some((l) => l.start <= day && day <= l.end) || absences.includes(day)) days.add(day);
  }
  return [...days].sort();
}

/**
 * Example deductions, to start from and adapt. They follow the shape of
 * Cameroon's payroll (pension contribution, housing fund, progressive income
 * tax with a council surcharge) but the school must confirm each rate and
 * band with its accountant before paying salaries.
 */
export const EXAMPLE_DEDUCTIONS: DeductionRule[] = [
  { code: 'PENSION', name: 'Pension contribution (employee)', kind: 'percent', base: 'gross', rate: 4.2, amount: null, cap: 750_000, brackets: null },
  { code: 'HOUSING', name: 'Housing fund (employee)', kind: 'percent', base: 'gross', rate: 1, amount: null, cap: null, brackets: null },
  {
    code: 'INCOME_TAX',
    name: 'Income tax',
    kind: 'brackets',
    base: 'gross',
    rate: null,
    amount: null,
    cap: null,
    brackets: [
      { upTo: 62_000, rate: 0 },
      { upTo: 166_667, rate: 10 },
      { upTo: 250_000, rate: 15 },
      { upTo: 416_667, rate: 25 },
      { upTo: null, rate: 35 },
    ],
  },
  { code: 'COUNCIL_TAX', name: 'Council surcharge on income tax', kind: 'percent', base: 'INCOME_TAX', rate: 10, amount: null, cap: null, brackets: null },
];
