import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of the school's master calendar (SRS FR-CM-04): term dates,
 * exams, holidays, parent-teacher meetings and other events, each shown to
 * the people it concerns.
 */

export const EVENT_CATEGORIES = ['exam', 'holiday', 'meeting', 'sports', 'cultural', 'deadline', 'other'] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

export const CATEGORY_NAMES: Record<EventCategory | 'term', string> = {
  term: 'Term',
  exam: 'Exams',
  holiday: 'Holiday',
  meeting: 'Meeting',
  sports: 'Sports',
  cultural: 'Cultural',
  deadline: 'Deadline',
  other: 'Other',
};

/** everyone; staff only; parents (and staff); students (and staff). */
export const AUDIENCES = ['everyone', 'staff', 'parents', 'students'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** An event cannot last longer than this many days. */
export const MAX_EVENT_DAYS = 120;
/** One calendar request covers at most this many days. */
export const MAX_RANGE_DAYS = 400;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isDay(text: string): boolean {
  if (!DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function spanDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

export interface EventInput {
  title: string;
  category: string;
  audience: string;
  startDate: string;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  location?: string | null;
  description?: string | null;
}

export interface CleanEvent {
  title: string;
  category: EventCategory;
  audience: Audience;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
}

const tidy = (s: string | null | undefined) => {
  const t = (s ?? '').trim().replace(/\s+/g, ' ');
  return t === '' ? null : t;
};

/** Checks and tidies an event. Times are for one-day events only; an end time needs a start time. */
export function checkEvent(input: EventInput): { ok: true; event: CleanEvent } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  const title = tidy(input.title);
  if (!title || title.length < 3) return bad('TITLE_REQUIRED', 'Give the event a title of at least 3 characters.');
  if (title.length > 120) return bad('TITLE_TOO_LONG', 'The title cannot be longer than 120 characters.');
  if (!(EVENT_CATEGORIES as readonly string[]).includes(input.category)) return bad('CATEGORY_INVALID', 'Choose the kind of event.');
  if (!(AUDIENCES as readonly string[]).includes(input.audience)) return bad('AUDIENCE_INVALID', 'Choose who the event is for.');
  const startDate = input.startDate;
  const endDate = input.endDate || input.startDate;
  if (!isDay(startDate) || !isDay(endDate)) return bad('DATES_INVALID', 'Give the dates of the event.');
  if (endDate < startDate) return bad('DATES_INVALID', 'The event ends before it starts.');
  if (spanDays(startDate, endDate) > MAX_EVENT_DAYS) return bad('DATES_INVALID', `An event cannot last more than ${MAX_EVENT_DAYS} days.`);
  const startTime = tidy(input.startTime);
  const endTime = tidy(input.endTime);
  if ((startTime && !TIME.test(startTime)) || (endTime && !TIME.test(endTime))) return bad('TIME_INVALID', 'Times are written HH:MM, for example 14:30.');
  if (endTime && !startTime) return bad('TIME_INVALID', 'Give the start time too.');
  if ((startTime || endTime) && endDate !== startDate) return bad('TIME_INVALID', 'Times are only for events of a single day.');
  if (startTime && endTime && endTime <= startTime) return bad('TIME_INVALID', 'The event ends before it starts.');
  const location = tidy(input.location);
  if (location && location.length > 120) return bad('LOCATION_TOO_LONG', 'The place cannot be longer than 120 characters.');
  const description = (input.description ?? '').trim() || null;
  if (description && description.length > 2000) return bad('DESCRIPTION_TOO_LONG', 'The description cannot be longer than 2000 characters.');
  return {
    ok: true,
    event: { title, category: input.category as EventCategory, audience: input.audience as Audience, startDate, endDate, startTime, endTime, location, description },
  };
}

/** The permissions of the family portals: holding only these, a person is a parent or a student, not staff. */
export const FAMILY_PERMISSIONS = ['student.portal.view', 'student.self.view'] as const;

/**
 * Which audiences a viewer sees. Staff (and whoever manages the calendar)
 * see every event; a parent sees events for everyone and for parents; a
 * student, for everyone and for students. Someone who is both (a parent who
 * is also a student) sees both.
 */
export function visibleAudiences(viewer: { manager: boolean; permissions: ReadonlySet<string> }): Audience[] {
  const staff = [...viewer.permissions].some((p) => !(FAMILY_PERMISSIONS as readonly string[]).includes(p));
  if (viewer.manager || staff) return [...AUDIENCES];
  const out: Audience[] = ['everyone'];
  if (viewer.permissions.has('student.portal.view')) out.push('parents');
  if (viewer.permissions.has('student.self.view')) out.push('students');
  return out;
}

export function checkRange(from: string, to: string): Problem | null {
  if (!isDay(from) || !isDay(to)) return { code: 'RANGE_INVALID', message: 'Give the period as two dates (from, to).' };
  if (to < from) return { code: 'RANGE_INVALID', message: 'The end of the period is before its start.' };
  if (spanDays(from, to) > MAX_RANGE_DAYS) return { code: 'RANGE_INVALID', message: `Ask for at most ${MAX_RANGE_DAYS} days at a time.` };
  return null;
}

export function overlapsRange(e: { startDate: string; endDate: string }, from: string, to: string): boolean {
  return e.startDate <= to && from <= e.endDate;
}

/** Sorted by start date, then all-day before timed, then time, then title. */
export function byStart<T extends { startDate: string; startTime: string | null; title: string }>(a: T, b: T): number {
  return (
    a.startDate.localeCompare(b.startDate) ||
    (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
    a.title.localeCompare(b.title)
  );
}
