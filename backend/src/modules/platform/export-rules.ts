/**
 * School data export (SRS: "export entire tenant data packages"; NFR 7.3
 * backups): every table a school owns, as one JSON package.
 *
 * Never in a package, whoever asks: sign-in secrets (password hashes,
 * two-step secrets and recovery codes, sessions) and the school's sealed
 * Mobile Money keys. Document files are listed, not included (each is
 * downloaded from the student's record).
 *
 * Confidential data (health records, medical documents, private messages)
 * is in the package only when the school's own management exports it with
 * the right to see health records; a Super Admin export leaves it out and
 * says so in the package.
 */

export const EXPORT_FORMAT = 'yese-school-export';
export const EXPORT_VERSION = 1;

/** Tables never exported. */
export const NEVER_EXPORTED = new Set(['Session']);

/** Fields removed from every row of a table. */
export const REDACTED_FIELDS: Record<string, readonly string[]> = {
  User: ['passwordHash', 'mfaSecret', 'mfaPendingSecret', 'mfaRecoveryHashes'],
  MobileMoneyAccount: ['sealedKeys'],
  StudentDocument: ['content'],
};

/** Tables that are confidential as a whole. */
export const CONFIDENTIAL_TABLES = new Set(['StudentHealth', 'Message']);

export type Row = Record<string, unknown>;

/** Whether a row is confidential (a whole confidential table, or a medical document). */
export function isConfidential(table: string, row: Row): boolean {
  return CONFIDENTIAL_TABLES.has(table) || (table === 'StudentDocument' && row.kind === 'medical');
}

/** The row as it goes into a package, or null when it stays out. */
export function exportRow(table: string, row: Row, confidential: boolean): Row | null {
  if (NEVER_EXPORTED.has(table)) return null;
  if (!confidential && isConfidential(table, row)) return null;
  const drop = REDACTED_FIELDS[table];
  if (!drop) return row;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (!drop.includes(k)) out[k] = v;
  return out;
}

/** What a package says it leaves out, for whoever reads it later. */
export function withheldNotes(confidential: boolean): string[] {
  const notes = [
    'Sign-in secrets (password hashes, two-step secrets, recovery codes, sessions) are never exported.',
    "The school's Mobile Money keys are never exported.",
    "Document files are listed without their contents: download each from the student's record.",
  ];
  if (!confidential) notes.push("Health records, medical documents and private messages are left out: the school's management can export them from its own account.");
  return notes;
}

/** yese-northfield-2026-12-16.json */
export const exportFileName = (slug: string, day: Date) => `yese-${slug}-${day.toISOString().slice(0, 10)}.json`;
