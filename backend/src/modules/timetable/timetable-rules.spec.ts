import { checkPeriods, checkSlot, DEFAULT_PERIODS, sameRoom, weeklyLoad, type SlotRow } from './timetable-rules';

describe('timetable rules', () => {
  it('accepts the default bell times and sorts given periods', () => {
    expect(checkPeriods(DEFAULT_PERIODS)).toMatchObject({ ok: true });
    const r = checkPeriods([
      { number: 2, start: '08:30', end: '09:30', kind: 'lesson' },
      { number: 1, start: '07:30', end: '08:30', kind: 'lesson', label: '  ' },
    ]);
    expect(r.ok && r.periods.map((p) => [p.number, p.label])).toEqual([
      [1, null],
      [2, null],
    ]);
  });

  it('refuses bad bell times', () => {
    const problem = (list: Parameters<typeof checkPeriods>[0]) => {
      const r = checkPeriods(list);
      return r.ok ? null : r.problem.message;
    };
    expect(problem([])).toMatch(/between 1 and 14/);
    expect(problem([{ number: 2, start: '07:30', end: '08:30', kind: 'lesson' }])).toMatch(/without gaps/);
    expect(problem([{ number: 1, start: '7:30', end: '08:30', kind: 'lesson' }])).toMatch(/07:30/);
    expect(problem([{ number: 1, start: '09:00', end: '08:30', kind: 'lesson' }])).toMatch(/start before it ends/);
    expect(
      problem([
        { number: 1, start: '07:30', end: '08:30', kind: 'lesson' },
        { number: 2, start: '08:15', end: '09:00', kind: 'lesson' },
      ]),
    ).toMatch(/starts before period 1 ends/);
    expect(problem([{ number: 1, start: '07:30', end: '08:30', kind: 'break' }])).toMatch(/At least one period/);
  });

  it('checks a slot: day, lesson period, subject of the class, teacher and room clashes', () => {
    const slots: SlotRow[] = [
      { id: 's1', sectionId: 'f1b', day: 1, period: 1, subjectId: 'math', staffMemberId: 'ngwa', room: 'Room 3' },
      { id: 's2', sectionId: 'f1a', day: 1, period: 2, subjectId: 'eng', staffMemberId: 'tabi', room: null },
    ];
    const context = { periods: DEFAULT_PERIODS, days: [1, 2, 3, 4, 5], classSubjects: new Set(['math', 'eng']), slots };
    const base = { sectionId: 'f1a', day: 1, period: 1, subjectId: 'math', staffMemberId: 'other', room: null };
    expect(checkSlot(base, context)).toBeNull();
    expect(checkSlot({ ...base, day: 6 }, context)?.code).toBe('DAY_INVALID');
    expect(checkSlot({ ...base, period: 20 }, context)?.code).toBe('PERIOD_NOT_FOUND');
    expect(checkSlot({ ...base, period: 4 }, context)?.code).toBe('NOT_A_LESSON');
    expect(checkSlot({ ...base, subjectId: 'chem' }, context)?.code).toBe('SUBJECT_NOT_IN_CLASS');
    expect(checkSlot({ ...base, staffMemberId: 'ngwa' }, context)).toMatchObject({ code: 'TEACHER_BUSY', sectionId: 'f1b' });
    expect(checkSlot({ ...base, room: ' room  3' }, context)).toMatchObject({ code: 'ROOM_BUSY', sectionId: 'f1b' });
    // Its own cell (f1a, Monday, period 2) is replaced, not a clash.
    expect(checkSlot({ ...base, period: 2, staffMemberId: 'tabi' }, context)).toBeNull();
    // No teacher assigned yet: no teacher clash to check.
    expect(checkSlot({ ...base, staffMemberId: null }, context)).toBeNull();
  });

  it('counts lessons per week and compares rooms loosely', () => {
    expect([...weeklyLoad([{ subjectId: 'math' }, { subjectId: 'eng' }, { subjectId: 'math' }])]).toEqual([
      ['math', 2],
      ['eng', 1],
    ]);
    expect(sameRoom('Lab 1', ' lab  1 ')).toBe(true);
    expect(sameRoom('Lab 1', null)).toBe(false);
  });
});
