import {
  checkCertification,
  expiringCertifications, checkContract, checkDepartmentName, daysUntil, endingContracts } from './hr-rules';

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

  it('checks certifications and lists those expiring', () => {
    const today = '2026-12-13';
    expect(checkCertification({ title: ' Teaching  diploma (DIPES II) ', issuer: 'ENS Yaoundé', issuedOn: '2019-07-15', expiresOn: null }, today)).toEqual({
      ok: true,
      value: { title: 'Teaching diploma (DIPES II)', issuer: 'ENS Yaoundé', reference: null, issuedOn: '2019-07-15', expiresOn: null },
    });
    expect(checkCertification({ title: 'X', issuer: 'ENS', issuedOn: '2019-07-15' }, today)).toMatchObject({ ok: false, problem: { code: 'CERTIFICATION_INVALID' } });
    expect(checkCertification({ title: 'First aid', issuer: 'Red Cross', issuedOn: '2027-01-01' }, today)).toMatchObject({ ok: false });
    expect(checkCertification({ title: 'First aid', issuer: 'Red Cross', issuedOn: '2025-01-01', expiresOn: '2024-12-31' }, today)).toMatchObject({ ok: false });
    const rows = [
      { id: 'a', expiresOn: '2027-01-10' },
      { id: 'b', expiresOn: null },
      { id: 'c', expiresOn: '2026-12-01' },
      { id: 'd', expiresOn: '2028-01-01' },
    ];
    expect(expiringCertifications(rows, today, 60).map((r) => [r.id, r.daysLeft])).toEqual([
      ['c', -12],
      ['a', 28],
    ]);
  });
});
