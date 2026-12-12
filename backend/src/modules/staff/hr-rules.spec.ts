import { checkContract, checkDepartmentName, daysUntil, endingContracts } from './hr-rules';

describe('departments and contracts', () => {
  it('checks names and contracts', () => {
    expect(checkDepartmentName('  Sciences  ')).toEqual({ ok: true, value: 'Sciences' });
    expect(checkDepartmentName('S')).toMatchObject({ ok: false });
    expect(checkContract({ type: 'permanent', start: '2024-09-02', end: null })).toBeNull();
    expect(checkContract({ type: 'permanent', start: '2024-09-02', end: '2025-06-30' })?.code).toBe('CONTRACT_INVALID');
    expect(checkContract({ type: 'fixed_term', start: '2026-09-01', end: '2027-06-30' })).toBeNull();
    expect(checkContract({ type: 'fixed_term', start: '2026-09-01', end: null })?.message).toBe('Give the date this contract ends.');
    expect(checkContract({ type: 'fixed_term', start: '2026-09-01', end: '2026-08-01' })?.code).toBe('CONTRACT_INVALID');
    expect(checkContract({ type: 'casual', start: '2026-09-01', end: null })?.code).toBe('CONTRACT_INVALID');
  });

  it('lists contracts ending soon or ended, soonest first, for active staff only', () => {
    expect(daysUntil('2026-12-31', '2026-12-12')).toBe(19);
    const staff = [
      { id: 'a', contractEnd: '2027-03-01', status: 'active' },
      { id: 'b', contractEnd: '2026-12-31', status: 'active' },
      { id: 'c', contractEnd: '2026-12-01', status: 'active' },
      { id: 'd', contractEnd: '2026-12-20', status: 'inactive' },
      { id: 'e', contractEnd: null, status: 'active' },
    ];
    expect(endingContracts(staff, '2026-12-12', 60).map((s) => [s.id, s.daysLeft])).toEqual([
      ['c', -11],
      ['b', 19],
    ]);
  });
});
