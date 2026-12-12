import { absenceAlerts, attendanceRate, checkRegisterDay, countStatuses, isWeekend, lessonsBySubject, registerLines, skippedLessons, studentTotals, weekday } from './attendance-rules';

describe('attendance rules', () => {
  it("today's register is open to its teacher; a past day needs edit_late; a future day never", () => {
    expect(checkRegisterDay('2026-11-27', '2026-11-27', false)).toBeNull();
    expect(checkRegisterDay('2026-11-26', '2026-11-27', false)?.code).toBe('PAST_REGISTER');
    expect(checkRegisterDay('2026-11-26', '2026-11-27', true)).toBeNull();
    expect(checkRegisterDay('2026-11-28', '2026-11-27', true)?.code).toBe('FUTURE_DAY');
    expect(isWeekend('2026-11-28')).toBe(true);
    expect(isWeekend('2026-11-27')).toBe(false);
  });

  it('every student on the class list gets a line, present unless marked otherwise', () => {
    const r = registerLines(['ada', 'bih', 'che'], [
      { studentId: 'bih', status: 'absent', note: '  sick  ' },
      { studentId: 'che', status: 'late' },
    ]);
    expect(r).toEqual({
      ok: true,
      lines: [
        { studentId: 'ada', status: 'present', note: null },
        { studentId: 'bih', status: 'absent', note: 'sick' },
        { studentId: 'che', status: 'late', note: null },
      ],
    });
  });

  it('refuses a student who is not in the class, or given twice', () => {
    expect(registerLines(['ada'], [{ studentId: 'zed', status: 'absent' }])).toMatchObject({ ok: false, problem: { code: 'NOT_IN_SECTION', studentId: 'zed' } });
    expect(
      registerLines(['ada'], [
        { studentId: 'ada', status: 'absent' },
        { studentId: 'ada', status: 'late' },
      ]),
    ).toMatchObject({ ok: false, problem: { code: 'DUPLICATE_STUDENT' } });
  });

  it('counts statuses, per student totals and the attendance rate', () => {
    expect(countStatuses(['present', 'absent', 'late', 'present', 'excused'])).toEqual({ present: 2, absent: 1, late: 1, excused: 1 });
    const t = studentTotals([
      { studentId: 'ada', status: 'present' },
      { studentId: 'ada', status: 'absent' },
      { studentId: 'ada', status: 'late' },
      { studentId: 'bih', status: 'excused' },
    ]);
    expect(t.get('ada')).toEqual({ present: 1, absent: 1, late: 1, excused: 0, days: 3 });
    expect(t.get('bih')).toEqual({ present: 0, absent: 0, late: 0, excused: 1, days: 1 });
    // present or late: 2 of 3 days.
    expect(attendanceRate(t.get('ada')!)).toBe(66.7);
    expect(attendanceRate({ present: 0, absent: 0, late: 0, excused: 0 })).toBeNull();
  });
});

describe('absence alerts', () => {
  const t = (absent: number, days: number, excused = 0) => ({ present: days - absent - excused, absent, late: 0, excused, days });
  it('flags 3 absences, or 10% of the days; excused absences do not count', () => {
    const alerts = absenceAlerts(
      new Map([
        ['three', t(3, 40)], // 3 absences: warning
        ['rate', t(2, 10)], // 20% over 10 days: severe by rate
        ['short', t(2, 4)], // 2 of 4 days: too few days to judge by rate
        ['once', t(1, 5)], // one absence: never
        ['excused', t(0, 10, 6)], // only excused
        ['many', t(7, 60)], // 7 absences: severe
        ['none', t(0, 0)],
      ]),
    );
    expect(alerts.map((a) => [a.studentId, a.absent, a.absenceRate, a.level])).toEqual([
      ['many', 7, 11.7, 'severe'],
      ['three', 3, 7.5, 'warning'],
      ['rate', 2, 20, 'severe'],
    ]);
  });
});

describe('lesson registers (period level)', () => {
  it('knows the timetable day of a date', () => {
    expect(['2026-12-07', '2026-12-11', '2026-12-12', '2026-12-13'].map(weekday)).toEqual([1, 5, 6, 7]);
  });

  it('adds lessons up by subject, most absences first', () => {
    const r = (subjectId: string, day: string, period: number, status: 'present' | 'absent' | 'late' | 'excused') => ({ subjectId, day, period, status });
    const bySubject = lessonsBySubject([
      r('math', '2026-12-07', 1, 'present'),
      r('math', '2026-12-08', 1, 'absent'),
      r('eng', '2026-12-07', 2, 'late'),
      r('math', '2026-12-09', 1, 'absent'),
      r('eng', '2026-12-08', 2, 'excused'),
    ]);
    expect(bySubject).toEqual([
      { subjectId: 'math', lessons: 3, present: 1, absent: 2, late: 0, excused: 0, absenceRate: 66.7 },
      { subjectId: 'eng', lessons: 2, present: 0, absent: 0, late: 1, excused: 1, absenceRate: 0 },
    ]);
  });

  it('flags lessons skipped on days the student was at school', () => {
    const daily = new Map([
      ['2026-12-07', 'present' as const],
      ['2026-12-08', 'absent' as const],
      ['2026-12-09', 'late' as const],
    ]);
    const skipped = skippedLessons(daily, [
      { subjectId: 'math', day: '2026-12-09', period: 3, status: 'absent' },
      { subjectId: 'math', day: '2026-12-08', period: 1, status: 'absent' },
      { subjectId: 'eng', day: '2026-12-07', period: 2, status: 'absent' },
      { subjectId: 'eng', day: '2026-12-07', period: 4, status: 'excused' },
      { subjectId: 'eng', day: '2026-12-10', period: 1, status: 'absent' },
    ]);
    expect(skipped.map((s) => `${s.day}#${s.period}`)).toEqual(['2026-12-07#2', '2026-12-09#3']);
  });
});
