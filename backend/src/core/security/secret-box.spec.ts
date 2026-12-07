import { base32Decode, base32Encode, deriveKey, hashRecoveryCode, newRecoveryCodes, newTotpSecret, open, otpauthUrl, sameCode, seal, stepAt, totp, verificationCode, verifyTotp } from './secret-box';

describe('secret box', () => {
  it('round-trips base32', () => {
    const buf = Buffer.from('12345678901234567890');
    expect(base32Encode(buf)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('gezd gnbv-gy3tqojqgezdgnbvgy3tqojq')).toEqual(buf);
  });

  it('seals and opens with the right key only', () => {
    const key = deriveKey('x'.repeat(32), 'mfa');
    const box = seal(key, 'JBSWY3DPEHPK3PXP');
    expect(box.startsWith('v1.')).toBe(true);
    expect(open(key, box)).toBe('JBSWY3DPEHPK3PXP');
    expect(open(deriveKey('x'.repeat(32), 'other'), box)).toBeNull();
    expect(open(key, box.slice(0, -2) + 'AA')).toBeNull();
  });

  it('computes RFC 6238 codes', () => {
    // RFC 6238 test vector (SHA-1): secret "12345678901234567890", T = 59 s -> 94287082 (8 digits) -> 287082
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totp(secret, stepAt(59_000))).toBe('287082');
    expect(totp(secret, stepAt(1_111_111_109_000))).toBe('081804');
  });

  it('accepts the current code and one step of drift, never the same step twice', () => {
    const secret = newTotpSecret();
    const now = 1_800_000_000_000;
    const code = totp(secret, stepAt(now));
    const step = verifyTotp(secret, code, now, null);
    expect(step).toBe(stepAt(now));
    expect(verifyTotp(secret, code, now, step)).toBeNull();
    expect(verifyTotp(secret, totp(secret, stepAt(now) - 1), now, null)).toBe(stepAt(now) - 1);
    expect(verifyTotp(secret, totp(secret, stepAt(now) - 3), now, null)).toBeNull();
    expect(verifyTotp(secret, 'abc', now, null)).toBeNull();
    expect(otpauthUrl(secret, 'a@b.cm', 'YESE')).toContain(`secret=${secret}`);
  });

  it('makes recovery and verification codes', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(codes[0]).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(hashRecoveryCode(codes[0].toLowerCase())).toBe(hashRecoveryCode(codes[0]));
    const key = deriveKey('y'.repeat(32), 'receipt');
    const c = verificationCode(key, ['t1', 'RCT-2026-00001', 50000, '2026-12-07']);
    expect(c).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(verificationCode(key, ['t1', 'RCT-2026-00001', 50001, '2026-12-07'])).not.toBe(c);
    expect(sameCode(c.toLowerCase().replace('-', ' '), c)).toBe(true);
    expect(sameCode('AAAAA-AAAAA', c)).toBe(false);
  });
});
