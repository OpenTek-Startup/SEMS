import { exportFileName, exportRow, isConfidential, withheldNotes } from './export-rules';

describe('export rules', () => {
  it('never exports sign-in secrets, sessions or Mobile Money keys', () => {
    const user = { id: 'u1', email: 'a@b.cm', passwordHash: 'x', mfaSecret: 'y', mfaPendingSecret: null, mfaRecoveryHashes: ['z'] };
    expect(exportRow('User', user, true)).toEqual({ id: 'u1', email: 'a@b.cm' });
    expect(exportRow('Session', { id: 's1' }, true)).toBeNull();
    expect(exportRow('MobileMoneyAccount', { id: 'm', provider: 'mtn_momo', sealedKeys: 'secret', keyHint: '…ad56' }, true)).toEqual({ id: 'm', provider: 'mtn_momo', keyHint: '…ad56' });
    expect(exportRow('StudentDocument', { id: 'd', kind: 'photo', content: new Uint8Array([1]) }, false)).toEqual({ id: 'd', kind: 'photo' });
  });

  it('keeps confidential data for the school only', () => {
    expect(isConfidential('StudentHealth', {})).toBe(true);
    expect(isConfidential('StudentDocument', { kind: 'medical' })).toBe(true);
    expect(isConfidential('StudentDocument', { kind: 'birth_certificate' })).toBe(false);
    expect(exportRow('StudentHealth', { id: 'h', allergies: 'peanuts' }, false)).toBeNull();
    expect(exportRow('StudentHealth', { id: 'h', allergies: 'peanuts' }, true)).toEqual({ id: 'h', allergies: 'peanuts' });
    expect(exportRow('Message', { id: 'm', body: 'hi' }, false)).toBeNull();
    expect(exportRow('Student', { id: 's', firstName: 'Ada' }, false)).toEqual({ id: 's', firstName: 'Ada' });
  });

  it('says what it leaves out and names the file', () => {
    expect(withheldNotes(true)).toHaveLength(3);
    expect(withheldNotes(false)).toHaveLength(4);
    expect(exportFileName('northfield', new Date('2026-12-16T10:00:00Z'))).toBe('yese-northfield-2026-12-16.json');
  });
});
