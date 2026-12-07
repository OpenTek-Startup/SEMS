import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Small, dependency-free cryptography used across YESE:
 *  - keys derived from the server's DATA_KEY, one per purpose;
 *  - sealing a secret (AES-256-GCM) before it is stored, e.g. a TOTP key;
 *  - time-based one-time passwords (RFC 6238: SHA-1, 30 s, 6 digits), as
 *    shown by Google Authenticator, Microsoft Authenticator and the like;
 *  - short verification codes (HMAC-SHA256) printed on receipts.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A 32-byte key for one purpose, derived from the server key. */
export function deriveKey(base: string, purpose: string): Buffer {
  return createHmac('sha256', base).update(`yese:${purpose}`).digest();
}

/** "v1.<iv>.<tag>.<ciphertext>" (base64url); only `open` with the same key reads it. */
export function seal(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** The sealed text, or null when it was altered or sealed with another key. */
export function open(key: Buffer, box: string): string | null {
  const [v, iv, tag, ct] = box.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ TOTP

export const TOTP_STEP_SECONDS = 30;

/** A new random TOTP secret (160 bits), as the base32 text people type into their app. */
export const newTotpSecret = () => base32Encode(randomBytes(20));

/** The 6-digit code of a secret for one 30-second step. */
export function totp(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secretBase32)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const n = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / TOTP_STEP_SECONDS);

/**
 * The step a code belongs to (the current one, or one step either side for a
 * phone whose clock drifts), or null. A step at or before `lastUsed` is
 * refused, so a code cannot be used twice.
 */
export function verifyTotp(secretBase32: string, code: string, nowMs: number, lastUsed: number | null): number | null {
  const clean = (code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const now = stepAt(nowMs);
  for (const step of [now - 1, now, now + 1]) {
    if (lastUsed !== null && step <= lastUsed) continue;
    const expected = totp(secretBase32, step);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return step;
  }
  return null;
}

/** The link that authenticator apps read (typed by hand or from a QR code). */
export function otpauthUrl(secretBase32: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
}

// -------------------------------------------------------- recovery codes

/** Ten single-use recovery codes like "K7Q2M-9XWPA" (50 bits each). */
export function newRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const c = base32Encode(randomBytes(7)).slice(0, 10);
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
}

export const hashRecoveryCode = (code: string) => createHash('sha256').update(code.toUpperCase().replace(/[\s-]/g, '')).digest('hex');

// ----------------------------------------------------- verification codes

/** A 10-character code (shown as XXXXX-XXXXX) that proves these parts were issued by the server. */
export function verificationCode(key: Buffer, parts: readonly (string | number)[]): string {
  const c = base32Encode(createHmac('sha256', key).update(parts.join('|')).digest()).slice(0, 10);
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

export function sameCode(a: string, b: string): boolean {
  const x = Buffer.from(a.toUpperCase().replace(/[\s-]/g, ''));
  const y = Buffer.from(b.toUpperCase().replace(/[\s-]/g, ''));
  return x.length === y.length && timingSafeEqual(x, y);
}
