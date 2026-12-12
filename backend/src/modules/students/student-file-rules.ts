/**
 * Pure rules for the rest of a student's file (SRS FR-ST-01): background
 * (nationality, home address, previous school), emergency contacts and the
 * health record. No Nest or Prisma here, so every rule is unit-tested.
 *
 * The health record is kept apart from the rest of the file and needs its
 * own permission: it is read by the people who must act on it (the
 * administration, the school nurse), and every reading is audited without
 * its content.
 */
import { normalizePhone, type Problem } from '../staff/staff-rules';

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];
export const MAX_CONTACTS = 3;

type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem };

/** Trims, joins inner spaces and turns empty into null; refuses text past `max`. */
function text(value: string | null | undefined, max: number, label: string): { ok: true; value: string | null } | { ok: false; problem: Problem } {
  const v = (value ?? '').trim().replace(/[ \t]+/g, ' ');
  if (v.length > max) return { ok: false, problem: { code: 'FILE_INVALID', message: `${label} is at most ${max} characters.` } };
  return { ok: true, value: v || null };
}

export interface Background {
  nationality: string | null;
  homeAddress: string | null;
  previousSchool: string | null;
}

export function checkBackground(input: Partial<Record<keyof Background, string | null>>): Result<Background> {
  const n = text(input.nationality, 60, 'The nationality');
  if (!n.ok) return n;
  const a = text(input.homeAddress, 200, 'The home address');
  if (!a.ok) return a;
  const p = text(input.previousSchool, 120, 'The previous school');
  if (!p.ok) return p;
  return { ok: true, value: { nationality: n.value, homeAddress: a.value, previousSchool: p.value } };
}

export interface EmergencyContact {
  name: string;
  relationship: string | null;
  phone: string;
  /** 1 = call first */
  priority: number;
}

/**
 * Up to three people to call, in the order given (the first is called
 * first): a name of 2 to 80 characters, a real phone number, never the same
 * number twice.
 */
export function checkContacts(input: readonly { name: string; relationship?: string | null; phone: string }[]): Result<EmergencyContact[]> {
  if (input.length > MAX_CONTACTS) return { ok: false, problem: { code: 'CONTACTS_INVALID', message: `Give at most ${MAX_CONTACTS} emergency contacts.` } };
  const out: EmergencyContact[] = [];
  for (const [i, c] of input.entries()) {
    const name = c.name.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return { ok: false, problem: { code: 'CONTACTS_INVALID', message: `Contact ${i + 1}: give a name of 2 to 80 characters.` } };
    const phone = normalizePhone(c.phone);
    if (!phone) return { ok: false, problem: { code: 'CONTACTS_INVALID', message: `Contact ${i + 1}: "${c.phone}" is not a phone number.` } };
    if (out.some((o) => o.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''))) {
      return { ok: false, problem: { code: 'CONTACTS_INVALID', message: `Contact ${i + 1}: this phone number is already listed.` } };
    }
    const rel = text(c.relationship, 40, `Contact ${i + 1}: the relationship`);
    if (!rel.ok) return rel;
    out.push({ name, relationship: rel.value, phone, priority: i + 1 });
  }
  return { ok: true, value: out };
}

export interface HealthRecord {
  bloodGroup: BloodGroup | null;
  allergies: string | null;
  conditions: string | null;
  medications: string | null;
  doctorName: string | null;
  doctorPhone: string | null;
  notes: string | null;
}

export function checkHealth(input: Partial<Record<keyof HealthRecord, string | null>>): Result<HealthRecord> {
  const bloodGroup = (input.bloodGroup ?? '').trim().toUpperCase() || null;
  if (bloodGroup !== null && !(BLOOD_GROUPS as readonly string[]).includes(bloodGroup)) {
    return { ok: false, problem: { code: 'HEALTH_INVALID', message: `The blood group is one of ${BLOOD_GROUPS.join(', ')}, or unknown.` } };
  }
  const fields: [keyof HealthRecord, number, string][] = [
    ['allergies', 500, 'Allergies'],
    ['conditions', 500, 'Conditions'],
    ['medications', 500, 'Medications'],
    ['doctorName', 80, "The doctor's name"],
    ['notes', 1000, 'The notes'],
  ];
  const out: Partial<HealthRecord> = { bloodGroup: bloodGroup as BloodGroup | null };
  for (const [key, max, label] of fields) {
    const r = text(input[key], max, label);
    if (!r.ok) return { ok: false, problem: { ...r.problem, code: 'HEALTH_INVALID' } };
    (out as Record<string, string | null>)[key] = r.value;
  }
  const rawPhone = (input.doctorPhone ?? '').trim();
  const doctorPhone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !doctorPhone) return { ok: false, problem: { code: 'HEALTH_INVALID', message: `"${rawPhone}" is not a phone number.` } };
  return { ok: true, value: { ...(out as HealthRecord), doctorPhone } };
}

/** The names of the health fields that changed (the audit log keeps these, never the values). */
export function changedFields(before: Partial<HealthRecord> | null, after: HealthRecord): string[] {
  return (Object.keys(after) as (keyof HealthRecord)[]).filter((k) => (before?.[k] ?? null) !== after[k]);
}
