import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, toSectionList, today as todayOf, type Problem } from '../academic/academic-rules';
import { feesForClass, METHOD_LABEL, type PaymentMethod } from '../finance/finance-rules';
import { csvCell } from '../syllabus/syllabus-rules';
import {
  addAging,
  AGING_BUCKETS,
  agingLate,
  agingOf,
  agingTotal,
  balanceSheet,
  BUCKET_NAMES,
  cashierDay,
  daysBetween,
  emptyAging,
  type Aging,
  type Period,
  type Takings,
} from './analytics-rules';

function fail(status: 400 | 404, problem: Problem): HttpException {
  return status === 404 ? new NotFoundException(problem) : new BadRequestException(problem);
}

const MAX_DAYS = { day: 93, week: 400, month: 1100 } as const;

const methodName = (m: string) => METHOD_LABEL[m as PaymentMethod] ?? m;

/**
 * Financial reports (module "analytics", SRS FR-FN-06), read-only and live:
 * the cashier's day (fee receipts and shop sales by cashier and method),
 * fee aging (what each student still owes, by how late it is), and revenue
 * against expenditure by day, week or month. Aging and the balance sheet
 * download as CSV. Needs analytics.finance.view.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly tdb: TenantPrismaService) {}

  private get db() {
    return this.tdb.db;
  }

  // ----------------------------------------------------------- cashier

  async cashier(from?: string, to?: string) {
    this.requireSchool();
    const today = formatDay(todayOf());
    const start = from ?? to ?? today;
    const end = to ?? from ?? today;
    this.checkRange(start, end, 'day');
    const [payments, sales] = await Promise.all([
      this.db.payment.findMany({
        select: { receiptNumber: true, amount: true, method: true, paidOn: true, recordedByName: true, voidedAt: true, createdAt: true, studentId: true },
      }),
      this.db.sale.findMany({ select: { number: true, total: true, method: true, soldOn: true, recordedByName: true, voidedAt: true, createdAt: true, buyer: true } }),
    ]);
    const inRange = (d: Date) => formatDay(d) >= start && formatDay(d) <= end;
    const students = new Map(
      (await this.db.student.findMany({ select: { id: true, firstName: true, lastName: true } })).map((s) => [s.id, `${s.lastName} ${s.firstName}`]),
    );
    const entries = [
      ...payments
        .filter((p) => inRange(p.paidOn))
        .map((p) => ({
          kind: 'fee' as const,
          number: p.receiptNumber,
          amount: p.amount,
          method: String(p.method),
          cashier: p.recordedByName,
          voided: p.voidedAt !== null,
          day: formatDay(p.paidOn),
          at: p.createdAt.toISOString(),
          from: students.get(p.studentId) ?? null,
        })),
      ...sales
        .filter((s) => inRange(s.soldOn))
        .map((s) => ({
          kind: 'shop' as const,
          number: s.number,
          amount: s.total,
          method: s.method,
          cashier: s.recordedByName,
          voided: s.voidedAt !== null,
          day: formatDay(s.soldOn),
          at: s.createdAt.toISOString(),
          from: s.buyer,
        })),
    ].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at));
    const summary = cashierDay(entries satisfies Takings[]);
    return {
      from: start,
      to: end,
      ...summary,
      byMethod: Object.entries(summary.byMethod).map(([method, amount]) => ({ method, name: methodName(method), amount })),
      entries: entries.map((e) => ({ ...e, methodName: methodName(e.method) })),
    };
  }

  // ------------------------------------------------------------- aging

  async aging(yearId?: string, sectionId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const today = formatDay(todayOf());
    const [enrollments, fees, payments, sections] = await Promise.all([
      this.db.enrollment.findMany({ where: { academicYearId: year.id, status: 'active' }, select: { studentId: true, sectionId: true } }),
      this.db.feeItem.findMany({ where: { academicYearId: year.id }, select: { id: true, name: true, amount: true, dueDate: true, classId: true } }),
      this.db.payment.findMany({ where: { academicYearId: year.id }, select: { studentId: true, amount: true, voidedAt: true } }),
      this.sectionInfo(),
    ]);
    if (sectionId && !sections.has(sectionId)) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This class does not exist in your school.' });
    const items = fees.map((f) => ({ id: f.id, name: f.name, amount: f.amount, classId: f.classId, dueDate: f.dueDate ? formatDay(f.dueDate) : null }));
    const paid = new Map<string, number>();
    for (const p of payments) if (!p.voidedAt) paid.set(p.studentId, (paid.get(p.studentId) ?? 0) + p.amount);
    const students = new Map(
      (await this.db.student.findMany({ select: { id: true, firstName: true, lastName: true, matricule: true } })).map((s) => [s.id, s]),
    );
    const lines: { student: { id: string; fullName: string; matricule: string }; section: { id: string; label: string }; aging: Aging; total: number; late: number }[] = [];
    for (const e of enrollments) {
      if (sectionId && e.sectionId !== sectionId) continue;
      const s = students.get(e.studentId);
      const section = sections.get(e.sectionId);
      if (!s || !section) continue;
      const aging = agingOf(feesForClass(items, section.classId), paid.get(s.id) ?? 0, today);
      const total = agingTotal(aging);
      if (total === 0) continue;
      lines.push({
        student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule },
        section: { id: e.sectionId, label: section.label },
        aging,
        total,
        late: agingLate(aging),
      });
    }
    lines.sort((a, b) => b.aging.over90 - a.aging.over90 || b.late - a.late || a.student.fullName.localeCompare(b.student.fullName));
    const totals = lines.reduce((t, l) => addAging(t, l.aging), emptyAging());
    const bySection = new Map<string, { section: string; students: number; aging: Aging }>();
    for (const l of lines) {
      const cur = bySection.get(l.section.id) ?? { section: l.section.label, students: 0, aging: emptyAging() };
      bySection.set(l.section.id, { section: cur.section, students: cur.students + 1, aging: addAging(cur.aging, l.aging) });
    }
    return {
      year: { id: year.id, name: year.name },
      today,
      buckets: AGING_BUCKETS.map((b) => ({ key: b, name: BUCKET_NAMES[b], amount: totals[b] })),
      totals: { owed: agingTotal(totals), late: agingLate(totals), students: lines.length },
      bySection: [...bySection.values()]
        .map((s) => ({ ...s, owed: agingTotal(s.aging), late: agingLate(s.aging) }))
        .sort((a, b) => a.section.localeCompare(b.section, undefined, { numeric: true })),
      students: lines,
    };
  }

  async agingCsv(yearId?: string, sectionId?: string) {
    const r = await this.aging(yearId, sectionId);
    const head = ['Student', 'Matricule', 'Class', ...AGING_BUCKETS.map((b) => BUCKET_NAMES[b]), 'Total owed'];
    const rows: (string | number | null)[][] = r.students.map((l) => [l.student.fullName, l.student.matricule, l.section.label, ...AGING_BUCKETS.map((b) => l.aging[b]), l.total]);
    rows.push(['Total', null, null, ...AGING_BUCKETS.map((b) => r.buckets.find((x) => x.key === b)!.amount), r.totals.owed]);
    return { filename: `fee-aging-${r.year.name}-${r.today}.csv`.replace(/[^A-Za-z0-9.-]+/g, '-'), body: toCsv(head, rows) };
  }

  // ---------------------------------------------------- balance sheet

  async sheet(from?: string, to?: string, period: Period = 'month') {
    this.requireSchool();
    const today = formatDay(todayOf());
    const year = await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { startDate: true } });
    const start = from ?? (year ? formatDay(year.startDate) : `${today.slice(0, 4)}-01-01`);
    const end = to ?? today;
    this.checkRange(start, end, period);
    const [payments, sales, expenses] = await Promise.all([
      this.db.payment.findMany({ select: { amount: true, paidOn: true, voidedAt: true } }),
      this.db.sale.findMany({ select: { total: true, soldOn: true, voidedAt: true } }),
      this.db.expense.findMany({ select: { amount: true, paidOn: true, voidedAt: true } }),
    ]);
    const sheet = balanceSheet(
      {
        fees: payments.filter((p) => !p.voidedAt).map((p) => ({ day: formatDay(p.paidOn), amount: p.amount })),
        shop: sales.filter((s) => !s.voidedAt).map((s) => ({ day: formatDay(s.soldOn), amount: s.total })),
        expenses: expenses.filter((e) => !e.voidedAt).map((e) => ({ day: formatDay(e.paidOn), amount: e.amount })),
      },
      start,
      end,
      period,
    );
    return { from: start, to: end, period, ...sheet };
  }

  async sheetCsv(from?: string, to?: string, period: Period = 'month') {
    const r = await this.sheet(from, to, period);
    const head = [period === 'month' ? 'Month' : period === 'week' ? 'Week of' : 'Day', 'Fees received', 'Shop takings', 'Revenue', 'Expenditure', 'Net', 'Cumulative'];
    const rows: (string | number | null)[][] = r.rows.map((x) => [x.start, x.fees, x.shop, x.income, x.expenses, x.net, x.cumulative]);
    rows.push(['Total', r.totals.fees, r.totals.shop, r.totals.income, r.totals.expenses, r.totals.net, null]);
    return { filename: `revenue-expenditure-${r.period}-${r.from}-to-${r.to}.csv`, body: toCsv(head, rows) };
  }

  // ----------------------------------------------------------- helpers

  private checkRange(from: string, to: string, period: Period) {
    if (!parseDay(from) || !parseDay(to)) throw fail(400, { code: 'RANGE_INVALID', message: 'Give the period as two dates.' });
    if (to < from) throw fail(400, { code: 'RANGE_INVALID', message: 'The end of the period is before its start.' });
    if (daysBetween(from, to) + 1 > MAX_DAYS[period]) {
      throw fail(400, { code: 'RANGE_TOO_LONG', message: `Ask for at most ${MAX_DAYS[period]} days at a time${period === 'day' ? ' day by day; use weeks or months for longer' : ''}.` });
    }
  }

  private async sectionInfo(): Promise<Map<string, { classId: string; label: string }>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    const labels = new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
    return new Map(sections.map((s) => [s.id, { classId: s.classId, label: labels.get(s.id) ?? s.name }]));
  }

  private async findYear(yearId?: string): Promise<{ id: string; name: string }> {
    const row = yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } });
    if (!row) {
      throw yearId
        ? fail(404, { code: 'YEAR_NOT_FOUND', message: 'This academic year does not exist in your school.' })
        : fail(400, { code: 'YEAR_REQUIRED', message: 'There is no current academic year. Choose a year.' });
    }
    return row;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

function toCsv(head: readonly string[], rows: readonly (readonly (string | number | null)[])[]): string {
  return `﻿${[head.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n')}\r\n`;
}
