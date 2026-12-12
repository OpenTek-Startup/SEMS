import { canStart, checkBody, checkSubject, kindOf, preview, studentsInCommon, type Party } from './messaging-rules';

const party = (over: Partial<Party> & { userId: string }): Party => ({
  isAdmin: false,
  isStaff: false,
  isStudent: false,
  children: new Set(),
  teaches: new Set(),
  familyContact: false,
  ...over,
});

const parent = party({ userId: 'p', children: new Set(['s1', 's2']) });
const teacher = party({ userId: 't', isStaff: true, teaches: new Set(['s2', 's9']) });
const otherTeacher = party({ userId: 'o', isStaff: true, teaches: new Set(['s7']) });
const principal = party({ userId: 'a', isStaff: true, isAdmin: true, teaches: new Set(['s1']), familyContact: true });
const office = party({ userId: 'b', isStaff: true, familyContact: true });
const student = party({ userId: 'k', isStudent: true });

describe('messaging rules', () => {
  it('knows who is who', () => {
    expect([parent, teacher, principal, student, party({ userId: 'x' })].map(kindOf)).toEqual(['parent', 'staff', 'staff', 'student', 'other']);
  });

  it('lets a parent write only to a teacher of their child, never to an administrator', () => {
    expect(canStart(parent, teacher, 'secondary')).toBeNull();
    expect(canStart(parent, otherTeacher, 'secondary')?.code).toBe('MESSAGING_FIREWALL');
    // the principal teaches the child, but is an administrator
    expect(canStart(parent, principal, 'secondary')?.message).toContain('administrators');
    expect(canStart(parent, party({ userId: 'q', children: new Set(['s1']) }), 'secondary')?.message).toContain('teachers only');
  });

  it('lets staff write to colleagues and to the parents of their students', () => {
    expect(canStart(teacher, otherTeacher, 'primary')).toBeNull();
    expect(canStart(teacher, principal, 'primary')).toBeNull();
    expect(canStart(teacher, parent, 'primary')).toBeNull();
    expect(canStart(otherTeacher, parent, 'primary')?.code).toBe('MESSAGING_FIREWALL');
    expect(canStart(office, parent, 'primary')).toBeNull();
    expect(canStart(teacher, student, 'secondary')?.code).toBe('MESSAGING_FIREWALL');
    expect(canStart(teacher, teacher, 'secondary')?.code).toBe('SELF');
  });

  it('keeps students and accounts of no kind from starting conversations', () => {
    expect(canStart(student, teacher, 'primary')?.message).toContain('primary');
    expect(canStart(student, teacher, 'secondary')?.code).toBe('MESSAGING_FIREWALL');
    expect(canStart(student, principal, 'university')?.message).toContain('administrators');
    expect(canStart(party({ userId: 'x' }), teacher, 'secondary')?.code).toBe('MESSAGING_FIREWALL');
  });

  it('finds the children a conversation can be about', () => {
    expect(studentsInCommon(parent, teacher)).toEqual(['s2']);
    expect(studentsInCommon(teacher, parent)).toEqual(['s2']);
    expect(studentsInCommon(parent, office)).toEqual(['s1', 's2']);
    expect(studentsInCommon(teacher, otherTeacher)).toEqual([]);
  });

  it('checks messages and subjects', () => {
    expect(checkBody('  Hello\r\nthere  \n')).toEqual({ ok: true, body: 'Hello\nthere' });
    expect(checkBody('   ')).toMatchObject({ ok: false });
    expect(checkBody('x'.repeat(4001))).toMatchObject({ ok: false });
    expect(checkSubject('  Homework   for  Monday ')).toEqual({ ok: true, subject: 'Homework for Monday' });
    expect(checkSubject('x')).toMatchObject({ ok: false });
    expect(preview('a '.repeat(100), 10)).toBe('a a a a a…');
  });

  it('lets a student write to their own teachers, and their teachers write back first too', () => {
    const pupil = party({ userId: 'k2', isStudent: true, ownStudent: 's2' });
    const other = party({ userId: 'k9', isStudent: true, ownStudent: 's7' });
    expect(kindOf(pupil)).toBe('student');
    expect(canStart(pupil, teacher, 'secondary')).toBeNull();
    expect(canStart(pupil, otherTeacher, 'secondary')?.message).toContain('own teachers');
    expect(canStart(pupil, principal, 'university')?.message).toContain('administrators');
    expect(canStart(pupil, parent, 'secondary')?.code).toBe('MESSAGING_FIREWALL');
    expect(canStart(teacher, pupil, 'secondary')).toBeNull();
    expect(canStart(teacher, other, 'secondary')?.message).toContain('students you teach');
    expect(canStart(teacher, pupil, 'primary')?.message).toContain('primary');
    expect(studentsInCommon(pupil, teacher)).toEqual(['s2']);
    expect(studentsInCommon(teacher, other)).toEqual([]);
  });
});
