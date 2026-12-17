import { checkRecord, checkVoidReason, daysBetween, familySees, mayVoid, summarise } from './discipline-rules';

const TODAY = '2026-12-17';
const base = { category: 'Lateness', description: 'Arrived at 8:40 for the second time this week.', occurredOn: '2026-12-16' };

describe('discipline rules (FR-AC-08)', () => {
  it('checks commendations and infractions, with default points', () => {
    expect(checkRecord({ ...base, kind: 'commendation', category: 'Best in mathematics' }, TODAY)).toMatchObject({ ok: true, value: { kind: 'commendation', points: 1, severity: null } });
    expect(checkRecord({ ...base, kind: 'commendation', points: 5 }, TODAY)).toMatchObject({ ok: true, value: { points: 5 } });
    expect(checkRecord({ ...base, kind: 'infraction', severity: 'major' }, TODAY)).toMatchObject({ ok: true, value: { severity: 'major', points: -3, staffOnly: false } });
    expect(checkRecord({ ...base, kind: 'infraction', severity: 'minor', points: 0, staffOnly: true }, TODAY)).toMatchObject({ ok: true, value: { points: 0, staffOnly: true } });
    expect(checkRecord({ ...base, kind: 'infraction' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_SEVERITY' } });
    expect(checkRecord({ ...base, kind: 'reward' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_KIND' } });
    expect(checkRecord({ ...base, kind: 'commendation', category: ' ' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_CATEGORY' } });
    expect(checkRecord({ ...base, kind: 'commendation', description: 'ok' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_DESCRIPTION' } });
    expect(checkRecord({ ...base, kind: 'commendation', occurredOn: '2026-12-18' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_DATE' } });
    expect(checkRecord({ ...base, kind: 'commendation', occurredOn: '17/12/2026' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_DATE' } });
    expect(checkRecord({ ...base, kind: 'commendation', points: 21 }, TODAY)).toMatchObject({ ok: false, problem: { code: 'DISCIPLINE_POINTS' } });
    // Only infractions can be kept from the family.
    expect(checkRecord({ ...base, kind: 'commendation', staffOnly: true }, TODAY)).toMatchObject({ ok: true, value: { staffOnly: false } });
  });

  it('checks sanctions, suspensions and expulsions', () => {
    const inf = '11111111-1111-4111-8111-111111111111';
    expect(checkRecord({ ...base, kind: 'sanction', category: 'Detention', infractionId: inf }, TODAY)).toMatchObject({ ok: true, value: { points: 0, infractionId: inf } });
    const susp = { ...base, kind: 'suspension', category: 'Suspension', occurredOn: '2026-12-17' };
    expect(checkRecord({ ...susp, startsOn: '2026-12-18', endsOn: '2026-12-22' }, TODAY)).toMatchObject({ ok: true, value: { startsOn: '2026-12-18', endsOn: '2026-12-22' } });
    expect(checkRecord(susp, TODAY)).toMatchObject({ ok: false, problem: { code: 'SUSPENSION_DATES' } });
    expect(checkRecord({ ...susp, startsOn: '2026-12-22', endsOn: '2026-12-18' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'SUSPENSION_DATES' } });
    expect(checkRecord({ ...susp, startsOn: '2026-12-16', endsOn: '2026-12-18' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'SUSPENSION_DATES' } });
    expect(checkRecord({ ...susp, startsOn: '2026-12-18', endsOn: '2027-01-30' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'SUSPENSION_DATES' } });
    expect(checkRecord({ ...base, kind: 'expulsion', category: 'Expulsion' }, TODAY)).toMatchObject({ ok: false, problem: { code: 'INFRACTION_REQUIRED' } });
    expect(checkRecord({ ...base, kind: 'expulsion', category: 'Expulsion', infractionId: inf }, TODAY)).toMatchObject({ ok: true });
    // A commendation names no infraction.
    expect(checkRecord({ ...base, kind: 'commendation', infractionId: inf }, TODAY)).toMatchObject({ ok: true, value: { infractionId: null } });
    expect(daysBetween('2026-12-18', '2026-12-22')).toBe(5);
  });

  it('summarises conduct; voided records do not count; knows a suspension under way or to come', () => {
    const row = (kind: string, points: number, extra: object = {}) => ({ kind, points, startsOn: null, endsOn: null, voided: false, ...extra });
    const s = summarise(
      [
        row('commendation', 2),
        row('commendation', 1, { voided: true }),
        row('infraction', -3),
        row('infraction', -1),
        row('sanction', 0),
        row('suspension', 0, { startsOn: '2026-12-15', endsOn: '2026-12-18' }),
        row('suspension', 0, { startsOn: '2027-01-10', endsOn: '2027-01-12' }),
      ],
      TODAY,
    );
    expect(s).toEqual({ commendations: 1, infractions: 2, sanctions: 1, suspensions: 2, expulsions: 0, merits: 2, demerits: 4, balance: -2, suspendedUntil: '2026-12-18', suspensionFrom: '2027-01-10' });
    expect(summarise([], TODAY)).toMatchObject({ balance: 0, suspendedUntil: null, suspensionFrom: null });
  });

  it('decides who sees and who may void', () => {
    expect(familySees({ staffOnly: false, voided: false })).toBe(true);
    expect(familySees({ staffOnly: true, voided: false })).toBe(false);
    expect(familySees({ staffOnly: false, voided: true })).toBe(false);
    const mine = { kind: 'infraction', recordedByUserId: 'u1', createdOn: TODAY };
    expect(mayVoid(mine, { userId: 'u1', manages: false }, TODAY)).toBe(true);
    expect(mayVoid(mine, { userId: 'u1', manages: false }, '2026-12-18')).toBe(false);
    expect(mayVoid(mine, { userId: 'u2', manages: false }, TODAY)).toBe(false);
    expect(mayVoid({ ...mine, kind: 'suspension' }, { userId: 'u1', manages: false }, TODAY)).toBe(false);
    expect(mayVoid({ ...mine, kind: 'suspension' }, { userId: 'u9', manages: true }, '2027-03-01')).toBe(true);
    expect(checkVoidReason('typo')).toMatchObject({ ok: false });
    expect(checkVoidReason(' Recorded for the wrong student. ')).toEqual({ ok: true, value: 'Recorded for the wrong student.' });
  });
});
