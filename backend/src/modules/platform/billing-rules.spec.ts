import {
  addMonths,
  checkBillingSettings,
  checkSettle,
  checkVoid,
  dueDate,
  firstStart,
  invoiceNumber,
  invoiceSeq,
  isOverdue,
  maySuspend,
  nextSuspension,
  suspendingInvoices,
  suspendsOn,
  monthlyPrice,
  periodAmount,
  periodsDue,
} from './billing-rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);

describe('billing rules', () => {
  it('prices a period from the plan or the school', () => {
    expect(monthlyPrice('standard', null)).toBe(50_000);
    expect(monthlyPrice('standard', 40_000)).toBe(40_000);
    expect(monthlyPrice('trial', null)).toBe(0);
    expect(monthlyPrice('custom', null)).toBeNull();
    expect(periodAmount(50_000, 'monthly')).toBe(50_000);
    expect(periodAmount(50_000, 'quarterly')).toBe(150_000);
    expect(periodAmount(50_000, 'yearly')).toBe(500_000);
  });

  it('starts periods at most on the 28th, so they never drift', () => {
    expect(iso(firstStart(d('2027-01-31')))).toBe('2027-01-28');
    expect(iso(firstStart(d('2027-01-12')))).toBe('2027-01-12');
    expect(iso(addMonths(d('2027-01-28'), 1))).toBe('2027-02-28');
    expect(iso(addMonths(d('2027-11-15'), 3))).toBe('2028-02-15');
  });

  it('lists the periods that have started and are not invoiced', () => {
    expect(periodsDue(null, d('2027-01-12'), 'monthly').map((p) => [iso(p.start), iso(p.end)])).toEqual([['2027-01-12', '2027-02-12']]);
    expect(periodsDue(d('2027-02-12'), d('2027-02-11'), 'monthly')).toEqual([]);
    expect(periodsDue(d('2027-02-12'), d('2027-04-20'), 'monthly').map((p) => iso(p.start))).toEqual(['2027-02-12', '2027-03-12', '2027-04-12']);
    expect(periodsDue(d('2027-01-01'), d('2027-01-01'), 'yearly').map((p) => iso(p.end))).toEqual(['2028-01-01']);
    expect(periodsDue(d('2020-01-01'), d('2027-01-01'), 'monthly')).toHaveLength(12);
    expect(iso(dueDate(d('2027-01-12')))).toBe('2027-01-26');
  });

  it('numbers invoices and spots overdue ones', () => {
    expect(invoiceNumber(2027, 42)).toBe('YESE-2027-00042');
    expect(invoiceSeq('YESE-2027-00042')).toBe(42);
    expect(invoiceSeq('INV-1')).toBe(0);
    expect(isOverdue({ status: 'open', dueOn: d('2027-01-26') }, d('2027-01-26'))).toBe(false);
    expect(isOverdue({ status: 'open', dueOn: d('2027-01-26') }, d('2027-01-27'))).toBe(true);
    expect(isOverdue({ status: 'paid', dueOn: d('2027-01-26') }, d('2027-03-01'))).toBe(false);
  });

  it('checks settings, payments and voids', () => {
    expect(checkBillingSettings('quarterly', null)).toBeNull();
    expect(checkBillingSettings('weekly', null)).toMatchObject({ code: 'CYCLE_INVALID' });
    expect(checkBillingSettings('monthly', 12.5)).toMatchObject({ code: 'PRICE_INVALID' });
    expect(checkSettle('open', ' MOMO-1234 ')).toBeNull();
    expect(checkSettle('open', 'x')).toMatchObject({ code: 'REFERENCE_REQUIRED' });
    expect(checkSettle('paid', 'MOMO-1234')).toMatchObject({ code: 'INVOICE_NOT_OPEN' });
    expect(checkVoid('open', 'Issued on the wrong plan')).toBeNull();
    expect(checkVoid('open', 'wrong')).toMatchObject({ code: 'REASON_REQUIRED' });
    expect(checkVoid('paid', 'Issued on the wrong plan')).toMatchObject({ code: 'INVOICE_PAID' });
  });

  it('suspends a school 30 days after an unpaid due date, unless exempted or paused', () => {
    const due = d('2027-01-26');
    expect(iso(suspendsOn(due))).toBe('2027-02-25');
    const open = { status: 'open', dueOn: due };
    expect(suspendingInvoices([open], d('2027-02-24'))).toEqual([]);
    expect(suspendingInvoices([open, { status: 'paid', dueOn: due }], d('2027-02-25'))).toEqual([open]);
    expect(iso(nextSuspension([open, { status: 'open', dueOn: d('2027-02-26') }, { status: 'paid', dueOn: d('2027-01-01') }])!)).toBe('2027-02-25');
    expect(nextSuspension([{ status: 'void', dueOn: due }])).toBeNull();
    const school = { status: 'active', autoSuspend: true, autoSuspendPausedUntil: null as Date | null };
    expect(maySuspend(school, d('2027-02-25'))).toBe(true);
    expect(maySuspend({ ...school, autoSuspend: false }, d('2027-02-25'))).toBe(false);
    expect(maySuspend({ ...school, status: 'suspended' }, d('2027-02-25'))).toBe(false);
    expect(maySuspend({ ...school, autoSuspendPausedUntil: d('2027-03-01') }, d('2027-03-01'))).toBe(false);
    expect(maySuspend({ ...school, autoSuspendPausedUntil: d('2027-03-01') }, d('2027-03-02'))).toBe(true);
  });
});
