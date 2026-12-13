import { checkUpload, cleanFileName, formatBytes, MAX_DOCUMENT_BYTES, sniffType } from './document-rules';

const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const html = new TextEncoder().encode('<html><script>alert(1)</script>');

describe('document rules', () => {
  it('reads the type from the bytes', () => {
    expect(sniffType(pdf)).toBe('application/pdf');
    expect(sniffType(png)).toBe('image/png');
    expect(sniffType(jpg)).toBe('image/jpeg');
    expect(sniffType(html)).toBeNull();
  });

  it('cleans file names', () => {
    expect(cleanFileName('C:\\Users\\me\\Birth Certificate.PDF', 'application/pdf')).toBe('Birth Certificate.pdf');
    expect(cleanFileName('../../etc/passwd', 'application/pdf')).toBe('passwd.pdf');
    expect(cleanFileName('photo"<script>.jpeg', 'image/jpeg')).toBe('photoscript.jpg');
    expect(cleanFileName('   ', 'image/png')).toBe('document.png');
    expect(cleanFileName('a'.repeat(300), 'application/pdf')).toHaveLength(100);
  });

  it('checks an upload: kind, size, real type, per-student limit, school quota', () => {
    const base = { kind: 'birth_certificate', declaredType: 'application/pdf', bytes: pdf, studentDocuments: 0, usedBytes: 0, quotaBytes: 1000 };
    expect(checkUpload(base)).toEqual({ ok: true, type: 'application/pdf' });
    expect(checkUpload({ ...base, kind: 'selfie' })).toMatchObject({ ok: false, status: 400, problem: { code: 'DOCUMENT_KIND' } });
    expect(checkUpload({ ...base, bytes: new Uint8Array(0) })).toMatchObject({ ok: false, problem: { code: 'DOCUMENT_EMPTY' } });
    expect(checkUpload({ ...base, bytes: new Uint8Array(MAX_DOCUMENT_BYTES + 1), quotaBytes: null })).toMatchObject({ ok: false, status: 413 });
    expect(checkUpload({ ...base, bytes: html, declaredType: 'application/pdf' })).toMatchObject({ ok: false, status: 415 });
    expect(checkUpload({ ...base, bytes: png, declaredType: 'application/pdf' })).toMatchObject({ ok: false, status: 415 });
    expect(checkUpload({ ...base, bytes: png, declaredType: 'image/png; charset=binary' })).toEqual({ ok: true, type: 'image/png' });
    expect(checkUpload({ ...base, studentDocuments: 30 })).toMatchObject({ ok: false, problem: { code: 'DOCUMENT_LIMIT' } });
    expect(checkUpload({ ...base, usedBytes: 995 })).toMatchObject({ ok: false, status: 409, problem: { code: 'STORAGE_FULL' } });
    expect(checkUpload({ ...base, usedBytes: 995, quotaBytes: null })).toMatchObject({ ok: true });
  });

  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3 MB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB');
  });
});
