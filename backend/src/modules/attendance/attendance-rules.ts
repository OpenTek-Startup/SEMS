/**
 * Attendance rules (mockup 09), free of Nest and Prisma so they are unit-tested.
 *
 *  - One register per section per school day. Every student on the class
 *    list is present unless marked absent, late or excused.
 *  - Today's register can be taken and corrected by its teacher. A past day
 *    needs attendance.register.edit_late; a future day is refused.
 *  - Report cards and the student page count, over a period: absences
 *    (absent), excused absences, and late arrivals.
 */
import type { Problem } from '../academic/academic-rules';

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface Counts {
  present: number;
  absent: number;
  late: number;
  excused: number;
}

/** null: the register of `day` may be saved; otherwise why not. Days are "YYYY-MM-DD". */
export function checkRegisterDay(day: string, today: string, canEditPast: boolean): Problem | null {
  if (day > today) return { code: 'FUTURE_DAY', message: 'A register cannot be taken for a day that has not come yet.' };
  if (day < today && !canEditPast) {
    return { code: 'PAST_REGISTER', message: 'Only the administrator can take or change the register of a past day.' };
  }
  return null;
}

/** Saturday or Sunday (no register expected; it can still be taken). */
export function isWeekend(day: string): boolean {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
}

export interface LineInput {
  studentId: string;
  status: AttendanceStatus;
  note?: string | null;
}

/**
 * The lines to save for a register: one per student of the class list,
 * present unless given otherwise. Lines for students not on the list are
 * refused; a student given twice is refused.
 */
export function registerLines(
  roster: readonly string[],
  given: readonly LineInput[],
): { ok: true; lines: { studentId: string; status: AttendanceStatus; note: string | null }[] } | { ok: false; problem: Problem } {
  const onList = new Set(roster);
  const seen = new Set<string>();
  for (const g of given) {
    if (!onList.has(g.studentId)) {
      return { ok: false, problem: { code: 'NOT_IN_SECTION', message: 'A student on the register is not in this class.', studentId: g.studentId } };
    }
    if (seen.has(g.studentId)) {
      return { ok: false, problem: { code: 'DUPLICATE_STUDENT', message: 'A student appears twice on the register.', studentId: g.studentId } };
    }
    seen.add(g.studentId);
  }
  const byId = new Map(given.map((g) => [g.studentId, g]));
  return {
    ok: true,
    lines: roster.map((studentId) => {
      const g = byId.get(studentId);
      const note = g?.note?.trim() ? g.note.trim().slice(0, 200) : null;
      return { studentId, status: g?.status ?? 'present', note };
    }),
  };
}

export function countStatuses(statuses: readonly AttendanceStatus[]): Counts {
  const counts: Counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const s of statuses) counts[s]++;
  return counts;
}

/** Per student over a period: absences, excused absences, late arrivals, and the days counted. */
export function studentTotals(
  records: readonly { studentId: string; status: AttendanceStatus }[],
): Map<string, Counts & { days: number }> {
  const totals = new Map<string, Counts & { days: number }>();
  for (const r of records) {
    const t = totals.get(r.studentId) ?? { present: 0, absent: 0, late: 0, excused: 0, days: 0 };
    t[r.status]++;
    t.days++;
    totals.set(r.studentId, t);
  }
  return totals;
}

/** Attendance rate in %, 1 decimal: present or late out of the days counted. */
export function attendanceRate(c: Counts): number | null {
  const days = c.present + c.absent + c.late + c.excused;
  return days === 0 ? null : Math.round(((c.present + c.late) / days) * 1000) / 10;
}

/**
 * Chronic absence (SRS FR-AC-07). Only unexcused absences count. A student is
 * flagged at 3 absences or more, or at 10% of the days counted or more (with
 * at least 2 absences, over 5 days or more, so one bad day is not an alert).
 * "severe" at 6 absences or more, or 20% of the days or more.
 */
export const ABSENCE_ALERT = { absences: 3, rate: 10, minAbsences: 2, minDays: 5, severeAbsences: 6, severeRate: 20 } as const;

export interface AbsenceAlert extends Counts {
  studentId: string;
  days: number;
  /** unexcused absences out of the days counted, in %, 1 decimal */
  absenceRate: number;
  level: 'warning' | 'severe';
}

export function absenceAlerts(totals: ReadonlyMap<string, Counts & { days: number }>): AbsenceAlert[] {
  const out: AbsenceAlert[] = [];
  for (const [studentId, t] of totals) {
    if (t.days === 0 || t.absent === 0) continue;
    const rate = Math.round((t.absent / t.days) * 1000) / 10;
    const byCount = t.absent >= ABSENCE_ALERT.absences;
    const byRate = t.days >= ABSENCE_ALERT.minDays && t.absent >= ABSENCE_ALERT.minAbsences && rate >= ABSENCE_ALERT.rate;
    if (!byCount && !byRate) continue;
    const severe = t.absent >= ABSENCE_ALERT.severeAbsences || (t.days >= ABSENCE_ALERT.minDays && rate >= ABSENCE_ALERT.severeRate);
    out.push({ studentId, ...t, absenceRate: rate, level: severe ? 'severe' : 'warning' });
  }
  return out.sort((a, b) => b.absent - a.absent || b.absenceRate - a.absenceRate || a.studentId.localeCompare(b.studentId));
}

// ------------------------------------------- lesson registers (FR-AC-07, period level)

/** The timetable day of a date: 1 = Monday … 6 = Saturday, 7 = Sunday. */
export function weekday(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export interface LessonRecord {
  subjectId: string;
  day: string;
  period: number;
  status: AttendanceStatus;
}

export interface SubjectAttendance extends Counts {
  subjectId: string;
  /** lessons with a register */
  lessons: number;
  /** unexcused absences out of the lessons, in %, 1 decimal */
  absenceRate: number;
}

/** A student's lessons, subject by subject: how many were recorded and how they went. Most absences first. */
export function lessonsBySubject(records: readonly LessonRecord[]): SubjectAttendance[] {
  const out = new Map<string, SubjectAttendance>();
  for (const r of records) {
    const s = out.get(r.subjectId) ?? { subjectId: r.subjectId, lessons: 0, present: 0, absent: 0, late: 0, excused: 0, absenceRate: 0 };
    s.lessons++;
    s[r.status]++;
    out.set(r.subjectId, s);
  }
  for (const s of out.values()) s.absenceRate = Math.round((s.absent / s.lessons) * 1000) / 10;
  return [...out.values()].sort((a, b) => b.absent - a.absent || b.absenceRate - a.absenceRate || a.subjectId.localeCompare(b.subjectId));
}

/**
 * Lessons skipped: marked absent (unexcused) from a lesson on a day the
 * daily register has the student present or late, so they were at school.
 * In day then period order.
 */
export function skippedLessons(
  daily: ReadonlyMap<string, AttendanceStatus>,
  lessons: readonly LessonRecord[],
): LessonRecord[] {
  return lessons
    .filter((l) => l.status === 'absent' && (daily.get(l.day) === 'present' || daily.get(l.day) === 'late'))
    .sort((a, b) => a.day.localeCompare(b.day) || a.period - b.period);
}
