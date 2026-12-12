import { loginPart, needsLogin, studentLogin } from './student-accounts-rules';

describe('student account rules', () => {
  it('gives logins at secondary schools and universities only', () => {
    expect([needsLogin('primary'), needsLogin('secondary'), needsLogin('university')]).toEqual([false, true, true]);
  });

  it('builds a readable, unique sign-in name from the matricule', () => {
    expect(loginPart('NF/2026/014')).toBe('nf-2026-014');
    expect(loginPart('  Été 7 ')).toBe('ete-7');
    expect(loginPart('///')).toBe('student');
    expect(studentLogin('STU-0007', 'northfield', new Set())).toBe('stu-0007@northfield.yese.app');
    expect(studentLogin('STU-0007', 'northfield', new Set(['stu-0007@northfield.yese.app', 'stu-0007-2@northfield.yese.app']))).toBe('stu-0007-3@northfield.yese.app');
  });
});
