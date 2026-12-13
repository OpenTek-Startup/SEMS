/**
 * Pure rules for departments and employment contracts (SRS FR-HR-01): a
 * department has a unique name and an optional head; a contract has a type,
 * a start and, unless permanent, an end. Contracts ending soon are listed so
 * the school renews or ends them in time.
 */
import type { Problem } from './staff-rules';

export const CONTRACT_TYPES = ['permanent', 'fixed_term', 'part_time', 'temporary', 'volunteer'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const CONTRACT_LABEL: Record<ContractType, string> = {
  permanent: 'Permanent',
  fixed_term: 'Fixed term',
  part_time: 'Part time',
  temporary: 'Temporary',
  volunteer: 'Volunteer',
};

export function checkDepartmentName(name: string): { ok: true; value: string } | { ok: false; problem: Problem } {
  const v = name.trim().replace(/\s+/g, ' ');
  if (v.length < 2 || v.length > 80) return { ok: false, problem: { code: 'DEPARTMENT_INVALID', message: 'Give the department a name of 2 to 80 characters.' } };
  return { ok: true, value: v };
}

/**
 * A contract: a known type; a start date; an end date after the start for
 * every type but permanent, and none for a permanent contract.
 */
export function checkContract(input: { type: string; start: string | null; end: string | null }): Problem | null {
  if (!(CONTRACT_TYPES as readonly string[]).includes(input.type)) {
    return { code: 'CONTRACT_INVALID', message: `The contract is one of: ${CONTRACT_TYPES.map((t) => CONTRACT_LABEL[t].toLowerCase()).join(', ')}.` };
  }
  if (!input.start) return { code: 'CONTRACT_INVALID', message: 'Give the date the contract starts.' };
  if (input.type === 'permanent') {
    if (input.end) return { code: 'CONTRACT_INVALID', message: 'A permanent contract has no end date.' };
    return null;
  }
  if (!input.end) return { code: 'CONTRACT_INVALID', message: 'Give the date this contract ends.' };
  if (input.end <= input.start) return { code: 'CONTRACT_INVALID', message: 'The contract must end after it starts.' };
  return null;
}

/** Whole days from `today` to `end` (negative once it has ended). Dates are "YYYY-MM-DD". */
export function daysUntil(end: string, today: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/**
 * The contracts of active staff that end within `within` days, or have
 * already ended, soonest first.
 */
export function endingContracts<T extends { contractEnd: string | null; status: string }>(staff: readonly T[], today: string, within: number): (T & { daysLeft: number })[] {
  return staff
    .filter((s) => s.status === 'active' && s.contractEnd !== null)
    .map((s) => ({ ...s, daysLeft: daysUntil(s.contractEnd!, today) }))
    .filter((s) => s.daysLeft <= within)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * Teaching certifications and other qualifications on a staff dossier
 * (SRS FR-ID-05): what, who issued it, when, and until when if it expires.
 */
export function checkCertification(
  input: { title: string; issuer: string; reference?: string | null; issuedOn: string; expiresOn?: string | null },
  today: string,
): { ok: true; value: { title: string; issuer: string; reference: string | null; issuedOn: string; expiresOn: string | null } } | { ok: false; problem: Problem } {
  const bad = (message: string) => ({ ok: false as const, problem: { code: 'CERTIFICATION_INVALID', message } });
  const title = input.title.trim().replace(/\s+/g, ' ');
  const issuer = input.issuer.trim().replace(/\s+/g, ' ');
  const reference = (input.reference ?? '').trim() || null;
  if (title.length < 2 || title.length > 120) return bad('The certification name has 2 to 120 characters, e.g. "Teaching diploma (DIPES II)".');
  if (issuer.length < 2 || issuer.length > 120) return bad('Say who issued it (2 to 120 characters), e.g. "ENS Yaoundé".');
  if (reference && reference.length > 60) return bad('The reference number has at most 60 characters.');
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(input.issuedOn)) return bad('The date of issue must be a date such as 2019-07-15.');
  if (input.issuedOn > today) return bad('The date of issue cannot be in the future.');
  const expiresOn = input.expiresOn || null;
  if (expiresOn && !day.test(expiresOn)) return bad('The expiry date must be a date such as 2029-07-15.');
  if (expiresOn && expiresOn <= input.issuedOn) return bad('A certification expires after it was issued.');
  return { ok: true, value: { title, issuer, reference, issuedOn: input.issuedOn, expiresOn } };
}

/** Certifications that expire within `within` days or have expired, soonest first. */
export function expiringCertifications<T extends { expiresOn: string | null }>(rows: readonly T[], today: string, within: number): (T & { daysLeft: number })[] {
  return rows
    .filter((r): r is T & { expiresOn: string } => r.expiresOn !== null)
    .map((r) => ({ ...r, daysLeft: daysUntil(r.expiresOn, today) }))
    .filter((r) => r.daysLeft <= within)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}
