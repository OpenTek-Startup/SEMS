import { balanceOf, checkFeeItem, checkPayment, collections, feesForClass, nextSequence, receiptNumber } from './finance-rules';

describe('finance rules', () => {
  it('gives a class its own fees and those for every class, by due date', () => {
    const items = [
      { id: 'pta', name: 'PTA levy', amount: 10000, dueDate: null, classId: null },
      { id: 't2', name: 'Tuition, 2nd instalment', amount: 40000, dueDate: '2027-01-15', classId: 'f1' },
      { id: 't1', name: 'Tuition, 1st instalment', amount: 50000, dueDate: '2026-09-07', classId: 'f1' },
      { id: 'lab', name: 'Laboratory', amount: 15000, dueDate: '2026-10-01', classId: 'f5' },
    ];
    expect(feesForClass(items, 'f1').map((i) => i.id)).toEqual(['t1', 't2', 'pta']);
    expect(feesForClass(items, 'f5').map((i) => i.id)).toEqual(['lab', 'pta']);
    expect(feesForClass(items, null).map((i) => i.id)).toEqual(['pta']);
  });

  it('works out the balance: voided payments do not count, overdue is what was due by today', () => {
    const fees = [
      { amount: 50000, dueDate: '2026-09-07' },
      { amount: 40000, dueDate: '2027-01-15' },
      { amount: 10000, dueDate: null },
    ];
    expect(balanceOf(fees, [], '2026-11-30')).toEqual({ due: 100000, paid: 0, balance: 100000, overdue: 50000, credit: 0, status: 'unpaid' });
    expect(balanceOf(fees, [{ amount: 30000, voided: false }, { amount: 60000, voided: true }], '2026-11-30')).toEqual({
      due: 100000,
      paid: 30000,
      balance: 70000,
      overdue: 20000,
      credit: 0,
      status: 'partial',
    });
    expect(balanceOf(fees, [{ amount: 100000, voided: false }], '2027-02-01')).toMatchObject({ balance: 0, overdue: 0, status: 'paid' });
    expect(balanceOf([], [], '2026-11-30')).toMatchObject({ due: 0, status: 'nothing_due' });
  });

  it('checks fee items and payments', () => {
    expect(checkFeeItem({ name: 'Tuition', amount: 50000 })).toBeNull();
    expect(checkFeeItem({ name: ' ', amount: 50000 })?.code).toBe('FEE_INVALID');
    expect(checkFeeItem({ name: 'Tuition', amount: 12.5 })?.code).toBe('FEE_INVALID');
    expect(checkFeeItem({ name: 'Tuition', amount: 0 })?.code).toBe('FEE_INVALID');
    expect(checkPayment(20000, 70000)).toBeNull();
    expect(checkPayment(70000, 70000)).toBeNull();
    expect(checkPayment(70001, 70000)).toMatchObject({ code: 'OVERPAYMENT', balance: 70000 });
    expect(checkPayment(-5, 70000)?.code).toBe('PAYMENT_INVALID');
    expect(checkPayment(1000.5, 70000)?.code).toBe('PAYMENT_INVALID');
    expect(checkPayment(1000, 0)?.code).toBe('NOTHING_OWED');
  });

  it('numbers receipts per school year, always going up', () => {
    expect(receiptNumber(2026, 42)).toBe('RC-2026-00042');
    expect(nextSequence([], 2026)).toBe(1);
    expect(nextSequence(['RC-2026-00007', 'RC-2026-00012', 'RC-2025-00090', 'other'], 2026)).toBe(13);
  });

  it('adds up collections by method and by day, leaving voided payments out', () => {
    const c = collections([
      { amount: 50000, method: 'cash', paidOn: '2026-11-27', voided: false },
      { amount: 25000, method: 'mobile_money', paidOn: '2026-11-27', voided: false },
      { amount: 40000, method: 'mobile_money', paidOn: '2026-11-28', voided: false },
      { amount: 99999, method: 'cash', paidOn: '2026-11-28', voided: true },
    ]);
    expect(c).toEqual({
      total: 115000,
      count: 3,
      voided: 1,
      byMethod: { cash: 50000, mobile_money: 65000, bank_transfer: 0, card: 0, other: 0 },
      byDay: [
        { day: '2026-11-28', total: 40000, count: 1 },
        { day: '2026-11-27', total: 75000, count: 2 },
      ],
    });
  });
});
