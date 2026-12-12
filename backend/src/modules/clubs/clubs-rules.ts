/**
 * Pure rules for clubs, teams and societies (SRS FR-ST-04): what a club is,
 * who may join, the roles inside it. Members who leave keep their history
 * (joined on, left on, why), so a student's record shows every club they
 * belonged to.
 */
import type { Problem } from '../staff/staff-rules';

export const CLUB_KINDS = ['club', 'team', 'society', 'other'] as const;
export type ClubKind = (typeof CLUB_KINDS)[number];

export const CLUB_ROLES = ['member', 'captain', 'vice_captain', 'president', 'secretary', 'treasurer'] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

/** Roles only one member holds at a time. */
export const SINGLE_ROLES: readonly ClubRole[] = ['captain', 'vice_captain', 'president', 'secretary', 'treasurer'];

export const ROLE_LABEL: Record<ClubRole, string> = {
  member: 'Member',
  captain: 'Captain',
  vice_captain: 'Vice-captain',
  president: 'President',
  secretary: 'Secretary',
  treasurer: 'Treasurer',
};

export interface ClubInput {
  name: string;
  kind: string;
  description?: string | null;
  meets?: string | null;
  capacity?: number | null;
}

export interface CleanClub {
  name: string;
  kind: ClubKind;
  description: string | null;
  meets: string | null;
  capacity: number | null;
}

export function checkClub(input: ClubInput): { ok: true; value: CleanClub } | { ok: false; problem: Problem } {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return { ok: false, problem: { code: 'CLUB_INVALID', message: 'Give the club a name of 2 to 80 characters.' } };
  if (!(CLUB_KINDS as readonly string[]).includes(input.kind)) return { ok: false, problem: { code: 'CLUB_INVALID', message: 'A club is a club, a team, a society or other.' } };
  const description = (input.description ?? '').trim() || null;
  if (description && description.length > 500) return { ok: false, problem: { code: 'CLUB_INVALID', message: 'The description is at most 500 characters.' } };
  const meets = (input.meets ?? '').trim().replace(/\s+/g, ' ') || null;
  if (meets && meets.length > 80) return { ok: false, problem: { code: 'CLUB_INVALID', message: 'When it meets is at most 80 characters, e.g. "Wednesdays 15:00, Hall B".' } };
  const capacity = input.capacity ?? null;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000)) {
    return { ok: false, problem: { code: 'CLUB_INVALID', message: 'The capacity is a whole number from 1 to 1000, or no limit.' } };
  }
  return { ok: true, value: { name, kind: input.kind as ClubKind, description, meets, capacity } };
}

/** Room left for `adding` students in a club with `members` today. */
export function checkJoin(capacity: number | null, members: number, adding: number, club: string): Problem | null {
  if (capacity === null || members + adding <= capacity) return null;
  const room = Math.max(0, capacity - members);
  return {
    code: 'CLUB_FULL',
    message: room === 0 ? `${club} is full (${capacity} members).` : `${club} has room for ${room} more, not ${adding}.`,
    capacity,
    members,
  };
}

/**
 * A role for a member: one of the known roles; a single role (captain,
 * president…) held by someone else moves to the new holder, who is named in
 * `replaced` so the old one becomes a plain member.
 */
export function assignRole(
  role: string,
  current: readonly { studentId: string; role: string }[],
  studentId: string,
): { ok: true; role: ClubRole; replaced: string | null } | { ok: false; problem: Problem } {
  if (!(CLUB_ROLES as readonly string[]).includes(role)) {
    return { ok: false, problem: { code: 'ROLE_INVALID', message: `The role is one of: ${CLUB_ROLES.map((r) => ROLE_LABEL[r].toLowerCase()).join(', ')}.` } };
  }
  const r = role as ClubRole;
  const holder = SINGLE_ROLES.includes(r) ? current.find((m) => m.role === r && m.studentId !== studentId) : undefined;
  return { ok: true, role: r, replaced: holder?.studentId ?? null };
}
