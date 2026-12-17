/**
 * Health records sealed at rest (NFR 7.8.2: "sensitive records encrypted at
 * rest"). Each field of a student's health record is stored sealed with
 * AES-256-GCM under a key derived from DATA_KEY for this purpose only, so a
 * copy of the database (a backup, a leaked dump, a developer branch) does not
 * reveal allergies, conditions or medications without the server's key.
 *
 * Records written before sealing are plain text: they are read as they are,
 * and sealed the next time they are saved, or by `pnpm db:seal-health`.
 * A field sealed under another key (DATA_KEY changed) is never shown as
 * garbage: it reads as UNREADABLE.
 */
import { open, seal } from '../../core/security/secret-box';
import type { HealthRecord } from './student-file-rules';

export const HEALTH_FIELDS = ['bloodGroup', 'allergies', 'conditions', 'medications', 'doctorName', 'doctorPhone', 'notes'] as const;
export type HealthField = (typeof HEALTH_FIELDS)[number];

export const UNREADABLE = '[cannot be read: sealed with another DATA_KEY]';

/** Whether a stored value is sealed (v1.<iv>.<tag>.<ciphertext>). */
export const isSealed = (value: string | null | undefined): value is string => typeof value === 'string' && /^v1\.[\w-]+\.[\w-]+\.[\w-]*$/.test(value);

/** A field as it is stored: sealed, or null. */
export function sealField(key: Buffer, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  return isSealed(value) ? value : seal(key, value);
}

/** A stored field as it is shown: opened, plain (an old record), UNREADABLE, or null. */
export function openField(key: Buffer, stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined) return null;
  if (!isSealed(stored)) return stored;
  return open(key, stored) ?? UNREADABLE;
}

/** Every health field sealed, for writing. */
export function sealHealth<T extends Partial<Record<HealthField, string | null>>>(key: Buffer, record: T): T {
  const out = { ...record };
  for (const f of HEALTH_FIELDS) if (f in out) (out as Record<string, string | null>)[f] = sealField(key, record[f] ?? null);
  return out;
}

/** Every health field opened, for showing. */
export function openHealth<T extends Partial<Record<HealthField, string | null>>>(key: Buffer, row: T): T {
  const out = { ...row };
  for (const f of HEALTH_FIELDS) if (f in out) (out as Record<string, string | null>)[f] = openField(key, row[f] ?? null);
  return out;
}

/** Whether a stored row still holds plain-text fields (sealed by `pnpm db:seal-health`). */
export const needsSealing = (row: Partial<Record<HealthField, string | null>>) => HEALTH_FIELDS.some((f) => typeof row[f] === 'string' && row[f] !== '' && !isSealed(row[f]));

export type { HealthRecord };
