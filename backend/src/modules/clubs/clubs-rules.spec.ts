import { assignRole, checkClub, checkJoin } from './clubs-rules';

describe('clubs', () => {
  it('checks a club', () => {
    expect(checkClub({ name: '  Football   team ', kind: 'team', meets: 'Wednesdays 15:00', capacity: 25 })).toEqual({
      ok: true,
      value: { name: 'Football team', kind: 'team', description: null, meets: 'Wednesdays 15:00', capacity: 25 },
    });
    expect(checkClub({ name: 'X', kind: 'club' })).toMatchObject({ ok: false, problem: { code: 'CLUB_INVALID' } });
    expect(checkClub({ name: 'Chess', kind: 'gang' })).toMatchObject({ ok: false });
    expect(checkClub({ name: 'Chess', kind: 'club', capacity: 0 })).toMatchObject({ ok: false });
  });

  it('keeps clubs within their capacity', () => {
    expect(checkJoin(null, 500, 10, 'Choir')).toBeNull();
    expect(checkJoin(25, 23, 2, 'Football team')).toBeNull();
    expect(checkJoin(25, 23, 3, 'Football team')?.message).toBe('Football team has room for 2 more, not 3.');
    expect(checkJoin(25, 25, 1, 'Football team')).toMatchObject({ code: 'CLUB_FULL', capacity: 25, members: 25 });
  });

  it('gives single roles to one member at a time', () => {
    const members = [
      { studentId: 'ada', role: 'captain' },
      { studentId: 'bih', role: 'member' },
    ];
    expect(assignRole('captain', members, 'bih')).toEqual({ ok: true, role: 'captain', replaced: 'ada' });
    expect(assignRole('captain', members, 'ada')).toEqual({ ok: true, role: 'captain', replaced: null });
    expect(assignRole('member', members, 'ada')).toEqual({ ok: true, role: 'member', replaced: null });
    expect(assignRole('boss', members, 'ada')).toMatchObject({ ok: false, problem: { code: 'ROLE_INVALID' } });
  });
});
