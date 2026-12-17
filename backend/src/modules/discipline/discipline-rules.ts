/**
 * Discipline rules (SRS FR-AC-08), with no database: what a commendation, an
 * infraction, a sanction, a suspension or an expulsion must say, their
 * points, who in the family sees them, and a student's conduct summary.
 */

export interface Problem {
  code: string;
  message: string;
}
type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem };

export const KINDS = ['commendation', 'infraction', 'sanction', 'suspension', 'expulsion'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = {
  commendation: 'Commendation',
  infraction: 'Infraction',
  sanction: 'Sanction',
  suspension: 'Suspension',
  expulsion: 'Expulsion',
};

/** Recorded by whoever may log incidents (teachers); the others only by the discipline officer. */
export const LOGGED_KINDS: readonly Kind[] = ['commendation', 'infraction'];
/** Kinds that answer an infraction and may name it. */
export const RESPONSES: readonly Kind[] = ['sanction', 'suspension', 'expulsion'];

export const SEVERITIES = ['minor', 'major', 'serious'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABEL: Record<Severity, string> = { minor: 'Minor', major: 'Major', serious: 'Serious' };
/** Demerit points an infraction costs unless another number is given. */
export const DEFAULT_DEMERITS: Record<Severity, number> = { minor: 1, major: 3, serious: 5 };
export const MAX_POINTS = 20;
/** The longest suspension recorded at once; longer ones are recorded again. */
export const MAX_SUSPENSION_DAYS = 30;

/** Suggestions shown on the form; any other wording is accepted. */
export const SUGGESTED_CATEGORIES: Record<Kind, readonly string[]> = {
  commendation: ['Academic excellence', 'Good conduct', 'Leadership', 'Helping others', 'Sports', 'Improvement'],
  infraction: ['Lateness', 'Absence without excuse', 'Uniform', 'Disrespect', 'Fighting', 'Phone in class', 'Cheating', 'Damage to property', 'Bullying'],
  sanction: ['Verbal warning', 'Written warning', 'Detention', 'Community work', 'Parents summoned', 'Disciplinary council'],
  suspension: ['Suspension'],
  expulsion: ['Expulsion'],
};

export interface RecordInput {
  kind?: string;
  category?: string;
  severity?: string | null;
  points?: number | null;
  description?: string;
  occurredOn?: string;
  startsOn?: string | null;
  endsOn?: string | null;
  infractionId?: string | null;
  staffOnly?: boolean;
}

export interface CheckedRecord {
  kind: Kind;
  category: string;
  severity: Severity | null;
  /** merits positive, demerits negative */
  points: number;
  description: string;
  occurredOn: string;
  startsOn: string | null;
  endsOn: string | null;
  infractionId: string | null;
  staffOnly: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const bad = (code: string, message: string): { ok: false; problem: Problem } => ({ ok: false, problem: { code, message } });

/** Days from one date to another, both counted. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * Checks a new record. `today` stops records dated in the future (a
 * suspension may start later, but is decided today at the latest).
 */
export function checkRecord(input: RecordInput, today: string): Result<CheckedRecord> {
  const kind = input.kind as Kind;
  if (!(KINDS as readonly string[]).includes(kind)) return bad('DISCIPLINE_KIND', 'Choose a commendation, an infraction, a sanction, a suspension or an expulsion.');
  const category = (input.category ?? '').trim().replace(/\s+/g, ' ');
  if (category.length < 2 || category.length > 80) return bad('DISCIPLINE_CATEGORY', 'Give the reason in a few words (2 to 80 characters), such as "Lateness" or "Detention".');
  const description = (input.description ?? '').trim();
  if (description.length < 5 || description.length > 2000) return bad('DISCIPLINE_DESCRIPTION', 'Describe what happened (5 to 2000 characters).');
  if (!isDay(input.occurredOn)) return bad('DISCIPLINE_DATE', 'Give the date it happened (YYYY-MM-DD).');
  if (input.occurredOn > today) return bad('DISCIPLINE_DATE', 'The date cannot be in the future.');

  let severity: Severity | null = null;
  let points = 0;
  const given = input.points ?? null;
  if (given !== null && (!Number.isInteger(given) || given < 0 || given > MAX_POINTS)) return bad('DISCIPLINE_POINTS', `Points are a whole number from 0 to ${MAX_POINTS}.`);
  if (kind === 'infraction') {
    severity = (input.severity ?? '') as Severity;
    if (!(SEVERITIES as readonly string[]).includes(severity)) return bad('DISCIPLINE_SEVERITY', 'Choose how serious the infraction is: minor, major or serious.');
    points = -(given ?? DEFAULT_DEMERITS[severity]) || 0;
  } else if (kind === 'commendation') {
    points = given ?? 1;
  }

  let startsOn: string | null = null;
  let endsOn: string | null = null;
  if (kind === 'suspension') {
    if (!isDay(input.startsOn) || !isDay(input.endsOn)) return bad('SUSPENSION_DATES', 'Give the first and the last day of the suspension.');
    if (input.endsOn < input.startsOn) return bad('SUSPENSION_DATES', 'The last day of the suspension is before the first.');
    if (input.startsOn < input.occurredOn) return bad('SUSPENSION_DATES', 'A suspension starts on or after the day it was decided.');
    if (daysBetween(input.startsOn, input.endsOn) > MAX_SUSPENSION_DAYS) return bad('SUSPENSION_DATES', `A suspension is recorded for ${MAX_SUSPENSION_DAYS} days at most.`);
    startsOn = input.startsOn;
    endsOn = input.endsOn;
  }

  const infractionId = RESPONSES.includes(kind) ? (input.infractionId ?? null) : null;
  if (kind === 'expulsion' && !infractionId) return bad('INFRACTION_REQUIRED', 'An expulsion must name the infraction it answers.');
  const staffOnly = kind === 'infraction' ? Boolean(input.staffOnly) : false;

  return { ok: true, value: { kind, category, severity, points, description, occurredOn: input.occurredOn, startsOn, endsOn, infractionId, staffOnly } };
}

/** The void reason: required, a sentence. */
export function checkVoidReason(reason: string | undefined): Result<string> {
  const r = (reason ?? '').trim();
  if (r.length < 5 || r.length > 500) return bad('REASON_REQUIRED', 'Say why this record is voided (5 to 500 characters).');
  return { ok: true, value: r };
}

export interface SummaryRow {
  kind: string;
  points: number;
  startsOn: string | null;
  endsOn: string | null;
  voided: boolean;
}

export interface ConductSummary {
  commendations: number;
  infractions: number;
  sanctions: number;
  suspensions: number;
  expulsions: number;
  merits: number;
  demerits: number;
  /** merits minus demerits */
  balance: number;
  /** the suspension under way today, if any */
  suspendedUntil: string | null;
  /** a suspension that has not started yet */
  suspensionFrom: string | null;
}

/** Counts and points of the records still standing (voided ones do not count). */
export function summarise(rows: SummaryRow[], today: string): ConductSummary {
  const live = rows.filter((r) => !r.voided);
  const count = (k: Kind) => live.filter((r) => r.kind === k).length;
  const merits = live.filter((r) => r.points > 0).reduce((t, r) => t + r.points, 0);
  const demerits = -live.filter((r) => r.points < 0).reduce((t, r) => t + r.points, 0);
  const suspensions = live.filter((r) => r.kind === 'suspension' && r.startsOn && r.endsOn);
  const current = suspensions.filter((r) => r.startsOn! <= today && today <= r.endsOn!).map((r) => r.endsOn!).sort();
  const coming = suspensions.filter((r) => r.startsOn! > today).map((r) => r.startsOn!).sort();
  return {
    commendations: count('commendation'),
    infractions: count('infraction'),
    sanctions: count('sanction'),
    suspensions: count('suspension'),
    expulsions: count('expulsion'),
    merits,
    demerits,
    balance: merits - demerits,
    suspendedUntil: current.at(-1) ?? null,
    suspensionFrom: coming[0] ?? null,
  };
}

/** Whether the student's family (parents and the student) sees a record. */
export const familySees = (row: { staffOnly: boolean; voided: boolean }) => !row.staffOnly && !row.voided;

/**
 * Who may void a record: the discipline officer any record; whoever logged
 * a commendation or an infraction, their own, on the day they logged it.
 */
export function mayVoid(row: { kind: string; recordedByUserId: string; createdOn: string }, actor: { userId: string; manages: boolean }, today: string): boolean {
  if (actor.manages) return true;
  return LOGGED_KINDS.includes(row.kind as Kind) && row.recordedByUserId === actor.userId && row.createdOn === today;
}
