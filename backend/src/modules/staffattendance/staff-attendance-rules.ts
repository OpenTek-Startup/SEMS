import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of staff attendance (SRS FR-HR-04): daily check-in and
 * check-out, lateness against the school's start time, and the metrics used
 * to evaluate staff. Times are "HH:MM" in the school's own time zone.
 */

export const STAFF_STATUSES = ['present', 'late', 'absent', 'excused', 'leave'] as const;
export type StaffDayStatus = (typeof STAFF_STATUSES)[number];

export const STATUS_NAMES: Record<StaffDayStatus, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  excused: 'Excused',
  leave: 'On leave',
};

export interface AttendancePolicy {
  /** when the working day starts, "07:30" */
  startTime: string;
  /** minutes after the start before a check-in counts as late */
  graceMinutes: number;
  /** when the working day ends, "15:30" */
  endTime: string;
  /** IANA time zone of the school */
  timeZone: string;
}

export const DEFAULT_POLICY: AttendancePolicy = {
  startTime: '07:30',
  graceMinutes: 10,
  endTime: '15:30',
  timeZone: 'Africa/Douala',
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (t: string) => TIME.test(t);
export const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day and the time of an instant, in the school's time zone. */
export function localNow(now: Date, timeZone: string): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

export function checkPolicy(p: AttendancePolicy): Problem | null {
  if (!isTime(p.startTime) || !isTime(p.endTime)) return { code: 'POLICY_INVALID', message: 'Times are written HH:MM, for example 07:30.' };
  if (minutesOf(p.endTime) <= minutesOf(p.startTime)) return { code: 'POLICY_INVALID', message: 'The working day ends before it starts.' };
  if (!Number.isInteger(p.graceMinutes) || p.graceMinutes < 0 || p.graceMinutes > 120) {
    return { code: 'POLICY_INVALID', message: 'The grace period is between 0 and 120 minutes.' };
  }
  if (!isTimeZone(p.timeZone)) return { code: 'POLICY_INVALID', message: 'Unknown time zone.' };
  return null;
}

/** present or late, from the check-in time. */
export function statusForCheckIn(checkIn: string, policy: AttendancePolicy): 'present' | 'late' {
  return minutesOf(checkIn) > minutesOf(policy.startTime) + policy.graceMinutes ? 'late' : 'present';
}

export interface DayLine {
  status: StaffDayStatus;
  checkIn?: string | null;
  checkOut?: string | null;
}

/**
 * Checks one line of the office register. Times only with present or late;
 * a check-in is needed for a check-out, and must come before it. When the
 * status is present or late and a check-in is given, the status follows
 * the check-in (lateness is not a matter of opinion).
 */
export function checkLine(line: DayLine, policy: AttendancePolicy): { ok: true; line: Required<DayLine> } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  if (!(STAFF_STATUSES as readonly string[]).includes(line.status)) return bad('STATUS_INVALID', 'Choose present, late, absent, excused or on leave.');
  const checkIn = line.checkIn?.trim() || null;
  const checkOut = line.checkOut?.trim() || null;
  if ((checkIn && !isTime(checkIn)) || (checkOut && !isTime(checkOut))) return bad('TIME_INVALID', 'Times are written HH:MM, for example 07:25.');
  const working = line.status === 'present' || line.status === 'late';
  if (!working && (checkIn || checkOut)) return bad('TIME_INVALID', `No times for someone ${STATUS_NAMES[line.status].toLowerCase()}.`);
  if (checkOut && !checkIn) return bad('TIME_INVALID', 'Give the check-in time too.');
  if (checkIn && checkOut && minutesOf(checkOut) <= minutesOf(checkIn)) return bad('TIME_INVALID', 'The check-out is before the check-in.');
  const status = working && checkIn ? statusForCheckIn(checkIn, policy) : line.status;
  return { ok: true, line: { status, checkIn, checkOut } };
}

export interface RecordRow {
  staffMemberId: string;
  day: string;
  status: StaffDayStatus;
  checkIn: string | null;
  checkOut: string | null;
}

export interface StaffSummary {
  staffMemberId: string;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  leave: number;
  /** present / (present + late), as a percentage; null when never at work */
  punctuality: number | null;
  /** (present + late) / days that were not leave or excused; null when none */
  attendance: number | null;
  /** average check-in time, "07:22" */
  averageCheckIn: string | null;
  /** average minutes between check-in and check-out, on days with both */
  averageMinutes: number | null;
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

export function summarise(staffMemberId: string, rows: readonly RecordRow[]): StaffSummary {
  const mine = rows.filter((r) => r.staffMemberId === staffMemberId);
  const count = (s: StaffDayStatus) => mine.filter((r) => r.status === s).length;
  const [present, late, absent, excused, leave] = [count('present'), count('late'), count('absent'), count('excused'), count('leave')];
  const ins = mine.filter((r) => r.checkIn).map((r) => minutesOf(r.checkIn!));
  const spans = mine.filter((r) => r.checkIn && r.checkOut).map((r) => minutesOf(r.checkOut!) - minutesOf(r.checkIn!));
  return {
    staffMemberId,
    recorded: mine.length,
    present,
    late,
    absent,
    excused,
    leave,
    punctuality: pct(present, present + late),
    attendance: pct(present + late, present + late + absent),
    averageCheckIn: ins.length ? timeOf(Math.round(ins.reduce((s, m) => s + m, 0) / ins.length)) : null,
    averageMinutes: spans.length ? Math.round(spans.reduce((s, m) => s + m, 0) / spans.length) : null,
  };
}
