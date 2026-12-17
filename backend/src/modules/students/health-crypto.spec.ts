import { deriveKey } from '../../core/security/secret-box';
import { isSealed, needsSealing, openField, openHealth, sealField, sealHealth, UNREADABLE } from './health-crypto';

const key = deriveKey('a-data-key-of-at-least-32-characters!!', 'health');
const other = deriveKey('another-data-key-of-at-least-32-chars', 'health');

describe('health records sealed at rest', () => {
  it('seals each field and opens it again with the same key only', () => {
    const sealed = sealField(key, 'Peanuts');
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain('Peanuts');
    expect(openField(key, sealed)).toBe('Peanuts');
    expect(openField(other, sealed)).toBe(UNREADABLE);
    // Two seals of the same text differ (random IV): equal values cannot be spotted in the database.
    expect(sealField(key, 'Peanuts')).not.toBe(sealed);
  });

  it('keeps nulls, reads old plain-text records and never seals twice', () => {
    expect(sealField(key, null)).toBeNull();
    expect(sealField(key, '')).toBeNull();
    expect(openField(key, null)).toBeNull();
    expect(openField(key, 'Asthma')).toBe('Asthma');
    const once = sealField(key, 'Asthma')!;
    expect(sealField(key, once)).toBe(once);
  });

  it('seals and opens a whole record, and spots plain-text rows', () => {
    const record = { bloodGroup: 'O+', allergies: 'Peanuts', conditions: null, medications: 'Ventolin', doctorName: 'Dr Ebai', doctorPhone: '677000000', notes: null };
    const stored = sealHealth(key, record);
    expect(Object.values(stored).filter((v) => v !== null).every((v) => isSealed(v))).toBe(true);
    expect(/Peanuts|Ventolin|Ebai|677000000/.test(JSON.stringify(stored))).toBe(false);
    expect(openHealth(key, stored)).toEqual(record);
    expect(needsSealing(record)).toBe(true);
    expect(needsSealing(stored)).toBe(false);
    expect(needsSealing({ bloodGroup: null, notes: null })).toBe(false);
  });
});
