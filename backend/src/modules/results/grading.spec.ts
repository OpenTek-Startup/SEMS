import { bandFor, checkGradingOverride, defaultProfile, resolveProfile, storedOverride, UNIVERSITY_GRIDS, weightOf } from './grading';
import { computeAnnual, computeTerm, termSummary, type ResultMark, type TermInput } from './results-rules';

// The same class as results-rules.spec.ts, graded by each tier.
const MATH = { subjectId: 'math', code: 'MATH', name: 'Mathematics', coefficient: 4 };
const ENG = { subjectId: 'eng', code: 'ENG', name: 'English Language', coefficient: 3 };
const CIV = { subjectId: 'civ', code: 'CIV', name: 'Citizenship Education', coefficient: 1 };
const mark = (assessmentId: string, studentId: string, score: number | null, absent = false): ResultMark => ({
  assessmentId,
  studentId,
  score,
  absent,
});
const input: TermInput = {
  subjects: [MATH, ENG, CIV],
  assessments: [
    { id: 'm1', subjectId: 'math', name: 'Sequence 1', maxScore: 20, weight: 1 },
    { id: 'm2', subjectId: 'math', name: 'Sequence 2', maxScore: 40, weight: 2 },
    { id: 'e1', subjectId: 'eng', name: 'Sequence 1', maxScore: 20, weight: 1 },
    { id: 'c1', subjectId: 'civ', name: 'Sequence 1', maxScore: 20, weight: 1 },
  ],
  students: [
    { studentId: 'ada', matricule: 'X-001', fullName: 'Abena Ada' },
    { studentId: 'bih', matricule: 'X-002', fullName: 'Bih Clarisse' },
    { studentId: 'che', matricule: 'X-003', fullName: 'Che Daniel' },
    { studentId: 'eto', matricule: 'X-004', fullName: 'Eto Samuel' },
    { studentId: 'new', matricule: 'X-005', fullName: 'Fai New' },
  ],
  marks: [
    // Subject averages /20: Ada and Che MATH 15.33, ENG 12, CIV 18; Bih 18, 9, 10; Eto 6, 8, absent.
    mark('m1', 'ada', 16), mark('m2', 'ada', 30), mark('e1', 'ada', 12), mark('c1', 'ada', 18),
    mark('m1', 'bih', null, true), mark('m2', 'bih', 36), mark('e1', 'bih', 9), mark('c1', 'bih', 10),
    mark('m1', 'che', 16), mark('m2', 'che', 30), mark('e1', 'che', 12), mark('c1', 'che', 18),
    mark('m1', 'eto', 6), mark('m2', 'eto', 12), mark('e1', 'eto', 8), mark('c1', 'eto', null, true),
  ],
};

/** The francophone LMD grid (/20), as a university that chooses it gets it. */
const LMD = resolveProfile('university', { scale: 20, passMark: 10, bands: UNIVERSITY_GRIDS.lmd.bands.map((b) => ({ ...b })) });

describe('grading profiles', () => {
  it('gives each tier its default', () => {
    expect(defaultProfile('primary')).toMatchObject({ scale: 20, passMark: 10, weighting: 'equal', ranking: true, gpa: false });
    expect(defaultProfile('secondary')).toMatchObject({ scale: 20, passMark: 10, weighting: 'coefficient', ranking: true, gpa: false });
    expect(defaultProfile('university')).toMatchObject({ scale: 100, passMark: 50, weighting: 'credits', ranking: false, gpa: true });
    // A copy: changing it does not change the default.
    defaultProfile('secondary').bands[0].remark = 'Changed';
    expect(defaultProfile('secondary').bands[0].remark).toBe('Excellent');
  });

  it('finds the band of an average, and the weight of a subject', () => {
    const lmd = LMD;
    expect(bandFor(lmd, 20)).toMatchObject({ letter: 'A', points: 4 });
    expect(bandFor(lmd, 15.33)).toMatchObject({ letter: 'A-', points: 3.7 });
    expect(bandFor(lmd, 10)).toMatchObject({ letter: 'C', points: 2, remark: 'Pass' });
    expect(bandFor(lmd, 9.99)).toMatchObject({ letter: 'C-', points: 1.7, remark: 'Fail' });
    expect(bandFor(lmd, 0)).toMatchObject({ letter: 'F', points: 0 });
    expect(bandFor(lmd, null)).toBeNull();
    expect(bandFor(defaultProfile('primary'), 7)?.remark).toBe('Needs a lot of support');
    expect(weightOf(defaultProfile('primary'), 4)).toBe(1);
    expect(weightOf(defaultProfile('secondary'), 4)).toBe(4);
    expect(weightOf(defaultProfile('university'), 6)).toBe(6);
  });

  it('checks a school override', () => {
    const problem = (tier: 'primary' | 'secondary' | 'university', raw: unknown) => {
      const r = checkGradingOverride(tier, raw);
      return r.ok ? null : r.problem.message;
    };
    expect(problem('secondary', 'x')).toMatch(/object/);
    expect(problem('secondary', { scale: 15 })).toMatch(/10, 20 or 100/);
    expect(problem('secondary', { passMark: 25 })).toMatch(/at most 20/);
    expect(problem('secondary', { passMark: 0 })).toMatch(/above 0/);
    expect(problem('secondary', { weighting: 'random' })).toMatch(/coefficient, equal or credits/);
    expect(problem('secondary', { ranking: 'yes' })).toMatch(/true or false/);
    expect(problem('secondary', { scale: 100 })).toMatch(/grade bands for the new scale/);
    expect(problem('secondary', { bands: [{ min: 0, remark: 'Only' }] })).toMatch(/between 2 and 15/);
    expect(problem('secondary', { bands: [{ min: 10, remark: 'Pass' }, { min: 12, remark: 'Good' }] })).toMatch(/highest average to the lowest/);
    expect(problem('secondary', { bands: [{ min: 10, remark: 'Pass' }, { min: 5, remark: 'Fail' }] })).toMatch(/start at 0/);
    expect(problem('secondary', { bands: [{ min: 10, remark: '' }, { min: 0, remark: 'Fail' }] })).toMatch(/Band 1: give a remark/);
    // University bands need a letter and grade points.
    expect(problem('university', { bands: [{ min: 10, remark: 'Pass' }, { min: 0, remark: 'Fail' }] })).toMatch(/letter grade/);
    expect(problem('university', { bands: [{ min: 10, remark: 'Pass', letter: 'P', points: 7 }, { min: 0, remark: 'Fail', letter: 'F', points: 0 }] })).toMatch(
      /between 0 and 5/,
    );

    // Percentages: the pass mark follows the scale unless given.
    const pct = checkGradingOverride('primary', {
      scale: 100,
      bands: [
        { min: 80, remark: ' Excellent ' },
        { min: 50, remark: 'Pass' },
        { min: 0, remark: 'Fail' },
      ],
    });
    expect(pct).toEqual({
      ok: true,
      value: {
        scale: 100,
        passMark: 50,
        bands: [
          { min: 80, remark: 'Excellent' },
          { min: 50, remark: 'Pass' },
          { min: 0, remark: 'Fail' },
        ],
      },
    });
  });

  it('a university marks out of 100 by default (Buea, Bamenda): A from 80, C (pass, credits) from 50, F below 40', () => {
    const uni = defaultProfile('university');
    expect(uni.bands.map((b) => [b.min, b.letter, b.points])).toEqual([
      [80, 'A', 4],
      [70, 'B+', 3.5],
      [60, 'B', 3],
      [55, 'C+', 2.5],
      [50, 'C', 2],
      [45, 'D+', 1.5],
      [40, 'D', 1],
      [0, 'F', 0],
    ]);
    expect(bandFor(uni, 79.99)).toMatchObject({ letter: 'B+', points: 3.5 });
    expect(bandFor(uni, 50)).toMatchObject({ letter: 'C', remark: 'Average' });
    expect(bandFor(uni, 39.5)).toMatchObject({ letter: 'F', points: 0 });
    // The LMD grid is the other ready-made choice and passes the checks.
    expect(LMD).toMatchObject({ scale: 20, passMark: 10 });
    expect(bandFor(LMD, 15.33)).toMatchObject({ letter: 'A-' });
  });

  it('a university that saved changes on /20 before keeps /20; what is saved now says its scale', () => {
    expect(resolveProfile('university', { passMark: 12, ranking: true })).toMatchObject({ scale: 20, passMark: 12, ranking: true });
    expect(resolveProfile('university', { passMark: 12 }).bands[0]).toMatchObject({ min: 16, letter: 'A' });
    expect(resolveProfile('university', {})).toEqual(defaultProfile('university'));
    expect(storedOverride('university', { passMark: 60 })).toEqual({ scale: 100, passMark: 60 });
    expect(resolveProfile('university', storedOverride('university', { passMark: 60 }))).toMatchObject({ scale: 100, passMark: 60, bands: defaultProfile('university').bands });
    expect(storedOverride('secondary', { ranking: false })).toEqual({ scale: 20, ranking: false });
  });

  it("resolves a school's profile: defaults, override, and a broken stored override falls back", () => {
    expect(resolveProfile('secondary')).toEqual(defaultProfile('secondary'));
    expect(resolveProfile('secondary', { passMark: 12, ranking: false })).toMatchObject({ passMark: 12, ranking: false, weighting: 'coefficient' });
    expect(resolveProfile('university', { scale: 7 })).toEqual(defaultProfile('university'));
  });
});

describe('results by tier', () => {
  it('primary: every subject weighs the same, ranks and remarks for pupils', () => {
    const r = computeTerm(input, defaultProfile('primary'));
    // Ada: (15.33 + 12 + 18) / 3 = 15.11; Bih (18 + 9 + 10) / 3 = 12.33; Eto (6 + 8) / 2 = 7.
    expect(r.students.map((s) => [s.student.fullName, s.average, s.rank, s.appreciation])).toEqual([
      ['Abena Ada', 15.11, 1, 'Good'],
      ['Che Daniel', 15.11, 1, 'Good'],
      ['Bih Clarisse', 12.33, 3, 'Fairly good'],
      ['Eto Samuel', 7, 4, 'Needs a lot of support'],
      ['Fai New', null, null, null],
    ]);
    expect(r.students[0].subjects.map((l) => l.coefficient)).toEqual([1, 1, 1]);
    expect(r.students[0]).toMatchObject({ totalCoefficient: 3, gpa: null, credits: null });
    expect(r.grading).toEqual({ tier: 'primary', scale: 20, passMark: 10, weighting: 'equal', ranking: true, gpa: false });
  });

  it('secondary: coefficients, as before', () => {
    const r = computeTerm(input, defaultProfile('secondary'));
    expect(r.students.map((s) => [s.student.fullName, s.average, s.rank])).toEqual([
      ['Abena Ada', 14.42, 1],
      ['Che Daniel', 14.42, 1],
      ['Bih Clarisse', 13.63, 3],
      ['Eto Samuel', 6.86, 4],
      ['Fai New', null, null],
    ]);
    expect(r.students[0].subjects[0]).toMatchObject({ letter: null, gradePoints: null, passed: true });
  });

  it('university (LMD): credits, letter grades, GPA on 4.00, credits earned, no ranks', () => {
    const r = computeTerm(input, LMD);
    // No ranks: in name order. The average is credit-weighted (same arithmetic as coefficients).
    expect(r.students.map((s) => [s.student.fullName, s.average, s.rank, s.passed])).toEqual([
      ['Abena Ada', 14.42, null, true],
      ['Bih Clarisse', 13.63, null, true],
      ['Che Daniel', 14.42, null, true],
      ['Eto Samuel', 6.86, null, false],
      ['Fai New', null, null, false],
    ]);
    const ada = r.students[0];
    expect(ada.subjects.map((l) => [l.code, l.average, l.letter, l.gradePoints, l.passed, l.rank])).toEqual([
      ['MATH', 15.33, 'A-', 3.7, true, null],
      ['ENG', 12, 'B-', 2.7, true, null],
      ['CIV', 18, 'A', 4, true, null],
    ]);
    // (3.7 x 4 + 2.7 x 3 + 4 x 1) / 8 = 3.3625
    expect(ada).toMatchObject({ gpa: 3.36, credits: { attempted: 8, earned: 8 }, appreciation: 'Good' });
    // Bih: ENG 9 is a C- (failed, no credits): (4 x 4 + 1.7 x 3 + 2 x 1) / 8 = 2.8875
    expect(r.students[1]).toMatchObject({ gpa: 2.89, credits: { attempted: 8, earned: 5 } });
    // Eto: MATH 6 is an E, ENG 8 a D, CIV not taken: (1 x 4 + 1.3 x 3) / 7 = 1.13
    expect(r.students[3]).toMatchObject({ gpa: 1.13, credits: { attempted: 7, earned: 0 } });
    expect(r.students[4]).toMatchObject({ gpa: null, credits: { attempted: 0, earned: 0 } });
    expect(r.stats).toMatchObject({ classified: 4, passed: 3, passRate: 75 });
  });

  it('university year: GPA and credits over every course of the year, no ranks', () => {
    const uni = LMD;
    const term = (termId: string) => ({ termId, name: termId, published: false, results: computeTerm(input, uni) });
    const year = computeAnnual([term('S1'), term('S2')], uni);
    expect(year.students.map((l) => [l.student.fullName, l.average, l.rank, l.decision, l.gpa, l.creditsEarned])).toEqual([
      ['Abena Ada', 14.42, null, 'promoted', 3.36, 16],
      ['Bih Clarisse', 13.63, null, 'promoted', 2.89, 10],
      ['Che Daniel', 14.42, null, 'promoted', 3.36, 16],
      ['Eto Samuel', 6.86, null, 'repeat', 1.13, 0],
      ['Fai New', null, null, null, null, 0],
    ]);
  });

  it('a higher pass mark changes who passes, in the class and in the school summary', () => {
    const strict = resolveProfile('secondary', { passMark: 14 });
    const r = computeTerm(input, strict);
    expect(r.students.map((s) => s.passed)).toEqual([true, true, false, false, false]);
    const summary = termSummary([{ sectionId: 'a', label: 'Form 1 A', state: 'final', results: r }], strict);
    expect(summary.totals).toMatchObject({ classified: 4, passed: 2, passRate: 50 });
    // ENG: 12, 9, 12, 8 -> nobody reaches 14.
    expect(summary.subjects.find((s) => s.code === 'ENG')).toMatchObject({ graded: 4, passed: 0 });
  });
});
