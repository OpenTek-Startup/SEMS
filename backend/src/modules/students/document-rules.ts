/**
 * Documents in the student dossier (SRS FR-ID-03), with no database: what
 * may be kept, which files are accepted, and the school's storage quota
 * (FR-PL-02). The type of a file is read from its first bytes, never taken
 * from the name or the browser's word.
 */

export interface Problem {
  code: string;
  message: string;
}

export const DOCUMENT_KINDS = ['birth_certificate', 'photo', 'previous_report', 'transfer_letter', 'id_document', 'medical', 'other'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const KIND_LABEL: Record<DocumentKind, string> = {
  birth_certificate: 'Birth certificate',
  photo: 'Photo',
  previous_report: 'Previous school report',
  transfer_letter: 'Transfer letter',
  id_document: 'Identity document',
  medical: 'Medical document',
  other: 'Other',
};
/** Medical documents follow the health record's permissions. */
export const isMedical = (kind: string) => kind === 'medical';

export const ACCEPTED_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export type AcceptedType = (typeof ACCEPTED_TYPES)[number];
export const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_STUDENT = 30;

/** The real type of a file from its first bytes (PDF, PNG or JPEG), or null. */
export function sniffType(bytes: Uint8Array): AcceptedType | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'; // %PDF-
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  return null;
}

/** A safe file name: no path, no control characters, at most 100 characters, with the right extension. */
export function cleanFileName(raw: string, type: AcceptedType): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const ext = type === 'application/pdf' ? '.pdf' : type === 'image/png' ? '.png' : '.jpg';
  // eslint-disable-next-line no-control-regex
  let name = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').replace(/\s+/g, ' ').trim();
  name = name.replace(/\.(pdf|png|jpe?g)$/i, '');
  if (!name) name = 'document';
  return `${name.slice(0, 100 - ext.length)}${ext}`;
}

/**
 * Checks an upload: a kind we keep, a PDF/PNG/JPEG whose bytes match what
 * the browser said, not empty, at most 3 MB, room in the student's file and
 * in the school's storage.
 */
export function checkUpload(input: {
  kind: string;
  declaredType: string;
  bytes: Uint8Array;
  studentDocuments: number;
  usedBytes: number;
  quotaBytes: number | null;
}): { ok: true; type: AcceptedType } | { ok: false; status: 400 | 409 | 413 | 415; problem: Problem } {
  if (!(DOCUMENT_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, status: 400, problem: { code: 'DOCUMENT_KIND', message: 'Choose what the document is (birth certificate, photo, report…).' } };
  }
  if (input.bytes.length === 0) return { ok: false, status: 400, problem: { code: 'DOCUMENT_EMPTY', message: 'The file is empty.' } };
  if (input.bytes.length > MAX_DOCUMENT_BYTES) {
    return { ok: false, status: 413, problem: { code: 'DOCUMENT_TOO_LARGE', message: `A document is at most ${formatBytes(MAX_DOCUMENT_BYTES)}. Scan it at a lower resolution or as PDF.` } };
  }
  const type = sniffType(input.bytes);
  const declared = input.declaredType.split(';')[0].trim().toLowerCase();
  if (!type || type !== declared) {
    return { ok: false, status: 415, problem: { code: 'DOCUMENT_TYPE', message: 'Only PDF, PNG and JPEG files are kept, and the file must really be one.' } };
  }
  if (input.studentDocuments >= MAX_DOCUMENTS_PER_STUDENT) {
    return { ok: false, status: 409, problem: { code: 'DOCUMENT_LIMIT', message: `A student file keeps at most ${MAX_DOCUMENTS_PER_STUDENT} documents: remove an old one first.` } };
  }
  if (input.quotaBytes !== null && input.usedBytes + input.bytes.length > input.quotaBytes) {
    return {
      ok: false,
      status: 409,
      problem: { code: 'STORAGE_FULL', message: `The school has used ${formatBytes(input.usedBytes)} of its ${formatBytes(input.quotaBytes)} of storage. Remove old documents or ask YESE support to change the plan.` },
    };
  }
  return { ok: true, type };
}

/** 1536 -> "1.5 KB", 5 * 2^30 -> "5 GB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${Number(v.toFixed(v < 10 ? 1 : 0))} ${units[u]}`;
}
