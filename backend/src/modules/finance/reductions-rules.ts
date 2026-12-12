/**
 * Pure rules for what a student really owes (SRS FR-FN-01): scholarships,
 * bursaries and other awards granted to one student, and the school's
 * sibling discount, applied to the fee items of the student's class.
 * No Nest or Prisma here, so every rule is unit-tested.
 *
 *  - An award is a percentage or a fixed number of francs, on one fee item
 *    or on all of them. It is never deleted: it is revoked, with a reason.
 *  - Awards come first, the sibling discount second, on what is left. No fee
 *    line ever goes below 0.
 *  - A fixed award on all fees reduces the earliest instalments first.
 *  - Siblings are the students enrolled this year who share a parent
 *    account or the same guardian phone number. The child with the highest
 *    fees pays in full (ties: the older matricule); the second child gets
 *    the second-child rate, every further child the third-child rate.
 *  - Amounts are whole francs, rounded down in the school's favour per line.
 */
import { MAX_AMOUNT, type FeeItemInput } from './finance-rules';
import type { Problem } from '../staff/staff-rules';

export const REDUCTION_KINDS = ['scholarship', 'bursary', 'staff_child', 'other'] as const;
export type ReductionKind = (typeof REDUCTION_KINDS)[number];
export const REDUCTION_MODES = ['percent', 'fixed'] as const;
export type ReductionMode = (typeof REDUCTION_MODES)[number];

export const KIND_LABEL: Record<ReductionKind, string> = {
  scholarship: 'Scholarship',
  bursary: 'Bursary',
  staff_child: "Staff member's child",
  other: 'Other reduction',
};

export interface Award {
  id: string;
  label: string;
  mode: ReductionMode;
  value: number;
  /** null: every fee of the student */
  feeItemId: string | null;
}

export interface SiblingPolicy {
  /** 0 to 100 */
  secondPercent: number;
  /** 0 to 100, for the third child and every further one */
  thirdPercent: number;
  /** empty: every fee item */
  feeItemIds: readonly string[];
}

export interface LineReduction {
  /** the award's id, or "sibling" */
  source: string;
  label: string;
  amount: number;
}

export interface FeeLine {
  feeItemId: string;
  name: string;
  dueDate: string | null;
  amount: number;
  reductions: LineReduction[];
  net: number;
}

export interface NetFees {
  lines: FeeLine[];
  gross: number;
  reduced: number;
  net: number;
}

/** An award as entered: a label, a percentage of 1 to 100 or a fixed amount, a reason of at most 300 characters. */
export function checkAward(input: { label: string; mode: string; value: number; reason?: string | null }): Problem | null {
  const label = input.label.trim();
  if (label.length < 2 || label.length > 80) return { code: 'REDUCTION_INVALID', message: 'Give the award a name of 2 to 80 characters.' };
  if (!(REDUCTION_MODES as readonly string[]).includes(input.mode)) return { code: 'REDUCTION_INVALID', message: 'The award is a percentage or a fixed amount.' };
  if (!Number.isInteger(input.value) || input.value <= 0) return { code: 'REDUCTION_INVALID', message: 'The value must be a whole number above 0.' };
  if (input.mode === 'percent' && input.value > 100) return { code: 'REDUCTION_INVALID', message: 'A percentage is at most 100.' };
  if (input.mode === 'fixed' && input.value > MAX_AMOUNT) return { code: 'REDUCTION_INVALID', message: 'The amount is too large.' };
  if ((input.reason ?? '').length > 300) return { code: 'REDUCTION_INVALID', message: 'The reason is at most 300 characters.' };
  return null;
}

/** The sibling rates: whole percentages from 0 to 100; the third child never gets less than the second. */
export function checkSiblingPolicy(p: { secondPercent: number; thirdPercent: number }): Problem | null {
  for (const v of [p.secondPercent, p.thirdPercent]) {
    if (!Number.isInteger(v) || v < 0 || v > 100) return { code: 'SIBLING_POLICY_INVALID', message: 'Rates are whole percentages from 0 to 100.' };
  }
  if (p.thirdPercent < p.secondPercent) {
    return { code: 'SIBLING_POLICY_INVALID', message: 'The rate for the third child cannot be lower than for the second.' };
  }
  return null;
}

/** The sibling rate for a child's rank in the family (1 = pays in full). */
export function siblingPercent(rank: number, policy: SiblingPolicy | null): number {
  if (!policy || rank <= 1) return 0;
  return rank === 2 ? policy.secondPercent : policy.thirdPercent;
}

/**
 * The fee lines of one student after awards and the sibling discount.
 * `fees` are the class's fee items in due-date order (feesForClass).
 */
export function applyReductions(fees: readonly FeeItemInput[], awards: readonly Award[], sibling: { percent: number; feeItemIds: readonly string[] } | null): NetFees {
  const lines: FeeLine[] = fees.map((f) => ({ feeItemId: f.id, name: f.name, dueDate: f.dueDate, amount: f.amount, reductions: [], net: f.amount }));
  const take = (line: FeeLine, source: string, label: string, wanted: number): number => {
    const amount = Math.max(0, Math.min(Math.floor(wanted), line.net));
    if (amount > 0) {
      line.reductions.push({ source, label, amount });
      line.net -= amount;
    }
    return amount;
  };
  for (const a of awards) {
    const targets = a.feeItemId === null ? lines : lines.filter((l) => l.feeItemId === a.feeItemId);
    if (a.mode === 'percent') {
      for (const l of targets) take(l, a.id, a.label, (l.amount * a.value) / 100);
    } else {
      let left = a.value;
      for (const l of targets) {
        if (left <= 0) break;
        left -= take(l, a.id, a.label, left);
      }
    }
  }
  if (sibling && sibling.percent > 0) {
    const eligible = sibling.feeItemIds.length === 0 ? lines : lines.filter((l) => sibling.feeItemIds.includes(l.feeItemId));
    for (const l of eligible) take(l, 'sibling', `Sibling discount (${sibling.percent}%)`, (l.net * sibling.percent) / 100);
  }
  const gross = lines.reduce((t, l) => t + l.amount, 0);
  const net = lines.reduce((t, l) => t + l.net, 0);
  return { lines, gross, reduced: gross - net, net };
}

export interface FamilyMember {
  studentId: string;
  matricule: string;
  /** gross fees of the year */
  gross: number;
  /** parent accounts linked to the student */
  guardianUserIds: readonly string[];
  /** the guardian phone on the student's record */
  guardianPhone: string | null;
}

/** "+237 6 77-12 34 56" and "677123456" are the same number. */
export function samePhoneKey(phone: string | null): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('237') && digits.length === 12) digits = digits.slice(3);
  return digits.length >= 8 ? digits : null;
}

/**
 * Groups the students into families (shared parent account or guardian
 * phone, transitively) and ranks the children of each family of two or
 * more: highest gross fees first, then the older matricule.
 */
export function familyRanks(members: readonly FamilyMember[]): Map<string, { family: number; rank: number; size: number }> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const m of members) parent.set(m.studentId, m.studentId);
  const byKey = new Map<string, string>();
  for (const m of members) {
    const keys = [...m.guardianUserIds.map((u) => `u:${u}`), ...(samePhoneKey(m.guardianPhone) ? [`p:${samePhoneKey(m.guardianPhone)}`] : [])];
    for (const k of keys) {
      const first = byKey.get(k);
      if (first) union(first, m.studentId);
      else byKey.set(k, m.studentId);
    }
  }
  const groups = new Map<string, FamilyMember[]>();
  for (const m of members) groups.set(find(m.studentId), [...(groups.get(find(m.studentId)) ?? []), m]);
  const out = new Map<string, { family: number; rank: number; size: number }>();
  let family = 0;
  const ordered = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => minMatricule(a).localeCompare(minMatricule(b), undefined, { numeric: true }));
  for (const g of ordered) {
    family++;
    g.sort((a, b) => b.gross - a.gross || a.matricule.localeCompare(b.matricule, undefined, { numeric: true }));
    g.forEach((m, i) => out.set(m.studentId, { family, rank: i + 1, size: g.length }));
  }
  return out;
}

function minMatricule(g: readonly FamilyMember[]): string {
  return g.map((m) => m.matricule).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0] ?? '';
}

/** "INV-2026-00007": the year the school year starts, then a number that only goes up. */
export function invoiceNumber(year: number, sequence: number): string {
  return `INV-${year}-${String(sequence).padStart(5, '0')}`;
}

/** The next invoice number after those already issued with this year's prefix. */
export function nextInvoiceSequence(existing: readonly string[], year: number): number {
  const prefix = `INV-${year}-`;
  let max = 0;
  for (const r of existing) {
    if (!r.startsWith(prefix)) continue;
    const n = Number(r.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}
