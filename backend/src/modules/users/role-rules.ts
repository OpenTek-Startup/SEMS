/**
 * Custom roles (SRS FR-ID-01), with no database. A school builds roles such
 * as "Principal" or "Discipline Master" from the permission catalogue. The
 * four base roles stay as they are; nobody can hand out a permission they do
 * not hold themselves.
 */

export interface Problem {
  code: string;
  message: string;
}

export const ROLE_NAME_MAX = 60;
export const ROLE_DESCRIPTION_MAX = 200;

/** Names the base roles use: a custom role cannot pass itself off as one. */
const RESERVED = ['administrator', 'admin', 'staff', 'teacher', 'staff / teacher', 'parent', 'student', 'super admin', 'superadmin'];

export function checkRoleName(raw: string, taken: readonly string[]): { ok: true; value: string } | { ok: false; problem: Problem } {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length < 2 || value.length > ROLE_NAME_MAX) {
    return { ok: false, problem: { code: 'ROLE_INVALID', message: `A role name has 2 to ${ROLE_NAME_MAX} characters.` } };
  }
  if (RESERVED.includes(value.toLowerCase())) {
    return { ok: false, problem: { code: 'ROLE_INVALID', message: `"${value}" is the name of a base role: choose another, such as "Principal" or "Discipline Master".` } };
  }
  if (taken.some((t) => t.toLowerCase() === value.toLowerCase())) {
    return { ok: false, problem: { code: 'ROLE_EXISTS', message: `There is already a role called ${value}.` } };
  }
  return { ok: true, value };
}

/**
 * Checks the permissions asked for a role: known codes only, of modules the
 * school has switched on, at least one, and none the person granting them
 * does not hold (no privilege escalation).
 */
export function checkRolePermissions(
  requested: readonly string[],
  catalogue: ReadonlySet<string>,
  granter: ReadonlySet<string>,
): { ok: true; value: string[] } | { ok: false; problem: Problem } {
  const value = [...new Set(requested.map((c) => c.trim()))].filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (value.length === 0) return { ok: false, problem: { code: 'ROLE_EMPTY', message: 'Give the role at least one permission.' } };
  const unknown = value.filter((c) => !catalogue.has(c));
  if (unknown.length > 0) {
    return { ok: false, problem: { code: 'PERMISSION_UNKNOWN', message: `Not a permission of your school's active modules: ${unknown.join(', ')}.` } };
  }
  const notHeld = value.filter((c) => !granter.has(c));
  if (notHeld.length > 0) {
    return { ok: false, problem: { code: 'NOT_YOURS_TO_GIVE', message: `You cannot give a permission you do not hold yourself: ${notHeld.join(', ')}.` } };
  }
  return { ok: true, value };
}

/** What changed between two permission lists, for the audit log. */
export function permissionChanges(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return { added: after.filter((c) => !b.has(c)), removed: before.filter((c) => !a.has(c)) };
}
