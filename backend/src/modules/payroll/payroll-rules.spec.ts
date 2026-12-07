import { bracketTax, checkAllowances, checkDeductions, checkScale, computePayslip, EXAMPLE_DEDUCTIONS, unpaidDaysOf, workingDaysOf, type DeductionRule } from './payroll-rules';

describe('payroll rules', () => {
  it('checks scales and allowances', () => {
    expect(checkScale({ code: ' t2 ', name: ' Teacher,  grade 2 ', basicSalary: 180_000 })).toEqual({ ok: true, code: 'T2', name: 'Teacher, grade 2', basicSalary: 180_000 });
    expect(checkScale({ code: 'T 2', name: 'X', basicSalary: 1 })).toMatchObject({ ok: false });
    expect(checkAllowances([{ name: 'Housing', amount: 25_000 }, { name: ' Transport ', amount: 10_000 }])).toEqual({
      ok: true,
      allowances: [
        { name: 'Housing', amount: 25_000 },
        { name: 'Transport', amount: 10_000 },
      ],
    });
    expect(checkAllowances([{ name: 'Housing', amount: 1 }, { name: 'housing', amount: 2 }])).toMatchObject({ ok: false });
    expect(checkAllowances([{ name: 'Housing', amount: 0 }])).toMatchObject({ ok: false });
  });

  it('checks the deductions as a whole', () => {
    expect(checkDeductions(EXAMPLE_DEDUCTIONS)).toBeNull();
    const pension = EXAMPLE_DEDUCTIONS[0];
    expect(checkDeductions([pension, pension])?.message).toContain('used twice');
    expect(checkDeductions([EXAMPLE_DEDUCTIONS[3]])?.message).toContain('listed before it');
    expect(checkDeductions([{ ...pension, rate: 0 }])?.code).toBe('DEDUCTION_INVALID');
    const bands = (brackets: DeductionRule['brackets']) => checkDeductions([{ ...EXAMPLE_DEDUCTIONS[2], brackets }]);
    expect(bands([{ upTo: 100, rate: 10 }])?.message).toContain('only the last band');
    expect(bands([{ upTo: 100, rate: 10 }, { upTo: 50, rate: 20 }, { upTo: null, rate: 30 }])?.message).toContain('go up');
  });

  it('charges each band only on its part of the base', () => {
    const bands = [
      { upTo: 100, rate: 0 },
      { upTo: 200, rate: 10 },
      { upTo: null, rate: 20 },
    ];
    expect(bracketTax(50, bands)).toBe(0);
    expect(bracketTax(150, bands)).toBe(5);
    expect(bracketTax(300, bands)).toBe(30);
  });

  it('computes a payslip', () => {
    const slip = computePayslip(
      { basic: 200_000, allowances: [{ name: 'Housing', amount: 30_000 }, { name: 'Transport', amount: 20_000 }], unpaidDays: 2, workingDays: 20 },
      EXAMPLE_DEDUCTIONS,
    );
    // gross 250 000 − 20 000 for two unpaid days = 230 000
    expect(slip).toMatchObject({ allowancesTotal: 50_000, absenceDeduction: 20_000, gross: 230_000 });
    // pension 4.2 % = 9 660; housing 1 % = 2 300; income tax 0 + 10 467 + 9 500 = 19 967; council 10 % = 1 997
    expect(slip.deductions.map((d) => [d.code, d.amount])).toEqual([
      ['PENSION', 9_660],
      ['HOUSING', 2_300],
      ['INCOME_TAX', 19_967],
      ['COUNCIL_TAX', 1_997],
    ]);
    expect(slip).toMatchObject({ totalDeductions: 33_924, net: 196_076 });
    // the pension base stops at its ceiling
    expect(computePayslip({ basic: 1_000_000, allowances: [], unpaidDays: 0, workingDays: 20 }, [EXAMPLE_DEDUCTIONS[0]]).deductions[0].amount).toBe(31_500);
  });

  it('counts working days and unpaid days', () => {
    expect(workingDaysOf('2026-12')).toHaveLength(23);
    expect(workingDaysOf('2027-02')).toHaveLength(20);
    // leave Friday 4 to Monday 7 December (2 working days) and an absence on the 7th too
    expect(unpaidDaysOf('2026-12', [{ start: '2026-12-04', end: '2026-12-07' }], ['2026-12-07', '2026-12-15', '2027-01-04'])).toEqual(['2026-12-04', '2026-12-07', '2026-12-15']);
  });
});
