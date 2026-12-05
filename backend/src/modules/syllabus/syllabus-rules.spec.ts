import { checkCoverage, checkOrder, checkTopic, csvCell, progress, type TopicState } from './syllabus-rules';

describe('syllabus rules', () => {
  const term = { name: 'First Term', start: '2026-09-07', end: '2026-12-11' };

  it('checks a topic', () => {
    expect(checkTopic({ title: '  Algebra:   linear equations ', plannedDate: '2026-10-05' }, term)).toEqual({
      ok: true,
      title: 'Algebra: linear equations',
      plannedDate: '2026-10-05',
    });
    const code = (input: Parameters<typeof checkTopic>[0]) => {
      const r = checkTopic(input, term);
      return r.ok ? 'ok' : r.problem.code;
    };
    expect(code({ title: 'Al' })).toBe('TITLE_REQUIRED');
    expect(code({ title: 'Algebra', plannedDate: '2026-13-01' })).toBe('DATE_INVALID');
    expect(code({ title: 'Algebra', plannedDate: '2027-01-10' })).toBe('DATE_OUTSIDE_PERIOD');
    expect(code({ title: 'Algebra', plannedDate: null })).toBe('ok');
  });

  it('checks a coverage date', () => {
    const year = { start: '2026-09-07', end: '2027-06-30' };
    expect(checkCoverage('2026-10-01', '2026-12-01', year)).toBeNull();
    expect(checkCoverage('2026-12-02', '2026-12-01', year)?.code).toBe('DATE_IN_FUTURE');
    expect(checkCoverage('2026-08-01', '2026-12-01', year)?.code).toBe('DATE_OUTSIDE_PERIOD');
  });

  it('measures progress against the plan', () => {
    const topics: TopicState[] = [
      { id: 'a', plannedDate: '2026-09-14', coveredOn: '2026-09-15' },
      { id: 'b', plannedDate: '2026-09-28', coveredOn: '2026-10-12' },
      { id: 'c', plannedDate: '2026-10-12', coveredOn: null },
      { id: 'd', plannedDate: '2026-11-09', coveredOn: null },
    ];
    expect(progress(topics, '2026-10-20')).toEqual({
      topics: 4,
      covered: 2,
      due: 3,
      overdue: 1,
      coveredLate: 1,
      percent: 50,
      expectedPercent: 75,
      pace: 'behind',
    });
    expect(progress(topics, '2026-10-01').pace).toBe('on_track');
    expect(progress(topics, '2026-09-20').pace).toBe('ahead');
    expect(progress([{ id: 'x', plannedDate: null, coveredOn: null }], '2026-10-01')).toMatchObject({ pace: 'not_planned', expectedPercent: null, percent: 0 });
    expect(progress([], '2026-10-01')).toMatchObject({ topics: 0, percent: null });
  });

  it('checks a new order and quotes CSV cells', () => {
    expect(checkOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toBeNull();
    expect(checkOrder(['a', 'b', 'c'], ['c', 'a'])?.code).toBe('ORDER_INVALID');
    expect(checkOrder(['a', 'b'], ['a', 'a'])?.code).toBe('ORDER_INVALID');
    expect(csvCell('Form 1 A')).toBe('Form 1 A');
    expect(csvCell('Algebra, "basics"')).toBe('"Algebra, ""basics"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(62.5)).toBe('62.5');
  });
});
