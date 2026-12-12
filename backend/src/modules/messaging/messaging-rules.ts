import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of school messaging (SRS FR-CM-01, FR-CM-02).
 *
 * Who may START a conversation with whom (anyone in a conversation may reply):
 *  - a parent writes only to a teacher of one of their children, never to a
 *    school administrator (the communication firewall);
 *  - a student (their own login, secondary and university only) writes only
 *    to their own teachers, never to an administrator;
 *  - a staff member writes to any colleague, to the parents of the students
 *    they teach, and to those students themselves (not at a primary school);
 *    with messaging.family.contact (the school office), to any parent.
 */

export const FAMILY_CONTACT = 'messaging.family.contact';

export interface Party {
  userId: string;
  /** holds a role of the administrator kind */
  isAdmin: boolean;
  /** has a staff record */
  isStaff: boolean;
  /** holds a role of the student kind */
  isStudent: boolean;
  /** the student record of this login, for a student's own account */
  ownStudent?: string | null;
  /** students this person is a guardian of */
  children: ReadonlySet<string>;
  /** students this person teaches this year (staff only) */
  teaches: ReadonlySet<string>;
  /** may contact any parent (messaging.family.contact) */
  familyContact: boolean;
}

export type Kind = 'staff' | 'parent' | 'student' | 'other';

export function kindOf(p: Party): Kind {
  if (p.isStaff) return 'staff';
  if (p.ownStudent) return 'student';
  if (p.children.size > 0) return 'parent';
  if (p.isStudent) return 'student';
  return 'other';
}

const firewall = (message: string): Problem => ({ code: 'MESSAGING_FIREWALL', message });

const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].filter((x) => b.has(x));

/** null when `from` may start a conversation with `to`; otherwise why not. */
export function canStart(from: Party, to: Party, tier: string): Problem | null {
  if (from.userId === to.userId) return { code: 'SELF', message: 'You cannot write to yourself.' };
  const fromKind = kindOf(from);
  const toKind = kindOf(to);

  if (fromKind === 'parent' || fromKind === 'student') {
    if (to.isAdmin) return firewall('Parents and students cannot write to school administrators directly. Contact your child’s teacher, or the school office by its usual channels.');
    if (fromKind === 'student' && tier === 'primary') return firewall('Pupils at a primary school do not use messaging.');
    if (toKind !== 'staff') return firewall('You can write to teachers only.');
    if (fromKind === 'student') {
      if (!from.ownStudent || !to.teaches.has(from.ownStudent)) return firewall('You can write only to your own teachers.');
      return null;
    }
    if (shared(from.children, to.teaches).length === 0) return firewall('You can write only to a teacher of your child.');
    return null;
  }

  if (fromKind === 'staff') {
    if (toKind === 'staff') return null;
    if (toKind === 'parent') {
      if (from.familyContact || shared(to.children, from.teaches).length > 0) return null;
      return firewall('You can write only to the parents of the students you teach.');
    }
    if (toKind === 'student') {
      if (tier === 'primary') return firewall('Pupils at a primary school do not use messaging.');
      if (to.ownStudent && from.teaches.has(to.ownStudent)) return null;
      return firewall('You can write only to the students you teach.');
    }
    return firewall('This person cannot receive messages.');
  }

  return firewall('Your account cannot start conversations.');
}

/** The students a conversation between these two can be about. */
export function studentsInCommon(a: Party, b: Party): string[] {
  const learner = kindOf(a) === 'student' ? a : kindOf(b) === 'student' ? b : null;
  if (learner?.ownStudent) {
    const other = learner === a ? b : a;
    return other.teaches.has(learner.ownStudent) ? [learner.ownStudent] : [];
  }
  const parent = kindOf(a) === 'parent' ? a : kindOf(b) === 'parent' ? b : null;
  if (!parent) return [];
  const staff = parent === a ? b : a;
  if (staff.familyContact) return [...parent.children];
  return shared(parent.children, staff.teaches);
}

const tidy = (s: string) => s.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();

export const MAX_BODY = 4000;

export function checkBody(body: string): { ok: true; body: string } | { ok: false; problem: Problem } {
  const clean = tidy(body ?? '');
  if (clean.length === 0) return { ok: false, problem: { code: 'MESSAGE_EMPTY', message: 'Write a message.' } };
  if (clean.length > MAX_BODY) return { ok: false, problem: { code: 'MESSAGE_TOO_LONG', message: `A message is at most ${MAX_BODY} characters.` } };
  return { ok: true, body: clean };
}

export function checkSubject(subject: string): { ok: true; subject: string } | { ok: false; problem: Problem } {
  const clean = (subject ?? '').trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 120) return { ok: false, problem: { code: 'SUBJECT_INVALID', message: 'Give the conversation a subject (2 to 120 characters).' } };
  return { ok: true, subject: clean };
}

/** The first line of a message, cut to fit a list. */
export function preview(body: string, max = 120): string {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
