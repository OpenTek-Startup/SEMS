import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { ModuleRegistryService } from '../../core/modules/module-registry.service';
import { DataKeys } from '../../core/security/data-keys.service';
import { sameCode, verificationCode } from '../../core/security/secret-box';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, toSectionList, today as todayOf } from '../academic/academic-rules';
import type { Problem } from '../staff/staff-rules';
import type { BalancesQueryDto, CreateFeeDto, PaymentDto, UpdateFeeDto } from './dto/finance.dto';
import {
  balanceOf,
  checkFeeItem,
  checkPayment,
  collections,
  nextSequence,
  receiptNumber,
  type Balance,
  type Collections,
  type FeeItemInput,
  type PaymentMethod,
} from './finance-rules';
import { NetFeesService } from './net-fees.service';
import type { FeeLine } from './reductions-rules';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

export type Year = { id: string; name: string; startDate: Date };

/** Fee lines after reductions, as balanceOf reads them. */
const netFees = (lines: readonly FeeLine[]) => lines.map((l) => ({ amount: l.net, dueDate: l.dueDate }));

export interface FeeView {
  id: string;
  name: string;
  amount: number;
  dueDate: string | null;
  classId: string | null;
  /** "Every class" when classId is null */
  className: string;
}

export interface PaymentView {
  id: string;
  receiptNumber: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  recordedBy: string;
  voided: { at: string; by: string; reason: string } | null;
}

export interface StudentBalance extends Balance {
  student: { id: string; fullName: string; matricule: string };
  section: { id: string; label: string };
  /** the fees before awards and the sibling discount */
  gross: number;
  /** awards and sibling discount together */
  reduced: number;
}

export interface StatementView extends Balance {
  year: { id: string; name: string };
  student: { id: string; fullName: string; matricule: string };
  section: { id: string; label: string } | null;
  /** the fee items of the class, at their full amount */
  fees: FeeView[];
  /** each fee after awards and the sibling discount; `due` is their total */
  lines: FeeLine[];
  gross: number;
  reduced: number;
  /** the student's rank among siblings enrolled this year, when the school has a sibling discount */
  sibling: { rank: number; size: number; percent: number } | null;
  payments: PaymentView[];
}

export interface ReceiptView {
  school: { name: string };
  year: { id: string; name: string };
  payment: PaymentView;
  student: { id: string; fullName: string; matricule: string };
  section: { id: string; label: string } | null;
  /** the student's balance now (after every payment not voided) */
  balance: Balance;
  /** printed on the receipt; anyone holding it can check it at /verify-receipt (FR-FN-02) */
  verification: { code: string; school: string };
}

/** What the public receipt check shows: enough to compare with the paper, nothing more. */
export type ReceiptCheck =
  | { valid: false }
  | {
      valid: true;
      school: string;
      receiptNumber: string;
      amount: number;
      paidOn: string;
      method: string;
      student: string;
      status: 'valid' | 'voided';
      voidedOn: string | null;
    };

const PAYMENT_SELECT = {
  id: true,
  academicYearId: true,
  studentId: true,
  amount: true,
  method: true,
  reference: true,
  receiptNumber: true,
  paidOn: true,
  recordedByName: true,
  voidedAt: true,
  voidedByName: true,
  voidReason: true,
} as const;

type PaymentRow = {
  id: string;
  academicYearId: string;
  studentId: string;
  amount: number;
  method: string;
  reference: string | null;
  receiptNumber: string;
  paidOn: Date;
  recordedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
};

const toPaymentView = (p: PaymentRow): PaymentView => ({
  id: p.id,
  receiptNumber: p.receiptNumber,
  amount: p.amount,
  method: p.method as PaymentMethod,
  reference: p.reference,
  paidOn: formatDay(new Date(p.paidOn)),
  recordedBy: p.recordedByName,
  voided: p.voidedAt ? { at: new Date(p.voidedAt).toISOString(), by: p.voidedByName ?? '', reason: p.voidReason ?? '' } : null,
});

/**
 * Finance (module "finance", SRS FR-FN-01 to 03 and 06): the fee items of the
 * year per class, each student's balance, payments with numbered receipts,
 * voids with a reason (payments are never deleted), and the cashier's
 * collections by day and method. Amounts are whole francs (XAF).
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly keys: DataKeys,
    private readonly modules: ModuleRegistryService,
    private readonly net: NetFeesService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------ fees

  async fees(yearId?: string): Promise<{ year: { id: string; name: string }; fees: FeeView[] }> {
    this.requireSchool();
    const year = await this.findYear(yearId);
    return { year: { id: year.id, name: year.name }, fees: await this.feeViews(year.id) };
  }

  async createFee(actor: AuthContext, dto: CreateFeeDto, ip: string | null): Promise<FeeView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const name = dto.name.trim().replace(/\s+/g, ' ');
    const problem = checkFeeItem({ name, amount: dto.amount, dueDate: dto.dueDate ?? null });
    if (problem) throw fail(400, problem);
    const classId = dto.classId ?? null;
    const className = await this.className(classId);
    const dueDate = dto.dueDate ? this.parse(dto.dueDate, 'dueDate') : null;
    const twin = await this.db.feeItem.findFirst({ where: { academicYearId: year.id, classId, name }, select: { id: true } });
    if (twin) throw fail(409, { code: 'FEE_EXISTS', message: `${className} already has a fee called "${name}" this year.` });
    const row = await this.db.feeItem.create({
      data: { tenantId, academicYearId: year.id, classId, name, amount: dto.amount, dueDate },
      select: { id: true },
    });
    await this.audit.record({
      action: 'finance.fee.created',
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entity: 'fee_item',
      entityId: row.id,
      detail: { year: year.name, class: className, name, amount: dto.amount },
      ipAddress: ip,
    });
    return this.feeView(row.id);
  }

  async updateFee(actor: AuthContext, id: string, dto: UpdateFeeDto, ip: string | null): Promise<FeeView> {
    this.requireSchool();
    const before = await this.feeView(id);
    const name = dto.name !== undefined ? dto.name.trim().replace(/\s+/g, ' ') : before.name;
    const amount = dto.amount ?? before.amount;
    const problem = checkFeeItem({ name, amount });
    if (problem) throw fail(400, problem);
    const data: { name: string; amount: number; dueDate?: Date | null } = { name, amount };
    if (dto.dueDate !== undefined) data.dueDate = dto.dueDate ? this.parse(dto.dueDate, 'dueDate') : null;
    await this.db.feeItem.update({ where: { id }, data });
    await this.audit.record({
      action: 'finance.fee.changed',
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entity: 'fee_item',
      entityId: id,
      detail: { class: before.className, before: { name: before.name, amount: before.amount }, after: { name, amount } },
      ipAddress: ip,
    });
    return this.feeView(id);
  }

  async deleteFee(actor: AuthContext, id: string, ip: string | null): Promise<{ deleted: true }> {
    this.requireSchool();
    const before = await this.feeView(id);
    const awarded = await this.db.feeReduction.count({ where: { feeItemId: id } });
    if (awarded > 0) {
      throw fail(409, { code: 'FEE_HAS_AWARDS', message: `"${before.name}" carries scholarships or bursaries: revoke or move them first.` });
    }
    await this.db.feeItem.delete({ where: { id } });
    const policy = await this.db.siblingDiscount.findFirst({ where: { feeItemIds: { has: id } }, select: { id: true, feeItemIds: true } });
    if (policy) await this.db.siblingDiscount.update({ where: { id: policy.id }, data: { feeItemIds: policy.feeItemIds.filter((f: string) => f !== id) } });
    await this.audit.record({
      action: 'finance.fee.deleted',
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entity: 'fee_item',
      entityId: id,
      detail: { class: before.className, name: before.name, amount: before.amount },
      ipAddress: ip,
    });
    return { deleted: true };
  }

  // -------------------------------------------------------- balances

  /** Every enrolled student of the year (or of one section) with what they owe and paid. */
  async balances(query: BalancesQueryDto): Promise<{
    year: { id: string; name: string };
    totals: { students: number; due: number; paid: number; balance: number; overdue: number; paidUp: number; partial: number; unpaid: number };
    students: StudentBalance[];
  }> {
    this.requireSchool();
    const year = await this.findYear(query.yearId);
    const yearNet = await this.net.forYear(year.id);
    const enrollments = [...yearNet.students.values()].filter((e) => !query.sectionId || e.sectionId === query.sectionId);
    const [sections, students, payments] = await Promise.all([
      this.sectionInfo(),
      enrollments.length
        ? this.db.student.findMany({
            where: { id: { in: enrollments.map((e) => e.studentId) } },
            select: { id: true, firstName: true, lastName: true, matricule: true },
          })
        : Promise.resolve([]),
      enrollments.length
        ? this.db.payment.findMany({
            where: { academicYearId: year.id, studentId: { in: enrollments.map((e) => e.studentId) } },
            select: { studentId: true, amount: true, voidedAt: true },
          })
        : Promise.resolve([]),
    ]);
    const today = formatDay(todayOf());
    const studentById = new Map(students.map((s) => [s.id, s]));
    const paysOf = new Map<string, { amount: number; voided: boolean }[]>();
    for (const p of payments) paysOf.set(p.studentId, [...(paysOf.get(p.studentId) ?? []), { amount: p.amount, voided: p.voidedAt !== null }]);

    const lines: StudentBalance[] = [];
    for (const e of enrollments) {
      const s = studentById.get(e.studentId);
      const section = sections.get(e.sectionId);
      if (!s || !section) continue;
      const balance = balanceOf(netFees(e.lines), paysOf.get(s.id) ?? [], today);
      lines.push({
        student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule },
        section: { id: e.sectionId, label: section.label },
        gross: e.gross,
        reduced: e.reduced,
        ...balance,
      });
    }
    lines.sort(
      (a, b) =>
        a.section.label.localeCompare(b.section.label, undefined, { numeric: true }) ||
        a.student.fullName.localeCompare(b.student.fullName, undefined, { sensitivity: 'base' }),
    );
    const sum = (k: 'due' | 'paid' | 'balance' | 'overdue') => lines.reduce((t, l) => t + l[k], 0);
    return {
      year: { id: year.id, name: year.name },
      totals: {
        students: lines.length,
        due: sum('due'),
        paid: sum('paid'),
        balance: sum('balance'),
        overdue: sum('overdue'),
        paidUp: lines.filter((l) => l.status === 'paid').length,
        partial: lines.filter((l) => l.status === 'partial').length,
        unpaid: lines.filter((l) => l.status === 'unpaid').length,
      },
      students: lines,
    };
  }

  /** One student's fees, payments (voided ones too) and balance for the year. */
  async statement(studentId: string, yearId?: string): Promise<StatementView> {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const student = await this.findStudent(studentId);
    const section = await this.sectionOf(studentId, year.id);
    const net = section ? await this.net.forStudent(year.id, studentId, section.classId) : null;
    const payments = (await this.db.payment.findMany({
      where: { academicYearId: year.id, studentId },
      select: PAYMENT_SELECT,
    })) as PaymentRow[];
    payments.sort((a, b) => new Date(b.paidOn).getTime() - new Date(a.paidOn).getTime() || b.receiptNumber.localeCompare(a.receiptNumber));
    const views = await this.feeViews(year.id);
    const balance = balanceOf(net ? netFees(net.lines) : [], payments.map((p) => ({ amount: p.amount, voided: p.voidedAt !== null })), formatDay(todayOf()));
    return {
      year: { id: year.id, name: year.name },
      student,
      section: section ? { id: section.id, label: section.label } : null,
      fees: (net?.lines ?? []).map((l) => views.find((v) => v.id === l.feeItemId)!).filter(Boolean),
      lines: net?.lines ?? [],
      gross: net?.gross ?? 0,
      reduced: net?.reduced ?? 0,
      sibling: net?.sibling ? { rank: net.sibling.rank, size: net.sibling.size, percent: net.sibling.percent } : null,
      payments: payments.map(toPaymentView),
      ...balance,
    };
  }

  // -------------------------------------------------------- payments

  async pay(actor: AuthContext, dto: PaymentDto, ip: string | null): Promise<ReceiptView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const today = formatDay(todayOf());
    const paidOn = dto.paidOn ?? today;
    this.parse(paidOn, 'paidOn');
    if (paidOn > today) throw fail(400, { code: 'FUTURE_DAY', message: 'A payment cannot be dated in the future.' });
    const statement = await this.statement(dto.studentId, year.id);
    if (!statement.section) {
      throw fail(409, { code: 'NOT_ENROLLED', message: `${statement.student.fullName} is not in a class in ${year.name}.` });
    }
    const problem = checkPayment(dto.amount, statement.balance);
    if (problem) throw fail(problem.code === 'PAYMENT_INVALID' ? 400 : 409, problem);

    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const id = await this.recordReceived({
      tenantId,
      year,
      studentId: dto.studentId,
      studentName: statement.student.fullName,
      amount: dto.amount,
      method: dto.method,
      reference: dto.reference?.trim() || null,
      paidOn,
      recordedByUserId: actor.userId,
      recordedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown',
      ip,
    });
    return this.receipt(id);
  }

  /**
   * Writes a payment with the next receipt number and audits it. Used by the
   * desk (after its checks) and by Mobile Money once the operator confirms:
   * money received is recorded even if it is now more than the balance (the
   * statement then shows a credit).
   */
  async recordReceived(p: {
    tenantId: string;
    year: { id: string; startDate: Date | string };
    studentId: string;
    studentName: string;
    amount: number;
    method: PaymentMethod;
    reference: string | null;
    paidOn: string;
    recordedByUserId: string;
    recordedByName: string;
    ip: string | null;
    detail?: Prisma.InputJsonObject;
  }): Promise<string> {
    const receiptYear = new Date(p.year.startDate).getUTCFullYear();
    // Every receipt of the school: nextSequence keeps those of this year's series.
    const issued = await this.db.payment.findMany({ select: { receiptNumber: true } });
    const number = receiptNumber(receiptYear, nextSequence(issued.map((x) => x.receiptNumber), receiptYear));
    const row = await this.db.payment.create({
      data: {
        tenantId: p.tenantId,
        academicYearId: p.year.id,
        studentId: p.studentId,
        amount: p.amount,
        method: p.method,
        reference: p.reference,
        receiptNumber: number,
        paidOn: parseDay(p.paidOn)!,
        recordedByUserId: p.recordedByUserId,
        recordedByName: p.recordedByName,
      },
      select: { id: true },
    });
    await this.audit.record({
      action: 'finance.payment.recorded',
      tenantId: p.tenantId,
      actorUserId: p.recordedByUserId,
      entity: 'payment',
      entityId: row.id,
      detail: { receipt: number, student: p.studentName, amount: p.amount, method: p.method, ...(p.detail ?? {}) },
      ipAddress: p.ip,
    });
    return row.id;
  }

  async receipt(paymentId: string): Promise<ReceiptView> {
    this.requireSchool();
    const p = (await this.db.payment.findFirst({ where: { id: paymentId }, select: PAYMENT_SELECT })) as PaymentRow | null;
    if (!p) throw fail(404, { code: 'PAYMENT_NOT_FOUND', message: 'This payment does not exist in your school.' });
    const statement = await this.statement(p.studentId, p.academicYearId);
    const { year, student, section, due, paid, balance, overdue, credit, status } = statement;
    return {
      school: { name: currentTenant()?.name ?? '' },
      year,
      payment: toPaymentView(p),
      student,
      section,
      balance: { due, paid, balance, overdue, credit, status },
      verification: { code: this.receiptCode(p), school: currentTenant()?.slug ?? '' },
    };
  }

  /**
   * The public receipt check (FR-FN-02): a receipt number with its
   * verification code gives the amount, date and student as recorded, and
   * whether the payment was voided. A wrong code tells nothing.
   */
  async checkReceipt(number: string, code: string): Promise<ReceiptCheck> {
    const tenantId = this.requireSchool();
    if (!(await this.modules.isActive(tenantId, 'finance'))) return { valid: false };
    const p = (await this.db.payment.findFirst({ where: { receiptNumber: number.trim().toUpperCase() }, select: PAYMENT_SELECT })) as PaymentRow | null;
    if (!p || !sameCode(code, this.receiptCode(p))) return { valid: false };
    const student = await this.db.student.findFirst({ where: { id: p.studentId }, select: { firstName: true, lastName: true, matricule: true } });
    return {
      valid: true,
      school: currentTenant()?.name ?? '',
      receiptNumber: p.receiptNumber,
      amount: p.amount,
      paidOn: formatDay(p.paidOn),
      method: p.method,
      student: student ? `${student.lastName} ${student.firstName} (${student.matricule})` : '',
      status: p.voidedAt ? 'voided' : 'valid',
      voidedOn: p.voidedAt ? formatDay(p.voidedAt) : null,
    };
  }

  /** Binds the school, number, amount, date and student: change any of them and the code no longer matches. */
  private receiptCode(p: PaymentRow): string {
    return verificationCode(this.keys.key('receipt'), [currentTenantId() ?? '', p.receiptNumber, p.amount, formatDay(p.paidOn), p.studentId]);
  }

  /** Voids a payment (it stays on record, no longer counted). The reason is kept, and audited. */
  async voidPayment(actor: AuthContext, paymentId: string, reason: string, ip: string | null): Promise<ReceiptView> {
    this.requireSchool();
    const p = (await this.db.payment.findFirst({ where: { id: paymentId }, select: PAYMENT_SELECT })) as PaymentRow | null;
    if (!p) throw fail(404, { code: 'PAYMENT_NOT_FOUND', message: 'This payment does not exist in your school.' });
    if (p.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: `Receipt ${p.receiptNumber} is already voided.` });
    const why = reason.trim().replace(/\s+/g, ' ');
    if (why.length < 10) throw fail(400, { code: 'REASON_REQUIRED', message: 'Give the reason for voiding this payment (at least 10 characters).' });
    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    await this.db.payment.update({
      where: { id: p.id },
      data: { voidedAt: new Date(), voidedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown', voidReason: why },
    });
    await this.audit.record({
      action: 'finance.payment.voided',
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entity: 'payment',
      entityId: p.id,
      detail: { receipt: p.receiptNumber, amount: p.amount, method: p.method, reason: why },
      ipAddress: ip,
    });
    return this.receipt(p.id);
  }

  /** Money received between two days (default: today), by method and day, with each payment (cashier report). */
  async collections(from?: string, to?: string): Promise<{ from: string; to: string; payments: (PaymentView & { student: string })[] } & Collections> {
    this.requireSchool();
    const today = formatDay(todayOf());
    const fromDay = from ?? to ?? today;
    const toDay = to ?? from ?? today;
    this.parse(fromDay, 'from');
    this.parse(toDay, 'to');
    if (fromDay > toDay) throw fail(400, { code: 'INVALID_PERIOD', message: 'The period starts after it ends.' });
    const rows = (await this.db.payment.findMany({
      where: { paidOn: { gte: parseDay(fromDay)!, lte: parseDay(toDay)! } },
      select: PAYMENT_SELECT,
    })) as PaymentRow[];
    const students = rows.length
      ? await this.db.student.findMany({
          where: { id: { in: [...new Set(rows.map((r) => r.studentId))] } },
          select: { id: true, firstName: true, lastName: true },
        })
      : [];
    const nameOf = new Map<string, string>(students.map((s) => [s.id, `${s.lastName} ${s.firstName}`]));
    const views = rows.map(toPaymentView);
    const totals = collections(views.map((v) => ({ amount: v.amount, method: v.method, paidOn: v.paidOn, voided: v.voided !== null })));
    return {
      from: fromDay,
      to: toDay,
      ...totals,
      payments: views
        .map((v, i) => ({ ...v, student: nameOf.get(rows[i].studentId) ?? '' }))
        .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.receiptNumber.localeCompare(a.receiptNumber)),
    };
  }

  // ----------------------------------------------------------- helpers

  private async feeInputs(yearId: string): Promise<FeeItemInput[]> {
    const rows = await this.db.feeItem.findMany({
      where: { academicYearId: yearId },
      select: { id: true, name: true, amount: true, dueDate: true, classId: true },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      amount: r.amount,
      dueDate: r.dueDate ? formatDay(new Date(r.dueDate)) : null,
      classId: r.classId,
    }));
  }

  private async feeViews(yearId: string): Promise<FeeView[]> {
    const [items, classes] = await Promise.all([
      this.feeInputs(yearId),
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
    ]);
    const classById = new Map(classes.map((c) => [c.id, c]));
    return items
      .map((i) => ({ ...i, className: i.classId ? (classById.get(i.classId)?.name ?? '?') : 'Every class' }))
      .sort(
        (a, b) =>
          (a.classId ? (classById.get(a.classId)?.level ?? 0) : -1) - (b.classId ? (classById.get(b.classId)?.level ?? 0) : -1) ||
          a.className.localeCompare(b.className, undefined, { numeric: true }) ||
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          a.name.localeCompare(b.name),
      );
  }

  private async feeView(id: string): Promise<FeeView> {
    const row = await this.db.feeItem.findFirst({ where: { id }, select: { id: true, academicYearId: true } });
    if (!row) throw fail(404, { code: 'FEE_NOT_FOUND', message: 'This fee does not exist in your school.' });
    return (await this.feeViews(row.academicYearId)).find((f) => f.id === id)!;
  }

  private async className(classId: string | null): Promise<string> {
    if (classId === null) return 'Every class';
    const c = await this.db.schoolClass.findFirst({ where: { id: classId }, select: { name: true } });
    if (!c) throw fail(404, { code: 'CLASS_NOT_FOUND', message: 'This class does not exist in your school.' });
    return c.name;
  }

  /** sectionId -> its class and label ("Form 1 A"). */
  private async sectionInfo(): Promise<Map<string, { id: string; classId: string; label: string }>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    const labels = new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
    return new Map(sections.map((s) => [s.id, { id: s.id, classId: s.classId, label: labels.get(s.id) ?? s.name }]));
  }

  /** The student's section in the year: the active enrollment, else the latest one. */
  private async sectionOf(studentId: string, yearId: string): Promise<{ id: string; classId: string; label: string } | null> {
    const rows = await this.db.enrollment.findMany({
      where: { academicYearId: yearId, studentId },
      select: { sectionId: true, status: true, enrolledOn: true },
    });
    const pick =
      rows.find((r) => r.status === 'active') ??
      [...rows].sort((a, b) => new Date(b.enrolledOn).getTime() - new Date(a.enrolledOn).getTime())[0];
    if (!pick) return null;
    return (await this.sectionInfo()).get(pick.sectionId) ?? null;
  }

  private async findStudent(id: string): Promise<{ id: string; fullName: string; matricule: string }> {
    const s = await this.db.student.findFirst({ where: { id }, select: { id: true, firstName: true, lastName: true, matricule: true } });
    if (!s) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    return { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule };
  }

  /** The given academic year, or the current one. */
  /** The year asked for, or the current one; 404 when missing. */
  async findYear(yearId?: string): Promise<Year> {
    const row = yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true, startDate: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true } });
    if (!row) {
      throw yearId
        ? fail(404, { code: 'YEAR_NOT_FOUND', message: 'This academic year does not exist in your school.' })
        : fail(400, { code: 'YEAR_REQUIRED', message: 'There is no current academic year. Choose a year.' });
    }
    return row;
  }

  private parse(text: string, field: string): Date {
    const date = parseDay(text);
    if (!date) throw fail(400, { code: 'INVALID_DAY', message: `${field} is not a real date.` });
    return date;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
