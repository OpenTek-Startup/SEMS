import { applyReductions, checkAward, checkSiblingPolicy, familyRanks, invoiceNumber, nextInvoiceSequence, samePhoneKey, siblingPercent } from './reductions-rules';

const fees = [
  { id: 't1', name: 'Tuition, 1st instalment', amount: 50000, dueDate: '2026-09-07', classId: 'f1' },
  { id: 't2', name: 'Tuition, 2nd instalment', amount: 40000, dueDate: '2027-01-15', classId: 'f1' },
  { id: 'pta', name: 'PTA levy', amount: 10000, dueDate: null, classId: null },
];

describe('fee reductions', () => {
  it('applies a percentage award to every fee, rounding down per line', () => {
    const r = applyReductions(fees, [{ id: 'a', label: 'Excellence', mode: 'percent', value: 33, feeItemId: null }], null);
    expect(r.lines.map((l) => l.net)).toEqual([33500, 26800, 6700]);
    expect(r).toMatchObject({ gross: 100000, reduced: 33000, net: 67000 });
  });

  it('applies a fixed award to the earliest instalments first, never below 0', () => {
    const r = applyReductions(fees, [{ id: 'b', label: 'Bursary', mode: 'fixed', value: 70000, feeItemId: null }], null);
    expect(r.lines.map((l) => l.net)).toEqual([0, 20000, 10000]);
    const all = applyReductions(fees, [{ id: 'b', label: 'Bursary', mode: 'fixed', value: 500000, feeItemId: null }], null);
    expect(all).toMatchObject({ reduced: 100000, net: 0 });
  });

  it('applies an award on one fee item only', () => {
    const r = applyReductions(fees, [{ id: 'c', label: 'PTA waiver', mode: 'percent', value: 100, feeItemId: 'pta' }], null);
    expect(r.lines.map((l) => l.net)).toEqual([50000, 40000, 0]);
  });

  it('takes the sibling discount on what the awards left, on the chosen fees', () => {
    const r = applyReductions(fees, [{ id: 'a', label: 'Half', mode: 'percent', value: 50, feeItemId: 't1' }], { percent: 10, feeItemIds: ['t1', 't2'] });
    expect(r.lines.map((l) => [l.net, l.reductions.map((x) => x.amount)])).toEqual([
      [22500, [25000, 2500]],
      [36000, [4000]],
      [10000, []],
    ]);
    expect(applyReductions(fees, [], { percent: 10, feeItemIds: [] }).net).toBe(90000);
  });

  it('checks awards and sibling rates', () => {
    expect(checkAward({ label: 'Excellence', mode: 'percent', value: 50 })).toBeNull();
    expect(checkAward({ label: 'Excellence', mode: 'percent', value: 120 })?.code).toBe('REDUCTION_INVALID');
    expect(checkAward({ label: 'X', mode: 'fixed', value: 1000 })?.code).toBe('REDUCTION_INVALID');
    expect(checkAward({ label: 'Bursary', mode: 'fixed', value: 0 })?.code).toBe('REDUCTION_INVALID');
    expect(checkAward({ label: 'Bursary', mode: 'other', value: 10 })?.code).toBe('REDUCTION_INVALID');
    expect(checkSiblingPolicy({ secondPercent: 10, thirdPercent: 20 })).toBeNull();
    expect(checkSiblingPolicy({ secondPercent: 20, thirdPercent: 10 })?.code).toBe('SIBLING_POLICY_INVALID');
    expect(checkSiblingPolicy({ secondPercent: 10.5, thirdPercent: 20 })?.code).toBe('SIBLING_POLICY_INVALID');
    const policy = { secondPercent: 10, thirdPercent: 15, feeItemIds: [] };
    expect([1, 2, 3, 4].map((r) => siblingPercent(r, policy))).toEqual([0, 10, 15, 15]);
    expect(siblingPercent(2, null)).toBe(0);
  });

  it('groups siblings by parent account or guardian phone and ranks the dearest first', () => {
    const ranks = familyRanks([
      { studentId: 'ada', matricule: 'STU-0001', gross: 100000, guardianUserIds: ['mum'], guardianPhone: null },
      { studentId: 'ben', matricule: 'STU-0005', gross: 150000, guardianUserIds: ['mum', 'dad'], guardianPhone: null },
      { studentId: 'cal', matricule: 'STU-0003', gross: 100000, guardianUserIds: [], guardianPhone: '+237 6 77 12 34 56' },
      { studentId: 'dan', matricule: 'STU-0009', gross: 100000, guardianUserIds: ['dad'], guardianPhone: '677123456' },
      { studentId: 'eve', matricule: 'STU-0002', gross: 100000, guardianUserIds: ['other'], guardianPhone: null },
    ]);
    expect(Object.fromEntries([...ranks].map(([k, v]) => [k, v.rank]))).toEqual({ ben: 1, ada: 2, cal: 3, dan: 4 });
    expect(ranks.get('ada')).toMatchObject({ family: 1, size: 4 });
    expect(ranks.has('eve')).toBe(false);
    expect(samePhoneKey('00237 677-123-456')).toBe('677123456');
    expect(samePhoneKey('123')).toBeNull();
  });

  it('numbers invoices per school year', () => {
    expect(invoiceNumber(2026, 7)).toBe('INV-2026-00007');
    expect(nextInvoiceSequence(['INV-2026-00007', 'INV-2025-00020', 'RC-2026-00099'], 2026)).toBe(8);
    expect(nextInvoiceSequence([], 2027)).toBe(1);
  });
});
