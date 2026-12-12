import { changedFields, checkBackground, checkContacts, checkHealth } from './student-file-rules';

describe('student file', () => {
  it('tidies the background and turns empty text into nothing', () => {
    expect(checkBackground({ nationality: '  Cameroonian ', homeAddress: 'Molyko,   Buea', previousSchool: '' })).toEqual({
      ok: true,
      value: { nationality: 'Cameroonian', homeAddress: 'Molyko, Buea', previousSchool: null },
    });
    expect(checkBackground({ homeAddress: 'x'.repeat(201) })).toMatchObject({ ok: false, problem: { code: 'FILE_INVALID' } });
  });

  it('keeps up to three emergency contacts in calling order, with real and different numbers', () => {
    const ok = checkContacts([
      { name: 'Grace Abena', relationship: 'Mother', phone: '677 12 34 56' },
      { name: 'Paul Abena', phone: '699-11-22-33' },
    ]);
    expect(ok.ok && ok.value.map((c) => [c.name, c.relationship, c.priority])).toEqual([
      ['Grace Abena', 'Mother', 1],
      ['Paul Abena', null, 2],
    ]);
    expect(checkContacts([{ name: 'A', phone: '677123456' }])).toMatchObject({ ok: false });
    expect(checkContacts([{ name: 'Grace', phone: 'call me' }])).toMatchObject({ ok: false, problem: { code: 'CONTACTS_INVALID' } });
    expect(checkContacts([{ name: 'Grace', phone: '677123456' }, { name: 'Paul', phone: '677 123 456' }])).toMatchObject({ ok: false });
    expect(checkContacts(Array.from({ length: 4 }, (_, i) => ({ name: `Person ${i}`, phone: `67712345${i}` })))).toMatchObject({ ok: false });
    expect(checkContacts([])).toEqual({ ok: true, value: [] });
  });

  it('checks the health record and lists what changed without the values', () => {
    const h = checkHealth({ bloodGroup: 'o+', allergies: 'Peanuts', doctorName: 'Dr Mbah', doctorPhone: '233 33 22 11' });
    expect(h).toMatchObject({ ok: true, value: { bloodGroup: 'O+', allergies: 'Peanuts', conditions: null, doctorName: 'Dr Mbah' } });
    expect(checkHealth({ bloodGroup: 'C' })).toMatchObject({ ok: false, problem: { code: 'HEALTH_INVALID' } });
    expect(checkHealth({ doctorPhone: 'none' })).toMatchObject({ ok: false });
    expect(checkHealth({ notes: 'x'.repeat(1001) })).toMatchObject({ ok: false, problem: { code: 'HEALTH_INVALID' } });
    if (h.ok) {
      expect(changedFields(null, h.value)).toEqual(['bloodGroup', 'allergies', 'doctorName', 'doctorPhone']);
      expect(changedFields(h.value, { ...h.value, allergies: 'Peanuts, penicillin' })).toEqual(['allergies']);
    }
  });
});
