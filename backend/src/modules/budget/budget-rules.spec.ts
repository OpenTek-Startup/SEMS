import { checkExpense, checkLine, expenseNumber, formatXaf, nextExpenseSequence, standing } from './budget-rules';

describe('budget rules', () => {
  it('checks a budget line', () => {
    expect(checkLine({ department: '  Science   lab ', category: 'supplies', amount: 500_000 })).toEqual({
      ok: true,
      department: 'Science lab',
      category: 'supplies',
      amount: 500_000,
      note: null,
    });
    const code = (over: object) => {
      const r = checkLine({ department: 'Science', category: 'supplies', amount: 1, ...over });
      return r.ok ? 'ok' : r.problem.code;
    };
    expect(code({ department: 'S' })).toBe('DEPARTMENT_INVALID');
    expect(code({ category: 'fun' })).toBe('CATEGORY_INVALID');
    expect(code({ amount: -5 })).toBe('AMOUNT_INVALID');
    expect(code({ amount: 10.5 })).toBe('AMOUNT_INVALID');
    expect(code({ amount: 0 })).toBe('ok');
  });

  it('checks an expense', () => {
    const ctx = { today: '2026-12-05', yearStart: '2026-09-07', yearEnd: '2027-06-30' };
    const code = (over: object) => {
      const r = checkExpense({ amount: 25_000, date: '2026-12-01', payee: 'ENEO', description: 'Electricity, November', ...over }, ctx);
      return r.ok ? 'ok' : r.problem.code;
    };
    expect(code({})).toBe('ok');
    expect(code({ amount: 0 })).toBe('AMOUNT_INVALID');
    expect(code({ date: '2026-12-06' })).toBe('DATE_IN_FUTURE');
    expect(code({ date: '2026-08-31' })).toBe('DATE_OUTSIDE_YEAR');
    expect(code({ date: '2026-02-30' })).toBe('DATE_INVALID');
    expect(code({ payee: ' ' })).toBe('PAYEE_REQUIRED');
    expect(code({ description: 'x' })).toBe('DESCRIPTION_REQUIRED');
  });

  it('flags a line running low or overdrawn', () => {
    expect(standing(100_000, 50_000)).toEqual({ budget: 100_000, spent: 50_000, remaining: 50_000, percent: 50, level: 'ok' });
    expect(standing(100_000, 80_000).level).toBe('warning');
    expect(standing(100_000, 100_000).level).toBe('warning');
    expect(standing(100_000, 120_000)).toMatchObject({ remaining: -20_000, percent: 120, level: 'overdrawn' });
    expect(standing(0, 0)).toMatchObject({ percent: null, level: 'ok' });
    expect(standing(0, 1).level).toBe('overdrawn');
  });

  it('numbers expenses and formats francs', () => {
    expect(expenseNumber(2026, 7)).toBe('EX-2026-00007');
    expect(nextExpenseSequence(['EX-2026-00003', 'EX-2025-00009', 'EX-2026-00011'], 2026)).toBe(12);
    expect(nextExpenseSequence([], 2026)).toBe(1);
    expect(formatXaf(1250000)).toBe('1 250 000 FCFA');
  });
});
