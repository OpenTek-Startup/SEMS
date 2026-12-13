/**
 * Pure rules for the Super Admin console, kept free of Nest/Prisma so they
 * are unit-tested.
 */
import { isValidSlug } from '../../core/tenancy/tenant-resolution';

export interface Problem {
  code: string;
  message: string;
  [key: string]: unknown;
}

/** Slugs a school may not take (besides the ones the tenancy layer reserves). */
const EXTRA_RESERVED = new Set(['yese', 'opentek', 'support', 'help', 'mail', 'static', 'assets', 'login']);

export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

/** "  Hillside-College " -> "hillside-college" */
export function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The slug becomes the school's subdomain (hillside.yese.app) and its
 * X-Tenant value: lower-case letters, digits and hyphens, 3 to 40 long,
 * not starting or ending with a hyphen, not a reserved word.
 */
export function checkSlug(slug: string): Problem | null {
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) {
    return { code: 'SLUG_INVALID', message: `The school code must be ${SLUG_MIN} to ${SLUG_MAX} characters long.` };
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return { code: 'SLUG_INVALID', message: 'The school code may only contain lower-case letters, digits and hyphens.' };
  }
  if (slug.startsWith('-') || slug.endsWith('-') || slug.includes('--')) {
    return { code: 'SLUG_INVALID', message: 'The school code cannot start or end with a hyphen, or contain two in a row.' };
  }
  if (!isValidSlug(slug) || EXTRA_RESERVED.has(slug)) {
    return { code: 'SLUG_RESERVED', message: `"${slug}" is reserved. Choose another school code.` };
  }
  return null;
}

/**
 * A slug proposed from the school's name, e.g.
 * "Lycée Bilingue de Buea" -> "lycee-bilingue-de-buea". The Super Admin can change it.
 */
export function slugFromName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

/** Trims and collapses inner spaces: "  Hillside   College " -> "Hillside College". */
export function cleanText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** The permission codes a role receives, keeping only codes that exist in the catalogue. */
export function permissionIdsFor(
  codes: readonly string[],
  catalogue: readonly { id: string; code: string }[],
): string[] {
  const byCode = new Map(catalogue.map((p) => [p.code, p.id]));
  return [...new Set(codes)].map((code) => byCode.get(code)).filter((id): id is string => !!id);
}

// ------------------------------------------------------------ plans (FR-PL-02)

export const PLAN_CODES = ['trial', 'starter', 'standard', 'premium', 'custom'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export interface Plan {
  code: PlanCode;
  name: string;
  /** most students with an active enrollment in one academic year; null = no limit; custom: set per school */
  studentQuota: number | null;
  /** storage for documents, in bytes; null = no limit */
  storageBytes: number | null;
}

const GB = 1024 ** 3;

export const PLANS: readonly Plan[] = [
  { code: 'trial', name: 'Trial', studentQuota: 50, storageBytes: 200 * 1024 ** 2 },
  { code: 'starter', name: 'Starter', studentQuota: 300, storageBytes: 2 * GB },
  { code: 'standard', name: 'Standard', studentQuota: 1000, storageBytes: 5 * GB },
  { code: 'premium', name: 'Premium', studentQuota: null, storageBytes: null },
  { code: 'custom', name: 'Custom', studentQuota: null, storageBytes: 5 * GB },
];

/** The storage a plan gives (FR-PL-02); unknown plans get the standard one. */
export function storageOf(plan: string | null | undefined): number | null {
  const p = PLANS.find((x) => x.code === plan) ?? PLANS.find((x) => x.code === 'standard')!;
  return p.storageBytes;
}

export const MAX_QUOTA = 100_000;

export const planName = (code: string) => PLANS.find((p) => p.code === code)?.name ?? code;

/**
 * The quota a school gets on a plan: the plan's own, except a custom plan,
 * whose quota is given (null = no limit). A quota is a whole number from 1
 * to 100 000.
 */
export function resolvePlan(code: string, quota: number | null | undefined): { ok: true; plan: PlanCode; studentQuota: number | null } | { ok: false; problem: Problem } {
  const plan = PLANS.find((p) => p.code === code);
  if (!plan) return { ok: false, problem: { code: 'PLAN_INVALID', message: `Choose a plan: ${PLANS.map((p) => p.name).join(', ')}.` } };
  if (plan.code !== 'custom') return { ok: true, plan: plan.code, studentQuota: plan.studentQuota };
  const q = quota ?? null;
  if (q !== null && (!Number.isInteger(q) || q < 1 || q > MAX_QUOTA)) {
    return { ok: false, problem: { code: 'QUOTA_INVALID', message: `A student quota is a whole number from 1 to ${MAX_QUOTA.toLocaleString('en-GB')}, or no limit.` } };
  }
  return { ok: true, plan: 'custom', studentQuota: q };
}

/** Refuses enrollments that would take the school past its plan's quota. */
export function checkQuota(quota: number | null | undefined, enrolled: number, adding: number, plan: string): Problem | null {
  if (quota === null || quota === undefined || enrolled + adding <= quota) return null;
  const room = Math.max(0, quota - enrolled);
  return {
    code: 'QUOTA_REACHED',
    message:
      room === 0
        ? `Your ${planName(plan)} plan allows ${quota} enrolled students and the school has reached it. Ask YESE support to change your plan.`
        : `Your ${planName(plan)} plan allows ${quota} enrolled students: there is room for ${room} more, not ${adding}. Ask YESE support to change your plan.`,
    quota,
    enrolled,
  };
}

// ------------------------------------------------- support sessions (FR-PL-03)

export const SUPPORT_MIN_MINUTES = 5;
export const SUPPORT_MAX_MINUTES = 60;
/** the one-time ticket that opens the session must be used within this */
export const SUPPORT_TICKET_SECONDS = 120;

/** A reason the school can read in its audit log, and a length of 5 to 60 minutes. */
export function checkSupportRequest(input: { reason: string; minutes: number }): Problem | null {
  const reason = input.reason.trim().replace(/\s+/g, ' ');
  if (reason.length < 15 || reason.length > 300) {
    return { code: 'REASON_REQUIRED', message: 'Say why you need to enter the school (15 to 300 characters): the school will read it in its audit log.' };
  }
  if (!Number.isInteger(input.minutes) || input.minutes < SUPPORT_MIN_MINUTES || input.minutes > SUPPORT_MAX_MINUTES) {
    return { code: 'DURATION_INVALID', message: `A support session lasts ${SUPPORT_MIN_MINUTES} to ${SUPPORT_MAX_MINUTES} minutes.` };
  }
  return null;
}
