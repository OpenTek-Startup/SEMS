import { byStart, checkEvent, checkRange, overlapsRange, visibleAudiences } from './calendar-rules';

describe('calendar rules', () => {
  const base = { title: 'Parent-teacher meeting', category: 'meeting', audience: 'parents', startDate: '2027-01-16' };
  const code = (over: object) => {
    const r = checkEvent({ ...base, ...over });
    return r.ok ? 'ok' : r.problem.code;
  };

  it('accepts and tidies an event', () => {
    const r = checkEvent({ ...base, title: '  Parent-teacher   meeting ', startTime: '09:00', endTime: '12:00', location: ' Main hall ' });
    expect(r).toEqual({
      ok: true,
      event: {
        title: 'Parent-teacher meeting',
        category: 'meeting',
        audience: 'parents',
        startDate: '2027-01-16',
        endDate: '2027-01-16',
        startTime: '09:00',
        endTime: '12:00',
        location: 'Main hall',
        description: null,
      },
    });
  });

  it('refuses bad events', () => {
    expect(code({ title: 'PT' })).toBe('TITLE_REQUIRED');
    expect(code({ category: 'party' })).toBe('CATEGORY_INVALID');
    expect(code({ audience: 'alumni' })).toBe('AUDIENCE_INVALID');
    expect(code({ startDate: '2027-02-30' })).toBe('DATES_INVALID');
    expect(code({ endDate: '2027-01-15' })).toBe('DATES_INVALID');
    expect(code({ endDate: '2027-08-01' })).toBe('DATES_INVALID');
    expect(code({ startTime: '9:00' })).toBe('TIME_INVALID');
    expect(code({ endTime: '10:00' })).toBe('TIME_INVALID');
    expect(code({ startTime: '10:00', endTime: '09:00' })).toBe('TIME_INVALID');
    expect(code({ endDate: '2027-01-17', startTime: '10:00' })).toBe('TIME_INVALID');
    expect(code({ endDate: '2027-01-20', category: 'exam' })).toBe('ok');
  });

  it('shows parents only what concerns them', () => {
    const p = (...codes: string[]) => new Set(codes);
    expect(visibleAudiences({ manager: false, permissions: p('student.portal.view') })).toEqual(['everyone', 'parents']);
    // A student's own login sees the students' events, never the staff ones.
    expect(visibleAudiences({ manager: false, permissions: p('student.self.view') })).toEqual(['everyone', 'students']);
    expect(visibleAudiences({ manager: false, permissions: p() })).toEqual(['everyone']);
    expect(visibleAudiences({ manager: false, permissions: p('attendance.register.take') })).toHaveLength(4);
    expect(visibleAudiences({ manager: true, permissions: p('student.portal.view') })).toHaveLength(4);
  });

  it('checks ranges, overlaps and order', () => {
    expect(checkRange('2027-01-01', '2027-01-31')).toBeNull();
    expect(checkRange('2027-01-31', '2027-01-01')?.code).toBe('RANGE_INVALID');
    expect(checkRange('2027-01-01', '2028-06-01')?.code).toBe('RANGE_INVALID');
    expect(overlapsRange({ startDate: '2026-12-20', endDate: '2027-01-03' }, '2027-01-01', '2027-01-31')).toBe(true);
    expect(overlapsRange({ startDate: '2027-02-01', endDate: '2027-02-01' }, '2027-01-01', '2027-01-31')).toBe(false);
    const list = [
      { startDate: '2027-01-16', startTime: '09:00', title: 'B' },
      { startDate: '2027-01-16', startTime: null, title: 'Z' },
      { startDate: '2027-01-10', startTime: '14:00', title: 'A' },
    ];
    expect([...list].sort(byStart).map((e) => e.title)).toEqual(['A', 'Z', 'B']);
  });
});
