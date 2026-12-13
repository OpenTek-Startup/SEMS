/**
 * Pure rules of the Students module, kept free of Nest/Prisma so every rule
 * is unit-tested. Checks return a Problem (or null); the service picks the
 * HTTP status.
 */
import { formatDay } from '../academic/academic-rules';
import { changedFields, cleanText, fold, normalizePhone, type Problem } from '../staff/staff-rules';

export { changedFields, cleanText, normalizePhone, type Problem };

export type Gender = 'male' | 'female';
export type StudentStatus = 'active' | 'inactive';

export const MATRICULE_PREFIX = 'STU-';
const MATRICULE = /^[A-Z0-9][A-Z0-9/-]{1,19}$/;

/** "  nf/2026/ 014 " -> "NF/2026/014"; null when it cannot be a matricule. */
export function normalizeMatricule(value: string): string | null {
  const v = value.trim().toUpperCase().replace(/\s+/g, '');
  return MATRICULE.test(v) ? v : null;
}

/**
 * Matricule templates (SRS FR-ID-03): the school's own pattern, such as
 * "NBC/{YYYY}/####" -> NBC/2026/0001. {YYYY} or {YY} is the year of the
 * academic year; the run of # is the number, padded to that width. The
 * numbering restarts when the rest of the matricule changes (a new year).
 */
export const DEFAULT_MATRICULE_TEMPLATE = 'STU-####';
const TEMPLATE_CHARS = /^[A-Z0-9/#{}-]+$/;

export function checkMatriculeTemplate(raw: string): { ok: true; value: string } | { ok: false; problem: Problem } {
  const value = raw.trim().toUpperCase().replace(/\s+/g, '');
  const bad = (message: string) => ({ ok: false as const, problem: { code: 'TEMPLATE_INVALID', message } });
  if (!TEMPLATE_CHARS.test(value.replace(/\{YYYY\}|\{YY\}/g, ''))) return bad('Use capital letters, digits, "/" and "-", with {YYYY} or {YY} for the year and #### for the number.');
  const runs = value.match(/#+/g) ?? [];
  if (runs.length === 0) {
    // Typed a matricule (STU-2027-0001) instead of a pattern: suggest the pattern.
    const guess = patternFromExample(value);
    return bad(
      guess
        ? `This looks like a matricule, not a pattern. Use #### where the number goes and {YYYY} for the year: did you mean ${guess}?`
        : 'Put one number of 2 to 6 # signs in the template, e.g. NBC/{YYYY}/####.',
    );
  }
  if (runs.length !== 1 || runs[0].length < 2 || runs[0].length > 6) return bad('Put one number of 2 to 6 # signs in the template, e.g. ####.');
  if (/[{}]/.test(value.replace(/\{YYYY\}|\{YY\}/g, ''))) return bad('Only {YYYY} and {YY} can stand in braces.');
  const sample = formatMatricule(value, 2026, 1);
  if (!normalizeMatricule(sample) || sample.length > 20) return bad(`The matricules would look like ${sample}: at most 20 characters, starting with a letter or digit.`);
  return { ok: true, value };
}

/** STU-2027-0001 -> STU-{YYYY}-####: a year (19xx/20xx) becomes {YYYY}, the last run of 2 to 6 digits becomes # signs. */
export function patternFromExample(example: string): string | null {
  let p = example.replace(/(?<!\d)(?:19|20)\d{2}(?!\d)/, '{YYYY}');
  const runs = [...p.matchAll(/\d{2,6}/g)];
  if (runs.length === 0) return null;
  const last = runs[runs.length - 1];
  p = p.slice(0, last.index) + '#'.repeat(last[0].length) + p.slice(last.index! + last[0].length);
  return p;
}

export function formatMatricule(template: string, year: number, n: number): string {
  return template
    .replace('{YYYY}', String(year))
    .replace('{YY}', String(year % 100).padStart(2, '0'))
    .replace(/#+/, (run) => String(n).padStart(run.length, '0'));
}

/** The next matricule of the template for that year (never reuses a gap). */
export function nextMatricule(existing: readonly string[], template = DEFAULT_MATRICULE_TEMPLATE, year = new Date().getUTCFullYear()): string {
  const withYear = template.replace('{YYYY}', String(year)).replace('{YY}', String(year % 100).padStart(2, '0'));
  const [before, after] = withYear.split(/#+/);
  const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const pattern = new RegExp(`^${escape(before)}(\\d+)${escape(after ?? '')}$`);
  let max = 0;
  for (const m of existing) {
    const hit = pattern.exec(m);
    if (hit) max = Math.max(max, Number(hit[1]));
  }
  return formatMatricule(template, year, max + 1);
}

/** Born at least 2 and at most 40 years before today (catches typos such as 2062 or 1926). */
export function checkDateOfBirth(born: Date, today: Date): Problem | null {
  const age = (today.getTime() - born.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (age < 2 || age > 40) {
    return { code: 'DATE_OF_BIRTH_INVALID', message: `${formatDay(born)} does not look like a student's date of birth.` };
  }
  return null;
}

// -------------------------------------------------------------- views

export interface StudentRow {
  id: string;
  matricule: string;
  firstName: string;
  lastName: string;
  gender: string;
  dateOfBirth: Date | null;
  placeOfBirth: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  guardianRelationship: string | null;
  status: string;
  admittedOn: Date | null;
}

/** Where the student is in the current year, if enrolled. */
export interface CurrentPlace {
  enrollmentId: string;
  yearId: string;
  sectionId: string;
  /** "Form 1 A" */
  label: string;
}

export interface StudentView {
  id: string;
  matricule: string;
  firstName: string;
  lastName: string;
  /** "Abena Ada" (last name first, as on class lists) */
  fullName: string;
  gender: Gender;
  dateOfBirth: string | null;
  placeOfBirth: string | null;
  guardian: { name: string | null; phone: string | null; relationship: string | null } | null;
  status: StudentStatus;
  admittedOn: string | null;
  current: CurrentPlace | null;
}

export function toStudentView(row: StudentRow, current: CurrentPlace | null): StudentView {
  const hasGuardian = row.guardianName || row.guardianPhone || row.guardianRelationship;
  return {
    id: row.id,
    matricule: row.matricule,
    firstName: row.firstName,
    lastName: row.lastName,
    fullName: `${row.lastName} ${row.firstName}`,
    gender: row.gender as Gender,
    dateOfBirth: row.dateOfBirth ? formatDay(row.dateOfBirth) : null,
    placeOfBirth: row.placeOfBirth,
    guardian: hasGuardian
      ? { name: row.guardianName, phone: row.guardianPhone, relationship: row.guardianRelationship }
      : null,
    status: row.status as StudentStatus,
    admittedOn: row.admittedOn ? formatDay(row.admittedOn) : null,
    current,
  };
}

/** By last name, then first name (case- and accent-insensitive), then matricule. */
export function byStudentName(
  a: { lastName: string; firstName: string; matricule: string },
  b: { lastName: string; firstName: string; matricule: string },
): number {
  return (
    a.lastName.localeCompare(b.lastName, undefined, { sensitivity: 'base' }) ||
    a.firstName.localeCompare(b.firstName, undefined, { sensitivity: 'base' }) ||
    a.matricule.localeCompare(b.matricule)
  );
}

export interface StudentFilter {
  search?: string;
  status?: StudentStatus;
  /** students of this section in the current year */
  sectionId?: string;
  /** true: only students with no class in the current year */
  unplaced?: boolean;
}

/** Every word must appear in the name, matricule or guardian: "ada nf26" finds "Abena Ada, NF26-0001". */
export function matchesStudent(view: StudentView, search: string): boolean {
  const words = fold(search).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(
    [view.firstName, view.lastName, view.matricule, view.guardian?.name ?? '', view.guardian?.phone ?? ''].join(' '),
  );
  return words.every((w) => haystack.includes(w));
}

export function filterStudents(views: readonly StudentView[], filter: StudentFilter): StudentView[] {
  return views
    .filter((v) => !filter.status || v.status === filter.status)
    .filter((v) => !filter.sectionId || v.current?.sectionId === filter.sectionId)
    .filter((v) => !filter.unplaced || v.current === null)
    .filter((v) => !filter.search || matchesStudent(v, filter.search))
    .sort(byStudentName);
}
