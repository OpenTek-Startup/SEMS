import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of staff leave (SRS FR-HR-01 leave requests, FR-HR-02 substitute
 * teachers). Dates are calendar days written "YYYY-MM-DD"; a leave counts
 * working days only (Monday to Friday).
 */

export const LEAVE_TYPES = ['annual', 'sick', 'maternity', 'paternity', 'compassionate', 'study', 'unpaid'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_TYPE_NAMES: Record<LeaveType, string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  maternity: 'Maternity leave',
  paternity: 'Paternity leave',
  compassionate: 'Compassionate leave',
  study: 'Study leave',
  unpaid: 'Unpaid leave',
};

/**
 * Working days a year for each type, until the school sets its own.
 * null: no yearly limit.
 */
export const DEFAULT_ENTITLEMENTS: Record<LeaveType, number | null> = {
  annual: 18,
  sick: 10,
  maternity: 70,
  paternity: 5,
  compassionate: 3,
  study: 10,
  unpaid: null,
};

/**
 * pending      submitted, waiting for the first review
 * recommended  reviewed and passed on, waiting for the final decision
 * approved     granted
 * rejected     refused (at either step)
 * cancelled    withdrawn by the staff member, or revoked before it started
 */
export type LeaveStatus = 'pending' | 'recommended' | 'approved' | 'rejected' | 'cancelled';
export const OPEN_STATUSES: readonly LeaveStatus[] = ['pending', 'recommended'];
/** Requests that hold days: they count against the balance and block overlaps. */
export const HOLDING_STATUSES: readonly LeaveStatus[] = ['pending', 'recommended', 'approved'];

export const MAX_SPAN_DAYS = 366;
/** Sick leave may be recorded after the fact, up to this many days back. */
export const SICK_BACKDATE_DAYS = 30;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-07" -> Date at UTC midnight, or null when not a real date. */
export function parseDay(text: string): Date | null {
  if (!DATE.test(text)) return null;
  const d = new Date(`${text}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text ? null : d;
}

export function dayText(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(text: string, n: number): string {
  const d = parseDay(text);
  if (!d) throw new Error(`Not a date: ${text}`);
  d.setUTCDate(d.getUTCDate() + n);
  return dayText(d);
}

/** 1 Monday … 7 Sunday (the timetable uses 1..6). */
export function weekday(text: string): number {
  const d = parseDay(text);
  if (!d) throw new Error(`Not a date: ${text}`);
  return ((d.getUTCDay() + 6) % 7) + 1;
}

/** Every calendar day from start to end, both included. */
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length <= MAX_SPAN_DAYS + 1; d = addDays(d, 1)) out.push(d);
  return out;
}

export function workingDays(start: string, end: string): number {
  return daysBetween(start, end).filter((d) => weekday(d) <= 5).length;
}

export function overlaps(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return a.start <= b.end && b.start <= a.end;
}

export interface LeaveInput {
  type: string;
  start: string;
  end: string;
  reason: string;
}

export interface HeldLeave {
  id: string;
  type: string;
  start: string;
  end: string;
  days: number;
  status: LeaveStatus;
}

export interface Balance {
  type: LeaveType;
  name: string;
  /** null: no yearly limit */
  entitlement: number | null;
  /** approved working days in the year */
  taken: number;
  /** working days in requests still waiting for a decision */
  waiting: number;
  /** null: no yearly limit */
  remaining: number | null;
}

export function entitlementOf(type: LeaveType, policy: ReadonlyMap<string, number | null>): number | null {
  return policy.has(type) ? (policy.get(type) ?? null) : DEFAULT_ENTITLEMENTS[type];
}

/** The balance of each type, from the requests of one staff member in one leave year. */
export function balances(policy: ReadonlyMap<string, number | null>, held: readonly HeldLeave[]): Balance[] {
  return LEAVE_TYPES.map((type) => {
    const mine = held.filter((h) => h.type === type);
    const taken = mine.filter((h) => h.status === 'approved').reduce((s, h) => s + h.days, 0);
    const waiting = mine.filter((h) => OPEN_STATUSES.includes(h.status)).reduce((s, h) => s + h.days, 0);
    const entitlement = entitlementOf(type, policy);
    return {
      type,
      name: LEAVE_TYPE_NAMES[type],
      entitlement,
      taken,
      waiting,
      remaining: entitlement === null ? null : entitlement - taken - waiting,
    };
  });
}

/**
 * Checks a new request. `held` are the staff member's requests that hold
 * days (pending, recommended, approved); `yearHeld` the ones of the same
 * leave year, for the balance.
 */
export function checkRequest(
  input: LeaveInput,
  ctx: { today: string; held: readonly HeldLeave[]; yearHeld: readonly HeldLeave[]; policy: ReadonlyMap<string, number | null> },
): { ok: true; type: LeaveType; days: number } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string, extra: Record<string, unknown> = {}) => ({ ok: false as const, problem: { code, message, ...extra } });
  if (!(LEAVE_TYPES as readonly string[]).includes(input.type)) return bad('LEAVE_TYPE_INVALID', 'Choose a type of leave.');
  const type = input.type as LeaveType;
  const start = parseDay(input.start);
  const end = parseDay(input.end);
  if (!start || !end) return bad('DATES_INVALID', 'Give the first and last day of the leave as dates.');
  if (input.end < input.start) return bad('DATES_INVALID', 'The last day of the leave is before the first day.');
  if (daysBetween(input.start, input.end).length > MAX_SPAN_DAYS) return bad('DATES_INVALID', 'A leave cannot be longer than a year.');
  const earliest = type === 'sick' ? addDays(ctx.today, -SICK_BACKDATE_DAYS) : ctx.today;
  if (input.start < earliest) {
    return bad(
      'START_IN_PAST',
      type === 'sick'
        ? `Sick leave can be recorded up to ${SICK_BACKDATE_DAYS} days after the fact.`
        : 'A leave cannot start in the past.',
    );
  }
  if (input.reason.trim().length < 3) return bad('REASON_REQUIRED', 'Give the reason for the leave.');
  const days = workingDays(input.start, input.end);
  if (days === 0) return bad('NO_WORKING_DAYS', 'These dates have no working day (Monday to Friday).');
  const clash = ctx.held.find((h) => overlaps(h, { start: input.start, end: input.end }));
  if (clash) {
    return bad('LEAVE_OVERLAPS', `You already have a ${clash.status} request from ${clash.start} to ${clash.end}.`, { requestId: clash.id });
  }
  const balance = balances(ctx.policy, ctx.yearHeld).find((b) => b.type === type);
  if (balance && balance.remaining !== null && days > balance.remaining) {
    return bad(
      'BALANCE_EXCEEDED',
      `This leave needs ${days} working day${days === 1 ? '' : 's'} but only ${Math.max(balance.remaining, 0)} remain${balance.remaining === 1 ? 's' : ''} of ${LEAVE_TYPE_NAMES[type].toLowerCase()} this year.`,
      { days, remaining: Math.max(balance.remaining, 0) },
    );
  }
  return { ok: true, type, days };
}

export type LeaveAction = 'recommend' | 'approve' | 'reject' | 'cancel';

/**
 * The next status, or why the action is not possible.
 * role: what the actor may do — review (first step), approve (final step),
 * owner (the staff member on leave).
 */
export function nextStatus(
  status: LeaveStatus,
  action: LeaveAction,
  who: { owner: boolean; reviewer: boolean; approver: boolean; started: boolean },
): { ok: true; status: LeaveStatus } | { ok: false; problem: Problem } {
  const no = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  if (action === 'cancel') {
    if (OPEN_STATUSES.includes(status)) {
      return who.owner || who.approver ? { ok: true, status: 'cancelled' } : no('NOT_ALLOWED', 'Only the staff member or an approver can cancel this request.');
    }
    if (status === 'approved') {
      if (!who.approver) return no('NOT_ALLOWED', 'Only an approver can revoke an approved leave.');
      if (who.started) return no('LEAVE_STARTED', 'This leave has already started and cannot be revoked.');
      return { ok: true, status: 'cancelled' };
    }
    return no('STATUS_INVALID', `This request is already ${status}.`);
  }
  if (who.owner) return no('OWN_REQUEST', 'You cannot review or decide your own leave request.');
  if (action === 'recommend') {
    if (!who.reviewer) return no('NOT_ALLOWED', 'You cannot review leave requests.');
    return status === 'pending' ? { ok: true, status: 'recommended' } : no('STATUS_INVALID', `This request is ${status}, not waiting for review.`);
  }
  if (action === 'approve') {
    if (!who.approver) return no('NOT_ALLOWED', 'You cannot approve leave requests.');
    if (status === 'pending') return no('REVIEW_FIRST', 'This request must be reviewed and recommended before it is approved.');
    return status === 'recommended' ? { ok: true, status: 'approved' } : no('STATUS_INVALID', `This request is already ${status}.`);
  }
  // reject: a reviewer at the first step, an approver at either step
  if (status === 'pending' && (who.reviewer || who.approver)) return { ok: true, status: 'rejected' };
  if (status === 'recommended' && who.approver) return { ok: true, status: 'rejected' };
  if (OPEN_STATUSES.includes(status)) return no('NOT_ALLOWED', 'You cannot reject this request.');
  return no('STATUS_INVALID', `This request is already ${status}.`);
}

// ------------------------------------------------------- substitutes

export interface TeachingSlot {
  id: string;
  sectionId: string;
  day: number;
  period: number;
  subjectId: string;
  staffMemberId: string | null;
}

export interface CoverNeed {
  date: string;
  day: number;
  period: number;
  slotId: string;
  sectionId: string;
  subjectId: string;
}

/** The lessons a teacher misses during a leave: every school day of the leave, each of their lessons that weekday. */
export function coverNeeds(staffMemberId: string, start: string, end: string, slots: readonly TeachingSlot[]): CoverNeed[] {
  const mine = slots.filter((s) => s.staffMemberId === staffMemberId);
  const out: CoverNeed[] = [];
  for (const date of daysBetween(start, end)) {
    const day = weekday(date);
    for (const s of mine.filter((x) => x.day === day).sort((a, b) => a.period - b.period)) {
      out.push({ date, day, period: s.period, slotId: s.id, sectionId: s.sectionId, subjectId: s.subjectId });
    }
  }
  return out;
}

export interface Candidate {
  staffMemberId: string;
  /** teaches this subject somewhere in the school */
  sameSubject: boolean;
  /** lessons they already have that day (timetable and covers) */
  lessonsThatDay: number;
}

/**
 * Teachers free for one missed lesson, best first: those who teach the
 * subject, then the least busy that day. Free means: no lesson in the
 * timetable at that time, no other cover then, and not on approved leave.
 */
export function substitutesFor(
  need: CoverNeed,
  ctx: {
    absentId: string;
    teachers: readonly string[];
    slots: readonly TeachingSlot[];
    covers: readonly { date: string; period: number; substituteStaffMemberId: string }[];
    onLeave: (staffMemberId: string, date: string) => boolean;
    teaches: (staffMemberId: string, subjectId: string) => boolean;
  },
): Candidate[] {
  const out: Candidate[] = [];
  for (const id of ctx.teachers) {
    if (id === ctx.absentId || ctx.onLeave(id, need.date)) continue;
    const day = ctx.slots.filter((s) => s.staffMemberId === id && s.day === need.day);
    const covering = ctx.covers.filter((c) => c.substituteStaffMemberId === id && c.date === need.date);
    if (day.some((s) => s.period === need.period) || covering.some((c) => c.period === need.period)) continue;
    out.push({ staffMemberId: id, sameSubject: ctx.teaches(id, need.subjectId), lessonsThatDay: day.length + covering.length });
  }
  return out.sort(
    (a, b) => Number(b.sameSubject) - Number(a.sameSubject) || a.lessonsThatDay - b.lessonsThatDay || a.staffMemberId.localeCompare(b.staffMemberId),
  );
}
