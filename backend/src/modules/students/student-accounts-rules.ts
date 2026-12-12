/**
 * Student logins (SRS FR-ID-02): pupils of a primary school have no login;
 * at secondary schools and universities every enrolled student gets one,
 * created with their enrollment. The sign-in name is built from the
 * matricule and the school, so it is unique and easy to read out:
 * "stu-0007@northfield.yese.app". The first password is temporary: it must be
 * changed at the first sign-in.
 */

export const STUDENT_DOMAIN = 'yese.app';

export const needsLogin = (tier: string) => tier === 'secondary' || tier === 'university';

/** "NF/2026/014" -> "nf-2026-014". */
export function loginPart(matricule: string): string {
  const part = matricule
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return part || 'student';
}

/** The sign-in email of a student, not one already taken (then "-2", "-3"…). */
export function studentLogin(matricule: string, schoolSlug: string, taken: ReadonlySet<string>): string {
  const base = loginPart(matricule);
  const domain = `${schoolSlug}.${STUDENT_DOMAIN}`;
  let email = `${base}@${domain}`;
  for (let n = 2; taken.has(email); n += 1) email = `${base}-${n}@${domain}`;
  return email;
}
