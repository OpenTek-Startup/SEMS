import {
  balances,
  checkRequest,
  coverNeeds,
  nextStatus,
  parseDay,
  substitutesFor,
  weekday,
  workingDays,
  type HeldLeave,
  type TeachingSlot,
} from './leave-rules';

const none = new Map<string, number | null>();

describe('leave rules', () => {
  it('counts working days and weekdays', () => {
    expect(parseDay('2026-02-30')).toBeNull();
    expect(weekday('2026-12-07')).toBe(1); // a Monday
    expect(weekday('2026-12-13')).toBe(7);
    expect(workingDays('2026-12-07', '2026-12-13')).toBe(5);
    expect(workingDays('2026-12-12', '2026-12-13')).toBe(0);
  });

  it('checks a request: dates, overlaps and the balance', () => {
    const ctx = { today: '2026-12-01', held: [] as HeldLeave[], yearHeld: [] as HeldLeave[], policy: none };
    const code = (input: Partial<Parameters<typeof checkRequest>[0]>, over: Partial<typeof ctx> = {}) => {
      const r = checkRequest({ type: 'annual', start: '2026-12-07', end: '2026-12-11', reason: 'Family visit', ...input }, { ...ctx, ...over });
      return r.ok ? r.days : r.problem.code;
    };
    expect(code({})).toBe(5);
    expect(code({ type: 'holiday' })).toBe('LEAVE_TYPE_INVALID');
    expect(code({ end: '2026-12-04' })).toBe('DATES_INVALID');
    expect(code({ start: '2026-11-30' })).toBe('START_IN_PAST');
    expect(code({ type: 'sick', start: '2026-11-30', end: '2026-12-01' })).toBe(2);
    expect(code({ reason: ' ' })).toBe('REASON_REQUIRED');
    expect(code({ start: '2026-12-12', end: '2026-12-13' })).toBe('NO_WORKING_DAYS');
    const held: HeldLeave[] = [{ id: 'x', type: 'annual', start: '2026-12-10', end: '2026-12-15', days: 4, status: 'pending' }];
    expect(code({}, { held })).toBe('LEAVE_OVERLAPS');
    expect(code({}, { yearHeld: [{ ...held[0], days: 14, status: 'approved' }] })).toBe('BALANCE_EXCEEDED');
    expect(code({}, { yearHeld: [{ ...held[0], days: 13, status: 'approved' }] })).toBe(5);
    expect(code({}, { policy: new Map([['annual', 4]]) })).toBe('BALANCE_EXCEEDED');
    expect(code({ type: 'unpaid', end: '2027-03-31' })).toBe(83);
  });

  it('reports balances per type', () => {
    const held: HeldLeave[] = [
      { id: 'a', type: 'annual', start: '2026-10-05', end: '2026-10-09', days: 5, status: 'approved' },
      { id: 'b', type: 'annual', start: '2026-12-07', end: '2026-12-08', days: 2, status: 'pending' },
    ];
    const annual = balances(new Map([['annual', 20]]), held).find((b) => b.type === 'annual');
    expect(annual).toMatchObject({ entitlement: 20, taken: 5, waiting: 2, remaining: 13 });
    expect(balances(none, []).find((b) => b.type === 'unpaid')?.remaining).toBeNull();
  });

  it('moves a request through review, approval, rejection and cancellation', () => {
    const who = { owner: false, reviewer: true, approver: false, started: false };
    const step = (status: Parameters<typeof nextStatus>[0], action: Parameters<typeof nextStatus>[1], over: Partial<typeof who> = {}) => {
      const r = nextStatus(status, action, { ...who, ...over });
      return r.ok ? r.status : r.problem.code;
    };
    expect(step('pending', 'recommend')).toBe('recommended');
    expect(step('pending', 'approve', { approver: true })).toBe('REVIEW_FIRST');
    expect(step('recommended', 'approve')).toBe('NOT_ALLOWED');
    expect(step('recommended', 'approve', { approver: true })).toBe('approved');
    expect(step('pending', 'reject')).toBe('rejected');
    expect(step('recommended', 'reject')).toBe('NOT_ALLOWED');
    expect(step('pending', 'recommend', { owner: true })).toBe('OWN_REQUEST');
    expect(step('pending', 'cancel', { owner: true, reviewer: false })).toBe('cancelled');
    expect(step('approved', 'cancel', { owner: true, reviewer: false })).toBe('NOT_ALLOWED');
    expect(step('approved', 'cancel', { approver: true })).toBe('cancelled');
    expect(step('approved', 'cancel', { approver: true, started: true })).toBe('LEAVE_STARTED');
    expect(step('rejected', 'cancel', { owner: true })).toBe('STATUS_INVALID');
  });

  it('lists the lessons to cover and ranks free substitutes', () => {
    const slots: TeachingSlot[] = [
      { id: 's1', sectionId: 'A', day: 1, period: 1, subjectId: 'MATH', staffMemberId: 'brenda' },
      { id: 's2', sectionId: 'B', day: 1, period: 2, subjectId: 'MATH', staffMemberId: 'brenda' },
      { id: 's3', sectionId: 'A', day: 2, period: 1, subjectId: 'MATH', staffMemberId: 'brenda' },
      { id: 's4', sectionId: 'B', day: 1, period: 1, subjectId: 'ENG', staffMemberId: 'paul' },
      { id: 's5', sectionId: 'A', day: 1, period: 3, subjectId: 'ENG', staffMemberId: 'grace' },
    ];
    // Monday 7 to Sunday 13 December: the Monday and Tuesday lessons.
    const needs = coverNeeds('brenda', '2026-12-07', '2026-12-13', slots);
    expect(needs.map((n) => [n.date, n.period, n.slotId])).toEqual([
      ['2026-12-07', 1, 's1'],
      ['2026-12-07', 2, 's2'],
      ['2026-12-08', 1, 's3'],
    ]);
    const ctx = {
      absentId: 'brenda',
      teachers: ['brenda', 'grace', 'paul', 'tom'],
      slots,
      covers: [] as { date: string; period: number; substituteStaffMemberId: string }[],
      onLeave: (id: string) => id === 'tom',
      teaches: (id: string, subject: string) => id === 'grace' && subject === 'MATH',
    };
    expect(substitutesFor(needs[0], ctx).map((c) => c.staffMemberId)).toEqual(['grace']); // paul teaches then, tom is on leave
    expect(substitutesFor(needs[1], ctx).map((c) => [c.staffMemberId, c.sameSubject, c.lessonsThatDay])).toEqual([
      ['grace', true, 1],
      ['paul', false, 1],
    ]);
    const covered = { ...ctx, covers: [{ date: '2026-12-07', period: 2, substituteStaffMemberId: 'grace' }] };
    expect(substitutesFor(needs[1], covered).map((c) => c.staffMemberId)).toEqual(['paul']);
  });
});
