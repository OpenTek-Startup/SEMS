import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import type { Prisma } from '../../generated/prisma/client';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, toSectionList, today as todayOf } from '../academic/academic-rules';
import type { Problem } from '../staff/staff-rules';
import type { GrantReductionDto, InvoicesQueryDto, SiblingPolicyDto } from './dto/reductions.dto';
import { FinanceService, type StatementView } from './finance.service';
import { NetFeesService } from './net-fees.service';
import { checkAward, checkSiblingPolicy, invoiceNumber, KIND_LABEL, nextInvoiceSequence, type ReductionKind } from './reductions-rules';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

type Year = { id: string; name: string; startDate: Date };

export interface ReductionView {
  id: string;
  student: { id: string; fullName: string; matricule: string };
  kind: ReductionKind;
  kindLabel: string;
  label: string;
  mode: 'percent' | 'fixed';
  value: number;
  feeItem: { id: string; name: string } | null;
  reason: string | null;
  grantedBy: string;
  grantedOn: string;
  /** francs it takes off this year, as things stand */
  amount: number;
  revoked: { at: string; by: string; reason: string } | null;
}

export interface InvoiceLine {
  name: string;
  dueDate: string | null;
  amount: number;
  reductions: { label: string; amount: number }[];
  net: number;
}

export interface InvoiceView {
  id: string;
  number: string;
  issuedOn: string;
  school: { name: string };
  year: { id: string; name: string };
  student: { id: string; fullName: string; matricule: string };
  section: string;
  lines: InvoiceLine[];
  gross: number;
  reduced: number;
  net: number;
  paid: number;
  balance: number;
  overdue: number;
  issuedBy: string;
  voided: { at: string; by: string; reason: string } | null;
  /** the balance today, which payments since the invoice may have lowered */
  balanceNow: number;
}

const R_SELECT = {
  id: true,
  academicYearId: true,
  studentId: true,
  kind: true,
  label: true,
  mode: true,
  value: true,
  feeItemId: true,
  reason: true,
  grantedByName: true,
  createdAt: true,
  revokedAt: true,
  revokedByName: true,
  revokeReason: true,
} as const;

type ReductionRow = {
  id: string;
  academicYearId: string;
  studentId: string;
  kind: string;
  label: string;
  mode: string;
  value: number;
  feeItemId: string | null;
  reason: string | null;
  grantedByName: string;
  createdAt: Date;
  revokedAt: Date | null;
  revokedByName: string | null;
  revokeReason: string | null;
};

const I_SELECT = {
  id: true,
  academicYearId: true,
  studentId: true,
  number: true,
  issuedOn: true,
  sectionLabel: true,
  lines: true,
  gross: true,
  reduced: true,
  net: true,
  paid: true,
  balance: true,
  overdue: true,
  issuedByName: true,
  voidedAt: true,
  voidedByName: true,
  voidReason: true,
} as const;

type InvoiceRow = {
  id: string;
  academicYearId: string;
  studentId: string;
  number: string;
  issuedOn: Date;
  sectionLabel: string;
  lines: unknown;
  gross: number;
  reduced: number;
  net: number;
  paid: number;
  balance: number;
  overdue: number;
  issuedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
};

/**
 * Scholarships, bursaries, the sibling discount and invoices (module
 * "finance", SRS FR-FN-01). Awards are granted per student and per year,
 * revoked with a reason, never deleted; the sibling discount is the
 * school's rule for the year; an invoice freezes what a family owed on the
 * day it was issued, numbered, and is voided rather than deleted. Every
 * balance in the system reads the same net fees (NetFeesService).
 */
@Injectable()
export class ReductionsService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly finance: FinanceService,
    private readonly netFees: NetFeesService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------- awards

  async list(q: { yearId?: string; studentId?: string; all?: string }): Promise<{ year: { id: string; name: string }; reductions: ReductionView[] }> {
    this.requireSchool();
    const year = await this.findYear(q.yearId);
    const rows = (await this.db.feeReduction.findMany({
      where: { academicYearId: year.id, ...(q.studentId ? { studentId: q.studentId } : {}), ...(q.all === 'true' ? {} : { revokedAt: null }) },
      select: R_SELECT,
    })) as ReductionRow[];
    return { year: { id: year.id, name: year.name }, reductions: await this.views(year.id, rows) };
  }

  async grant(actor: AuthContext, dto: GrantReductionDto, ip: string | null): Promise<ReductionView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const label = dto.label.trim().replace(/\s+/g, ' ');
    const reason = dto.reason?.trim().replace(/\s+/g, ' ') || null;
    const problem = checkAward({ label, mode: dto.mode, value: dto.value, reason });
    if (problem) throw fail(400, problem);
    const statement = await this.finance.statement(dto.studentId, year.id);
    if (!statement.section) throw fail(409, { code: 'NOT_ENROLLED', message: `${statement.student.fullName} is not in a class in ${year.name}.` });
    const feeItemId = dto.feeItemId ?? null;
    if (feeItemId && !statement.lines.some((l) => l.feeItemId === feeItemId)) {
      throw fail(400, { code: 'FEE_NOT_FOR_CLASS', message: `This fee is not one that ${statement.student.fullName}'s class pays in ${year.name}.` });
    }
    const by = await this.userName(actor.userId);
    const row = (await this.db.feeReduction.create({
      data: { tenantId, academicYearId: year.id, studentId: dto.studentId, kind: dto.kind, label, mode: dto.mode, value: dto.value, feeItemId, reason, grantedById: actor.userId, grantedByName: by },
      select: R_SELECT,
    })) as ReductionRow;
    await this.audit.record({
      action: 'finance.reduction.granted',
      tenantId,
      actorUserId: actor.userId,
      entity: 'fee_reduction',
      entityId: row.id,
      detail: { student: statement.student.fullName, kind: dto.kind, label, mode: dto.mode, value: dto.value, feeItemId, year: year.name },
      ipAddress: ip,
    });
    return (await this.views(year.id, [row]))[0];
  }

  /** The award stops counting from now on; it stays on record with who revoked it and why. */
  async revoke(actor: AuthContext, id: string, reason: string, ip: string | null): Promise<ReductionView> {
    const tenantId = this.requireSchool();
    const row = (await this.db.feeReduction.findFirst({ where: { id }, select: R_SELECT })) as ReductionRow | null;
    if (!row) throw fail(404, { code: 'REDUCTION_NOT_FOUND', message: 'This award does not exist in your school.' });
    if (row.revokedAt) throw fail(409, { code: 'ALREADY_REVOKED', message: 'This award is already revoked.' });
    const why = reason.trim().replace(/\s+/g, ' ');
    if (why.length < 10) throw fail(400, { code: 'REASON_REQUIRED', message: 'Give the reason for revoking this award (at least 10 characters).' });
    const by = await this.userName(actor.userId);
    await this.db.feeReduction.update({ where: { id }, data: { revokedAt: new Date(), revokedByName: by, revokeReason: why } });
    await this.audit.record({
      action: 'finance.reduction.revoked',
      tenantId,
      actorUserId: actor.userId,
      entity: 'fee_reduction',
      entityId: id,
      detail: { label: row.label, mode: row.mode, value: row.value, reason: why },
      ipAddress: ip,
    });
    const after = (await this.db.feeReduction.findFirst({ where: { id }, select: R_SELECT })) as ReductionRow;
    return (await this.views(row.academicYearId, [after]))[0];
  }

  // ---------------------------------------------------- sibling discount

  /** The year's sibling rule and every family of two or more enrolled children, with what each child gets. */
  async siblings(yearId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const net = await this.netFees.forYear(year.id);
    const withFamily = [...net.students.values()].filter((s) => s.sibling);
    const [students, sections] = await Promise.all([
      withFamily.length
        ? (this.db.student.findMany({ where: { id: { in: withFamily.map((s) => s.studentId) } }, select: { id: true, firstName: true, lastName: true, matricule: true, guardianName: true } }) as Promise<
            { id: string; firstName: string; lastName: string; matricule: string; guardianName: string | null }[]
          >)
        : Promise.resolve([]),
      this.sectionLabels(),
    ]);
    const byId = new Map(students.map((s) => [s.id, s]));
    const families = new Map<number, { family: number; guardian: string | null; members: unknown[] }>();
    for (const s of withFamily.sort((a, b) => a.sibling!.family - b.sibling!.family || a.sibling!.rank - b.sibling!.rank)) {
      const st = byId.get(s.studentId);
      if (!st) continue;
      const f = families.get(s.sibling!.family) ?? { family: s.sibling!.family, guardian: st.guardianName, members: [] };
      f.members.push({
        student: { id: st.id, fullName: `${st.lastName} ${st.firstName}`, matricule: st.matricule },
        section: sections.get(s.sectionId) ?? '',
        rank: s.sibling!.rank,
        percent: s.sibling!.percent,
        gross: s.gross,
        discount: s.lines.reduce((t, l) => t + l.reductions.filter((r) => r.source === 'sibling').reduce((u, r) => u + r.amount, 0), 0),
      });
      families.set(s.sibling!.family, f);
    }
    const fees = net.items.map((i) => ({ id: i.id, name: i.name, amount: i.amount, classId: i.classId }));
    return { year: { id: year.id, name: year.name }, policy: net.policy, fees, families: [...families.values()] };
  }

  async setSiblingPolicy(actor: AuthContext, dto: SiblingPolicyDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const problem = checkSiblingPolicy(dto);
    if (problem) throw fail(400, problem);
    const feeItemIds = [...new Set(dto.feeItemIds)];
    if (feeItemIds.length) {
      const found = await this.db.feeItem.count({ where: { academicYearId: year.id, id: { in: feeItemIds } } });
      if (found !== feeItemIds.length) throw fail(400, { code: 'FEE_NOT_FOUND', message: `Some of these fees are not fees of ${year.name}.` });
    }
    const by = await this.userName(actor.userId);
    const data = { secondPercent: dto.secondPercent, thirdPercent: dto.thirdPercent, feeItemIds, updatedByName: by };
    const existing = await this.db.siblingDiscount.findFirst({ where: { academicYearId: year.id }, select: { id: true, secondPercent: true, thirdPercent: true } });
    if (existing) await this.db.siblingDiscount.update({ where: { id: existing.id }, data });
    else await this.db.siblingDiscount.create({ data: { tenantId, academicYearId: year.id, ...data } });
    await this.audit.record({
      action: 'finance.sibling_discount.set',
      tenantId,
      actorUserId: actor.userId,
      entity: 'sibling_discount',
      entityId: year.id,
      detail: { year: year.name, before: existing ? { second: existing.secondPercent, third: existing.thirdPercent } : null, after: { second: dto.secondPercent, third: dto.thirdPercent }, feeItems: feeItemIds.length || 'all' },
      ipAddress: ip,
    });
    return this.siblings(year.id);
  }

  // ------------------------------------------------------------ invoices

  /** Issues an invoice for one student, or for every student of a class who still owes (or all of them). */
  async issue(actor: AuthContext, input: { yearId?: string; studentId?: string; sectionId?: string; includePaid?: boolean }, ip: string | null): Promise<{ issued: InvoiceView[] }> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(input.yearId);
    let statements: StatementView[];
    if (input.studentId) {
      const st = await this.finance.statement(input.studentId, year.id);
      if (!st.section) throw fail(409, { code: 'NOT_ENROLLED', message: `${st.student.fullName} is not in a class in ${year.name}.` });
      if (st.due === 0) throw fail(409, { code: 'NOTHING_DUE', message: `${st.student.fullName} has no fees for ${year.name}.` });
      statements = [st];
    } else {
      const { students } = await this.finance.balances({ yearId: year.id, sectionId: input.sectionId });
      if (students.length === 0) throw fail(404, { code: 'SECTION_EMPTY', message: 'Nobody is enrolled in this class.' });
      const chosen = students.filter((s) => s.due > 0 && (input.includePaid || s.balance > 0));
      statements = [];
      for (const s of chosen) statements.push(await this.finance.statement(s.student.id, year.id));
    }
    const by = await this.userName(actor.userId);
    const series = new Date(year.startDate).getUTCFullYear();
    const issued = (await this.db.invoice.findMany({ select: { number: true } })) as { number: string }[];
    let seq = nextInvoiceSequence(issued.map((i) => i.number), series);
    const today = todayOf();
    const out: InvoiceView[] = [];
    for (const st of statements) {
      const number = invoiceNumber(series, seq++);
      const lines: InvoiceLine[] = st.lines.map((l) => ({ name: l.name, dueDate: l.dueDate, amount: l.amount, reductions: l.reductions.map((r) => ({ label: r.label, amount: r.amount })), net: l.net }));
      const row = (await this.db.invoice.create({
        data: {
          tenantId,
          academicYearId: year.id,
          studentId: st.student.id,
          number,
          issuedOn: today,
          sectionLabel: st.section?.label ?? '',
          lines: lines as unknown as Prisma.InputJsonValue,
          gross: st.gross,
          reduced: st.reduced,
          net: st.due,
          paid: st.paid,
          balance: st.balance,
          overdue: st.overdue,
          issuedById: actor.userId,
          issuedByName: by,
        },
        select: I_SELECT,
      })) as InvoiceRow;
      out.push(this.invoiceView(row, year, st.student, st.balance));
    }
    if (out.length) {
      await this.audit.record({
        action: 'finance.invoice.issued',
        tenantId,
        actorUserId: actor.userId,
        entity: 'invoice',
        entityId: out.length === 1 ? out[0].id : (input.sectionId ?? null),
        detail: { year: year.name, count: out.length, numbers: out.length <= 5 ? out.map((i) => i.number) : [out[0].number, out[out.length - 1].number] },
        ipAddress: ip,
      });
    }
    return { issued: out };
  }

  async invoices(q: InvoicesQueryDto) {
    this.requireSchool();
    const year = await this.findYear(q.yearId);
    let studentIds: string[] | null = q.studentId ? [q.studentId] : null;
    if (q.sectionId) {
      const rows = (await this.db.enrollment.findMany({ where: { academicYearId: year.id, sectionId: q.sectionId }, select: { studentId: true } })) as { studentId: string }[];
      studentIds = rows.map((r) => r.studentId).filter((id) => !studentIds || studentIds.includes(id));
    }
    const rows = (await this.db.invoice.findMany({
      where: { academicYearId: year.id, ...(studentIds ? { studentId: { in: studentIds } } : {}) },
      select: I_SELECT,
    })) as InvoiceRow[];
    const students = await this.studentsById(rows.map((r) => r.studentId));
    return {
      year: { id: year.id, name: year.name },
      invoices: rows
        .sort((a, b) => b.number.localeCompare(a.number))
        .map((r) => ({
          id: r.id,
          number: r.number,
          issuedOn: formatDay(new Date(r.issuedOn)),
          student: students.get(r.studentId) ?? { id: r.studentId, fullName: '', matricule: '' },
          section: r.sectionLabel,
          net: r.net,
          balance: r.balance,
          issuedBy: r.issuedByName,
          voided: r.voidedAt !== null,
        })),
    };
  }

  async invoice(id: string): Promise<InvoiceView> {
    this.requireSchool();
    const row = (await this.db.invoice.findFirst({ where: { id }, select: I_SELECT })) as InvoiceRow | null;
    if (!row) throw fail(404, { code: 'INVOICE_NOT_FOUND', message: 'This invoice does not exist in your school.' });
    const year = (await this.db.academicYear.findFirst({ where: { id: row.academicYearId }, select: { id: true, name: true, startDate: true } })) as Year;
    const now = await this.finance.statement(row.studentId, row.academicYearId);
    return this.invoiceView(row, year, now.student, now.balance);
  }

  async voidInvoice(actor: AuthContext, id: string, reason: string, ip: string | null): Promise<InvoiceView> {
    const tenantId = this.requireSchool();
    const row = (await this.db.invoice.findFirst({ where: { id }, select: I_SELECT })) as InvoiceRow | null;
    if (!row) throw fail(404, { code: 'INVOICE_NOT_FOUND', message: 'This invoice does not exist in your school.' });
    if (row.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: `Invoice ${row.number} is already voided.` });
    const why = reason.trim().replace(/\s+/g, ' ');
    if (why.length < 10) throw fail(400, { code: 'REASON_REQUIRED', message: 'Give the reason for voiding this invoice (at least 10 characters).' });
    await this.db.invoice.update({ where: { id }, data: { voidedAt: new Date(), voidedByName: await this.userName(actor.userId), voidReason: why } });
    await this.audit.record({
      action: 'finance.invoice.voided',
      tenantId,
      actorUserId: actor.userId,
      entity: 'invoice',
      entityId: id,
      detail: { number: row.number, net: row.net, reason: why },
      ipAddress: ip,
    });
    return this.invoice(id);
  }

  // ------------------------------------------------------------- helpers

  private invoiceView(r: InvoiceRow, year: Year, student: { id: string; fullName: string; matricule: string }, balanceNow: number): InvoiceView {
    return {
      id: r.id,
      number: r.number,
      issuedOn: formatDay(new Date(r.issuedOn)),
      school: { name: currentTenant()?.name ?? '' },
      year: { id: year.id, name: year.name },
      student,
      section: r.sectionLabel,
      lines: (Array.isArray(r.lines) ? r.lines : []) as InvoiceLine[],
      gross: r.gross,
      reduced: r.reduced,
      net: r.net,
      paid: r.paid,
      balance: r.balance,
      overdue: r.overdue,
      issuedBy: r.issuedByName,
      voided: r.voidedAt ? { at: new Date(r.voidedAt).toISOString(), by: r.voidedByName ?? '', reason: r.voidReason ?? '' } : null,
      balanceNow,
    };
  }

  private async views(yearId: string, rows: ReductionRow[]): Promise<ReductionView[]> {
    if (rows.length === 0) return [];
    const [net, students, fees] = await Promise.all([
      this.netFees.forYear(yearId),
      this.studentsById(rows.map((r) => r.studentId)),
      this.db.feeItem.findMany({ where: { academicYearId: yearId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    ]);
    const feeName = new Map(fees.map((f) => [f.id, f.name]));
    return rows
      .map((r) => {
        const lines = net.students.get(r.studentId)?.lines ?? [];
        const amount = r.revokedAt ? 0 : lines.reduce((t, l) => t + l.reductions.filter((x) => x.source === r.id).reduce((u, x) => u + x.amount, 0), 0);
        return {
          id: r.id,
          student: students.get(r.studentId) ?? { id: r.studentId, fullName: '', matricule: '' },
          kind: r.kind as ReductionKind,
          kindLabel: KIND_LABEL[r.kind as ReductionKind] ?? r.kind,
          label: r.label,
          mode: r.mode as 'percent' | 'fixed',
          value: r.value,
          feeItem: r.feeItemId ? { id: r.feeItemId, name: feeName.get(r.feeItemId) ?? '' } : null,
          reason: r.reason,
          grantedBy: r.grantedByName,
          grantedOn: formatDay(new Date(r.createdAt)),
          amount,
          revoked: r.revokedAt ? { at: new Date(r.revokedAt).toISOString(), by: r.revokedByName ?? '', reason: r.revokeReason ?? '' } : null,
        };
      })
      .sort((a, b) => Number(a.revoked !== null) - Number(b.revoked !== null) || a.student.fullName.localeCompare(b.student.fullName) || a.label.localeCompare(b.label));
  }

  private async studentsById(ids: string[]): Promise<Map<string, { id: string; fullName: string; matricule: string }>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = (await this.db.student.findMany({ where: { id: { in: unique } }, select: { id: true, firstName: true, lastName: true, matricule: true } })) as {
      id: string;
      firstName: string;
      lastName: string;
      matricule: string;
    }[];
    return new Map(rows.map((s) => [s.id, { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule }]));
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private async userName(userId: string): Promise<string> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : 'Unknown';
  }

  private async findYear(yearId?: string): Promise<Year> {
    const row = (yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true, startDate: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true } })) as Year | null;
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

