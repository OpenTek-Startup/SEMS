import { checkRoleName, checkRolePermissions, permissionChanges } from './role-rules';

describe('custom role rules', () => {
  it('checks the name: length, base-role names, duplicates', () => {
    expect(checkRoleName('  Discipline   Master ', ['Bursar'])).toEqual({ ok: true, value: 'Discipline Master' });
    expect(checkRoleName('P', [])).toMatchObject({ ok: false, problem: { code: 'ROLE_INVALID' } });
    expect(checkRoleName('administrator', [])).toMatchObject({ ok: false, problem: { code: 'ROLE_INVALID' } });
    expect(checkRoleName('Staff / Teacher', [])).toMatchObject({ ok: false, problem: { code: 'ROLE_INVALID' } });
    expect(checkRoleName('bursar', ['Bursar'])).toMatchObject({ ok: false, problem: { code: 'ROLE_EXISTS' } });
  });

  it('checks the permissions: known, held by the granter, at least one', () => {
    const catalogue = new Set(['payroll.run.approve', 'payroll.report.view', 'finance.payment.void']);
    const admin = new Set(['payroll.run.approve', 'payroll.report.view', 'finance.payment.void', 'core.role.manage']);
    expect(checkRolePermissions(['payroll.report.view', 'payroll.run.approve', 'payroll.report.view'], catalogue, admin)).toEqual({
      ok: true,
      value: ['payroll.report.view', 'payroll.run.approve'],
    });
    expect(checkRolePermissions([], catalogue, admin)).toMatchObject({ ok: false, problem: { code: 'ROLE_EMPTY' } });
    expect(checkRolePermissions(['shop.sell'], catalogue, admin)).toMatchObject({ ok: false, problem: { code: 'PERMISSION_UNKNOWN' } });
    const limited = new Set(['payroll.report.view', 'core.role.manage']);
    expect(checkRolePermissions(['payroll.run.approve'], catalogue, limited)).toMatchObject({ ok: false, problem: { code: 'NOT_YOURS_TO_GIVE' } });
  });

  it('lists what changed', () => {
    expect(permissionChanges(['a', 'b'], ['b', 'c'])).toEqual({ added: ['c'], removed: ['a'] });
  });
});
