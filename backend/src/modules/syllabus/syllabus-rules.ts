import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of syllabus progress (SRS FR-AC-02): the planned topics of a
 * subject for a class, the date each one is covered in each section, and
 * how far each section is against the plan and the term calendar.
 */

export const MAX_TOPICS = 200;
/** A topic covered up to this many days after its planned date is still on time. */
export const ON_TIME_DAYS = 7;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isDay(text: string): boolean {
  if (!DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface Period {
  start: string;
  end: string;
}

export interface TopicInput {
  title: string;
  plannedDate?: string | null;
}

/** Checks a topic: a title, and a planned date inside its term (or the year when it has no term). */
export function checkTopic(input: TopicInput, within: Period & { name: string }): { ok: true; title: string; plannedDate: string | null } | { ok: false; problem: Problem } {
  const title = input.title.trim().replace(/\s+/g, ' ');
  if (title.length < 3) return { ok: false, problem: { code: 'TITLE_REQUIRED', message: 'Give the topic a title of at least 3 characters.' } };
  if (title.length > 200) return { ok: false, problem: { code: 'TITLE_TOO_LONG', message: 'The title cannot be longer than 200 characters.' } };
  const plannedDate = input.plannedDate?.trim() || null;
  if (plannedDate) {
    if (!isDay(plannedDate)) return { ok: false, problem: { code: 'DATE_INVALID', message: 'Give the planned date as a date.' } };
    if (plannedDate < within.start || plannedDate > within.end) {
      return { ok: false, problem: { code: 'DATE_OUTSIDE_PERIOD', message: `The planned date must fall within ${within.name} (${within.start} to ${within.end}).` } };
    }
  }
  return { ok: true, title, plannedDate };
}

/** A coverage date: a real day, not in the future, inside the academic year. */
export function checkCoverage(coveredOn: string, today: string, year: Period): Problem | null {
  if (!isDay(coveredOn)) return { code: 'DATE_INVALID', message: 'Give the day the topic was covered.' };
  if (coveredOn > today) return { code: 'DATE_IN_FUTURE', message: 'A topic cannot be covered in the future.' };
  if (coveredOn < year.start || coveredOn > year.end) return { code: 'DATE_OUTSIDE_PERIOD', message: 'The day must fall within the academic year.' };
  return null;
}

export type Pace = 'ahead' | 'on_track' | 'behind' | 'not_planned';

export interface TopicState {
  id: string;
  plannedDate: string | null;
  coveredOn: string | null;
}

export interface Progress {
  topics: number;
  covered: number;
  /** topics planned for today or earlier */
  due: number;
  /** due and not covered yet */
  overdue: number;
  /** covered more than ON_TIME_DAYS after the planned date */
  coveredLate: number;
  /** covered / topics, as a percentage (null without topics) */
  percent: number | null;
  /** due / topics: where the plan says the class should be */
  expectedPercent: number | null;
  pace: Pace;
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

/**
 * How a section stands against the plan on a given day. Ahead: more topics
 * covered than are due; behind: fewer covered than are due; on track: as many.
 */
export function progress(topics: readonly TopicState[], today: string): Progress {
  const covered = topics.filter((t) => t.coveredOn).length;
  const due = topics.filter((t) => t.plannedDate && t.plannedDate <= today).length;
  const overdue = topics.filter((t) => t.plannedDate && t.plannedDate <= today && !t.coveredOn).length;
  const coveredLate = topics.filter((t) => t.plannedDate && t.coveredOn && daysBetween(t.plannedDate, t.coveredOn) > ON_TIME_DAYS).length;
  const planned = topics.some((t) => t.plannedDate);
  let pace: Pace = 'not_planned';
  if (planned) pace = covered > due ? 'ahead' : covered < due ? 'behind' : 'on_track';
  return {
    topics: topics.length,
    covered,
    due,
    overdue,
    coveredLate,
    percent: pct(covered, topics.length),
    expectedPercent: planned ? pct(due, topics.length) : null,
    pace,
  };
}

/** Moves the topics into the order given; every topic must be listed exactly once. */
export function checkOrder(current: readonly string[], wanted: readonly string[]): Problem | null {
  if (wanted.length !== current.length || new Set(wanted).size !== wanted.length || wanted.some((id) => !current.includes(id))) {
    return { code: 'ORDER_INVALID', message: 'List every topic of the plan exactly once.' };
  }
  return null;
}

/** Quotes a value for a CSV cell. */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
