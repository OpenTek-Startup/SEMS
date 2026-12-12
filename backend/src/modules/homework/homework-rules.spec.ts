import { stateOf, canSubmit, checkAnswer, checkAssignment, checkGrade, checkPublish, isLate, safeLink, summarise } from './homework-rules';

const base = { title: 'Fractions', instructions: 'Do exercises 1 to 6.', dueAt: '2026-12-14T08:00:00Z' };

describe('homework rules', () => {
  it('checks the work', () => {
    const ok = checkAssignment({ ...base, bookReference: '  New Maths Form 1,  p. 42 ', links: [' https://drive.google.com/x '], maxScore: 20 });
    expect(ok).toMatchObject({ ok: true, value: { title: 'Fractions', bookReference: 'New Maths Form 1, p. 42', links: ['https://drive.google.com/x'], maxScore: 20, allowLate: false } });
    expect(checkAssignment({ ...base, title: 'x' })).toMatchObject({ ok: false, problem: { code: 'TITLE_INVALID' } });
    expect(checkAssignment({ ...base, links: ['javascript:alert(1)'] })).toMatchObject({ ok: false, problem: { code: 'LINKS_INVALID' } });
    expect(checkAssignment({ ...base, maxScore: 0 })).toMatchObject({ ok: false, problem: { code: 'MAX_SCORE_INVALID' } });
    expect(checkAssignment({ ...base, dueAt: 'soon' })).toMatchObject({ ok: false, problem: { code: 'DUE_INVALID' } });
    expect(safeLink('data:text/html,hi')).toBeNull();
  });

  it('publishes only with a deadline ahead, and takes answers until then (or late if allowed)', () => {
    const due = new Date('2026-12-14T08:00:00Z');
    const before = new Date('2026-12-13T20:00:00Z');
    const after = new Date('2026-12-14T09:00:00Z');
    expect(checkPublish(due, before)).toBeNull();
    expect(checkPublish(due, after)?.code).toBe('DUE_PASSED');
    expect(canSubmit({ status: 'published', dueAt: due, allowLate: false }, false, before)).toBeNull();
    expect(canSubmit({ status: 'published', dueAt: due, allowLate: false }, false, after)?.code).toBe('DEADLINE_PASSED');
    expect(canSubmit({ status: 'published', dueAt: due, allowLate: true }, false, after)).toBeNull();
    expect(canSubmit({ status: 'published', dueAt: due, allowLate: true }, true, before)?.code).toBe('ALREADY_GRADED');
    expect(canSubmit({ status: 'draft', dueAt: due, allowLate: true }, false, before)?.code).toBe('NOT_PUBLISHED');
    expect(canSubmit({ status: 'closed', dueAt: due, allowLate: true }, false, before)?.code).toBe('CLOSED');
    expect([isLate(due, before), isLate(due, after)]).toEqual([false, true]);
  });

  it('checks answers and grades', () => {
    expect(checkAnswer({ text: '  1/2 + 1/4 = 3/4 ' })).toEqual({ ok: true, text: '1/2 + 1/4 = 3/4', link: null });
    expect(checkAnswer({ text: ' ', link: '' })).toMatchObject({ ok: false, problem: { code: 'ANSWER_EMPTY' } });
    expect(checkAnswer({ link: 'ftp://x' })).toMatchObject({ ok: false });
    expect(checkGrade({ score: 15.5, feedback: 'Good' }, 20)).toEqual({ ok: true, score: 15.5, feedback: 'Good' });
    expect(checkGrade({ score: 21 }, 20)).toMatchObject({ ok: false, problem: { code: 'SCORE_INVALID' } });
    expect(checkGrade({ score: 15.3 }, 20)).toMatchObject({ ok: false });
    expect(checkGrade({ score: 5 }, null)).toMatchObject({ ok: false, problem: { code: 'NOT_SCORED' } });
    expect(checkGrade({ feedback: 'Well done' }, null)).toEqual({ ok: true, score: null, feedback: 'Well done' });
  });

  it('summarises a class', () => {
    const d = new Date();
    expect(
      summarise(
        [
          { submittedAt: d, late: false, score: 16, gradedAt: d },
          { submittedAt: d, late: true, score: 11, gradedAt: d },
          { submittedAt: d, late: false, score: null, gradedAt: null },
          { submittedAt: null, late: false, score: null, gradedAt: null },
        ],
        20,
      ),
    ).toEqual({ students: 4, submitted: 3, late: 1, graded: 2, missing: 1, average: 13.5 });
  });

  it('tells a student where they stand', () => {
    const a = { status: 'published', dueAt: new Date('2026-12-14T08:00:00Z'), allowLate: false };
    const before = new Date('2026-12-13T08:00:00Z');
    const after = new Date('2026-12-15T08:00:00Z');
    expect(stateOf(a, null, before)).toBe('todo');
    expect(stateOf(a, null, after)).toBe('missed');
    expect(stateOf({ ...a, allowLate: true }, null, after)).toBe('todo');
    expect(stateOf(a, { submittedAt: before, late: false, gradedAt: null }, after)).toBe('submitted');
    expect(stateOf(a, { submittedAt: after, late: true, gradedAt: null }, after)).toBe('late');
    expect(stateOf(a, { submittedAt: null, late: false, gradedAt: after }, after)).toBe('graded');
  });
});
