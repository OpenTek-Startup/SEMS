/**
 * Pure rules for the weekly timetable (SRS FR-AC-03). No Nest or Prisma here,
 * so every rule is unit-tested.
 *
 *  - The school sets its periods for the year (the bell times): lessons and
 *    breaks, numbered, in order, never overlapping.
 *  - A slot puts one subject of a class in one lesson period of one day.
 *    The teacher is the one assigned to that subject in that class.
 *  - In the same day and period, a teacher cannot be in two classes, and a
 *    room cannot hold two classes.
 */
import type { Problem } from '../academic/academic-rules';

/** 1 = Monday ... 6 = Saturday. */
export const DAYS = [1, 2, 3, 4, 5, 6] as const;
export const DAY_NAMES: Record<number, string> = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' };
export const MAX_PERIODS = 14;

export type PeriodKind = 'lesson' | 'break';

export interface PeriodInput {
  number: number;
  /** "07:30" */
  start: string;
  end: string;
  kind: PeriodKind;
  /** "Break", "Lunch"… (optional) */
  label?: string | null;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Checks the bell times of a year: 1 to 14 periods, numbered 1, 2, 3… in
 * order, each starting before it ends and after the previous one ends.
 * Returns them sorted, labels cleaned.
 */
export function checkPeriods(input: readonly PeriodInput[]): { ok: true; periods: PeriodInput[] } | { ok: false; problem: Problem } {
  const bad = (message: string) => ({ ok: false as const, problem: { code: 'PERIODS_INVALID', message } });
  if (input.length === 0 || input.length > MAX_PERIODS) return bad(`Give between 1 and ${MAX_PERIODS} periods.`);
  const periods = [...input]
    .map((p) => ({ ...p, label: p.label?.trim() ? p.label.trim().slice(0, 30) : null }))
    .sort((a, b) => a.number - b.number);
  for (const [i, p] of periods.entries()) {
    if (p.number !== i + 1) return bad('Number the periods 1, 2, 3… without gaps.');
    if (!TIME.test(p.start) || !TIME.test(p.end)) return bad(`Period ${p.number}: give the times as 07:30.`);
    if (minutes(p.start) >= minutes(p.end)) return bad(`Period ${p.number} must start before it ends.`);
    if (i > 0 && minutes(p.start) < minutes(periods[i - 1].end)) return bad(`Period ${p.number} starts before period ${i} ends.`);
  }
  if (!periods.some((p) => p.kind === 'lesson')) return bad('At least one period must be a lesson.');
  return { ok: true, periods };
}

export interface SlotRow {
  id: string;
  sectionId: string;
  day: number;
  period: number;
  subjectId: string;
  /** the staff member teaching it (null: no teacher assigned yet) */
  staffMemberId: string | null;
  room: string | null;
}

export interface SlotRequest {
  sectionId: string;
  day: number;
  period: number;
  subjectId: string;
  staffMemberId: string | null;
  room: string | null;
}

/** Room names compare without case or extra spaces ("Lab 1" = "lab  1"). */
export const sameRoom = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Whether a slot can go in: a school day, an existing lesson period, a
 * subject the class takes, and no clash. The class's own slot in the same
 * cell is replaced, so it is not a clash.
 */
export function checkSlot(
  request: SlotRequest,
  context: {
    periods: readonly PeriodInput[];
    days: readonly number[];
    /** subjects the class of the section takes */
    classSubjects: ReadonlySet<string>;
    /** every slot of the year, any class */
    slots: readonly SlotRow[];
  },
): Problem | null {
  if (!context.days.includes(request.day)) {
    return { code: 'DAY_INVALID', message: 'Choose a school day, Monday to Saturday.' };
  }
  const period = context.periods.find((p) => p.number === request.period);
  if (!period) return { code: 'PERIOD_NOT_FOUND', message: `There is no period ${request.period}. Set the periods of the year first.` };
  if (period.kind !== 'lesson') return { code: 'NOT_A_LESSON', message: `Period ${request.period} is a break.` };
  if (!context.classSubjects.has(request.subjectId)) {
    return { code: 'SUBJECT_NOT_IN_CLASS', message: 'This class does not take that subject. Add it to the class first.' };
  }
  const sameTime = context.slots.filter((s) => s.day === request.day && s.period === request.period && s.sectionId !== request.sectionId);
  if (request.staffMemberId) {
    const busy = sameTime.find((s) => s.staffMemberId === request.staffMemberId);
    if (busy) {
      return {
        code: 'TEACHER_BUSY',
        message: `The teacher already has a class on ${DAY_NAMES[request.day]}, period ${request.period}.`,
        sectionId: busy.sectionId,
      };
    }
  }
  if (request.room) {
    const taken = sameTime.find((s) => sameRoom(s.room, request.room));
    if (taken) {
      return {
        code: 'ROOM_BUSY',
        message: `${(taken.room ?? request.room).trim()} is already used on ${DAY_NAMES[request.day]}, period ${request.period}.`,
        sectionId: taken.sectionId,
      };
    }
  }
  return null;
}

/** Lessons per week of each subject in a section, from its slots. */
export function weeklyLoad(slots: readonly { subjectId: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of slots) out.set(s.subjectId, (out.get(s.subjectId) ?? 0) + 1);
  return out;
}

/** The default bell times, so a school starts with something sensible. */
export const DEFAULT_PERIODS: PeriodInput[] = [
  { number: 1, start: '07:30', end: '08:25', kind: 'lesson' },
  { number: 2, start: '08:25', end: '09:20', kind: 'lesson' },
  { number: 3, start: '09:20', end: '10:15', kind: 'lesson' },
  { number: 4, start: '10:15', end: '10:35', kind: 'break', label: 'Break' },
  { number: 5, start: '10:35', end: '11:30', kind: 'lesson' },
  { number: 6, start: '11:30', end: '12:25', kind: 'lesson' },
  { number: 7, start: '12:25', end: '13:15', kind: 'break', label: 'Lunch' },
  { number: 8, start: '13:15', end: '14:10', kind: 'lesson' },
  { number: 9, start: '14:10', end: '15:05', kind: 'lesson' },
];
