import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, type Problem } from '../academic/academic-rules';
import { csvCell } from '../syllabus/syllabus-rules';
import type { ScaleDto, SettingsDto, StaffPayDto } from './dto/payroll.dto';
import {
  checkAllowances,
  checkDeductions,
  checkScale,
  computePayslip,
  EXAMPLE_DEDUCTIONS,
  isMonth,
  unpaidDaysOf,
  workingDaysOf,
  type Allowance,
  type DeductionKind,
  type DeductionRule,
} from './payroll-rules';

export const PAYROLL_SETUP = 'payroll.setup.manage';
export const PAYROLL_RUN = 'payroll.run.manage';
export const PAYROLL_APPROVE = 'payroll.run.approve';
export const PAYROLL_REPORT = 'payroll.report.view';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

export interface ScaleRow {
  id: string;
  code: string;
  name: string;
  basicSalary: number;
}

interface StaffRow {
  id: string;
  staffNumber: string;
  firstName: string;
  lastName: string;
  position: string;
  status: string;
  userId: string | null;
}

interface PayRow {
  id: string;
  staffMemberId: string;
  salaryScaleId: string;
  allowances: unknown;
}

interface RunRow {
  id: string;
  month: string;
  status: string;
  computedById?: string | null;
  computedByName?: string | null;
  workingDays: number;
  deductions: unknown;
  gross: number;
  totalDeductions: number;
  net: number;
  createdByName: string;
  computedAt: Date;
  approvedByName: string | null;
  approvedAt: Date | null;
  cancelledByName: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

interface SlipRow {
  id: string;
  payrollRunId: string;
  staffMemberId: string;
  number: string;
  staffNumber: string;
  staffName: string;
  position: string;
  scaleCode: string;
  scaleName: string;
  basic: number;
  allowances: unknown;
  allowancesTotal: number;
  unpaidDays: number;
  absenceDeduction: number;
  gross: number;
  deductions: unknown;
  totalDeductions: number;
  net: number;
}

const SCALE_SELECT = { id: true, code: true, name: true, basicSalary: true } as const;
const STAFF_SELECT = { id: true, staffNumber: true, firstName: true, lastName: true, position: true, status: true, userId: true } as const;
const PAY_SELECT = { id: true, staffMemberId: true, salaryScaleId: true, allowances: true } as const;
const RUN_SELECT = {
  id: true,
  month: true,
  status: true,
  workingDays: true,
  deductions: true,
  gross: true,
  totalDeductions: true,
  net: true,
  createdByName: true,
  computedById: true,
  computedByName: true,
  computedAt: true,
  approvedByName: true,
  approvedAt: true,
  cancelledByName: true,
  cancelledAt: true,
  cancelReason: true,
} as const;
const SLIP_SELECT = {
  id: true,
  payrollRunId: true,
  staffMemberId: true,
  number: true,
  staffNumber: true,
  staffName: true,
  position: true,
  scaleCode: true,
  scaleName: true,
  basic: true,
  allowances: true,
  allowancesTotal: true,
  unpaidDays: true,
  absenceDeduction: true,
  gross: true,
  deductions: true,
  totalDeductions: true,
  net: true,
} as const;

export interface ScaleView extends ScaleRow {
  staff: number;
}

export interface StaffPayView {
  staffMember: { id: string; staffNumber: string; name: string; position: string };
  pay: { salaryScaleId: string; scaleCode: string; basicSalary: number; allowances: Allowance[]; allowancesTotal: number } | null;
}

export interface RunView {
  id: string;
  month: string;
  status: 'draft' | 'approved' | 'cancelled';
  workingDays: number;
  staff: number;
  gross: number;
  totalDeductions: number;
  net: number;
  computedBy: string;
  computedAt: string;
  approved: { by: string | null; at: string } | null;
  cancelled: { by: string | null; at: string; reason: string | null } | null;
}

export interface PayslipView {
  id: string;
  number: string;
  month: string;
  runStatus: string;
  school: string;
  staffMember: { id: string; staffNumber: string; name: string; position: string };
  scale: { code: string; name: string };
  basic: number;
  allowances: Allowance[];
  allowancesTotal: number;
  workingDays: number;
  unpaidDays: number;
  absenceDeduction: number;
  gross: number;
  deductions: { code: string; name: string; amount: number }[];
  totalDeductions: number;
  net: number;
}

/**
 * Payroll and deductions (module "payroll", SRS FR-HR-03).
 * Whoever sets up pay (payroll.setup.manage) keeps the salary scales, each
 * staff member's scale and allowances, and the school's deductions. The
 * payroll of a month is computed as a draft (payroll.run.manage): one
 * payslip per active staff member with pay set up, less the working days
 * of approved unpaid leave (and, if the school says so, the days marked
 * absent in staff attendance). It can be recomputed until someone with
 * payroll.run.approve approves it; then it is locked. An approved payroll
 * is never deleted: it is cancelled, with the reason. Staff see their own
 * payslips of approved payrolls; payroll.report.view sees them all.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // -------------------------------------------------------------- setup

  /** Scales, staff pay and deductions, with the example deductions to start from. */
  async setup() {
    this.requireSchool();
    const [scales, staff, pays, settings] = await Promise.all([this.scales(), this.activeStaff(), this.pays(), this.settings()]);
    const scaleById = new Map(scales.map((s) => [s.id, s]));
    const payByStaff = new Map(pays.map((p) => [p.staffMemberId, p]));
    return {
      scales: scales.map((s): ScaleView => ({ ...s, staff: pays.filter((p) => p.salaryScaleId === s.id).length })).sort((a, b) => a.code.localeCompare(b.code)),
      staff: staff.map((m): StaffPayView => {
        const pay = payByStaff.get(m.id);
        const scale = pay ? scaleById.get(pay.salaryScaleId) : undefined;
        const allowances = pay ? allowancesOf(pay.allowances) : [];
        return {
          staffMember: staffOf(m),
          pay: pay && scale ? { salaryScaleId: scale.id, scaleCode: scale.code, basicSalary: scale.basicSalary, allowances, allowancesTotal: sum(allowances.map((a) => a.amount)) } : null,
        };
      }),
      deductions: settings.deductions,
      absencesUnpaid: settings.absencesUnpaid,
      fourEyes: settings.fourEyes,
      configured: settings.configured,
      example: EXAMPLE_DEDUCTIONS,
    };
  }

  /** Creates a scale, or changes the one with the same code. */
  async saveScale(actor: AuthContext, dto: ScaleDto, ip: string | null): Promise<ScaleRow> {
    const tenantId = this.requireSchool();
    const checked = checkScale(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    const existing = (await this.scales()).find((s) => s.code === checked.code);
    const row = (existing
      ? await this.db.salaryScale.update({ where: { id: existing.id }, data: { name: checked.name, basicSalary: checked.basicSalary }, select: SCALE_SELECT })
      : await this.db.salaryScale.create({ data: { tenantId, code: checked.code, name: checked.name, basicSalary: checked.basicSalary }, select: SCALE_SELECT })) as ScaleRow;
    await this.audit.record({
      action: existing ? 'payroll.scale.changed' : 'payroll.scale.created',
      tenantId,
      actorUserId: actor.userId,
      entity: 'salary_scale',
      entityId: row.id,
      detail: { code: row.code, name: row.name, basicSalary: row.basicSalary, before: existing ? existing.basicSalary : null },
      ipAddress: ip,
    });
    return { id: row.id, code: row.code, name: row.name, basicSalary: row.basicSalary };
  }

  /** Only a scale no staff member is on can be removed. */
  async removeScale(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const scale = (await this.scales()).find((s) => s.id === id);
    if (!scale) throw fail(404, { code: 'SCALE_NOT_FOUND', message: 'This salary scale does not exist in your school.' });
    const used = (await this.pays()).filter((p) => p.salaryScaleId === id).length;
    if (used > 0) throw fail(409, { code: 'SCALE_IN_USE', message: `${used} staff member${used === 1 ? ' is' : 's are'} on scale ${scale.code}; move them first.` });
    await this.db.salaryScale.deleteMany({ where: { id } });
    await this.audit.record({
      action: 'payroll.scale.removed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'salary_scale',
      entityId: id,
      detail: { code: scale.code, basicSalary: scale.basicSalary },
      ipAddress: ip,
    });
    return { removed: true };
  }

  /** Puts a staff member on a scale, with their monthly allowances. */
  async saveStaffPay(actor: AuthContext, staffMemberId: string, dto: StaffPayDto, ip: string | null): Promise<StaffPayView> {
    const tenantId = this.requireSchool();
    const member = (await this.db.staffMember.findFirst({ where: { id: staffMemberId }, select: STAFF_SELECT })) as StaffRow | null;
    if (!member) throw fail(404, { code: 'STAFF_NOT_FOUND', message: 'This staff member does not exist in your school.' });
    const scale = (await this.scales()).find((s) => s.id === dto.salaryScaleId);
    if (!scale) throw fail(404, { code: 'SCALE_NOT_FOUND', message: 'This salary scale does not exist in your school.' });
    const checked = checkAllowances(dto.allowances);
    if (!checked.ok) throw fail(400, checked.problem);
    const existing = (await this.db.staffPay.findFirst({ where: { staffMemberId }, select: PAY_SELECT })) as PayRow | null;
    if (existing) {
      await this.db.staffPay.update({ where: { id: existing.id }, data: { salaryScaleId: scale.id, allowances: json(checked.allowances) } });
    } else {
      await this.db.staffPay.create({ data: { tenantId, staffMemberId, salaryScaleId: scale.id, allowances: json(checked.allowances) } });
    }
    const total = sum(checked.allowances.map((a) => a.amount));
    await this.audit.record({
      action: 'payroll.staff_pay.set',
      tenantId,
      actorUserId: actor.userId,
      entity: 'staff_member',
      entityId: member.id,
      detail: { staffNumber: member.staffNumber, scale: scale.code, basicSalary: scale.basicSalary, allowances: total },
      ipAddress: ip,
    });
    return {
      staffMember: staffOf(member),
      pay: { salaryScaleId: scale.id, scaleCode: scale.code, basicSalary: scale.basicSalary, allowances: checked.allowances, allowancesTotal: total },
    };
  }

  /** Sets the school's deductions (in the order they are computed). */
  async saveSettings(actor: AuthContext, dto: SettingsDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const rules: DeductionRule[] = dto.deductions.map((d) => ({
      code: d.code.trim().toUpperCase(),
      name: d.name.trim().replace(/\s+/g, ' '),
      kind: d.kind as DeductionKind,
      base: d.base === 'gross' || d.base === 'basic' ? d.base : d.base.trim().toUpperCase(),
      rate: d.kind === 'percent' ? (d.rate ?? null) : null,
      amount: d.kind === 'fixed' ? (d.amount ?? null) : null,
      cap: d.kind === 'fixed' ? null : (d.cap ?? null),
      brackets: d.kind === 'brackets' ? (d.brackets ?? []).map((b) => ({ upTo: b.upTo ?? null, rate: b.rate })) : null,
    }));
    const problem = checkDeductions(rules);
    if (problem) throw fail(400, problem);
    const existing = (await this.db.payrollSetting.findFirst({ select: { id: true, fourEyes: true } })) as { id: string; fourEyes?: boolean } | null;
    // Left out: the four-eyes rule stays as it was.
    const fourEyes = dto.fourEyes ?? existing?.fourEyes === true;
    if (existing) {
      await this.db.payrollSetting.update({ where: { id: existing.id }, data: { deductions: json(rules), absencesUnpaid: dto.absencesUnpaid, fourEyes } });
    } else {
      await this.db.payrollSetting.create({ data: { tenantId, deductions: json(rules), absencesUnpaid: dto.absencesUnpaid, fourEyes } });
    }
    await this.audit.record({
      action: 'payroll.deductions.changed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_setting',
      entityId: existing?.id ?? null,
      detail: { deductions: rules.map((r) => r.code).join(', '), absencesUnpaid: dto.absencesUnpaid, fourEyes, fourEyesBefore: existing?.fourEyes === true },
      ipAddress: ip,
    });
    return { deductions: rules, absencesUnpaid: dto.absencesUnpaid, fourEyes, configured: true };
  }

  // --------------------------------------------------------------- runs

  async runs(): Promise<RunView[]> {
    this.requireSchool();
    const [runs, slips] = await Promise.all([this.db.payrollRun.findMany({ select: RUN_SELECT }) as Promise<RunRow[]>, this.slipCounts()]);
    return runs.map((r) => runView(r, slips.get(r.id) ?? 0)).sort((a, b) => b.month.localeCompare(a.month) || statusOrder(a.status) - statusOrder(b.status));
  }

  /** A payroll with its payslips, and the active staff it leaves out. */
  async run(id: string) {
    this.requireSchool();
    const run = await this.findRun(id);
    const slips = await this.slipsOf(run.id);
    const missing = run.status === 'draft' ? (await this.unpaidStaff()).map(staffOf) : [];
    return { run: runView(run, slips.length), payslips: slips.map((s) => this.slipView(s, run)), missing };
  }

  /** Computes the payroll of a month as a draft. */
  async create(actor: AuthContext, month: string, ip: string | null) {
    const tenantId = this.requireSchool();
    if (!isMonth(month)) throw fail(400, { code: 'MONTH_INVALID', message: 'Choose a month (YYYY-MM).' });
    const live = ((await this.db.payrollRun.findMany({ where: { month }, select: RUN_SELECT })) as RunRow[]).find((r) => r.status !== 'cancelled');
    if (live) {
      throw fail(409, { code: 'RUN_EXISTS', message: `The payroll of ${monthName(month)} already exists (${live.status === 'draft' ? 'draft' : 'approved'}).`, runId: live.id });
    }
    const settings = await this.settings();
    if (!settings.configured) throw fail(409, { code: 'DEDUCTIONS_NOT_SET', message: 'Set the deductions of your school before computing a payroll.' });
    const name = (await this.userName(actor.userId)) ?? 'Unknown';
    const run = (await this.db.payrollRun.create({
      data: {
        tenantId,
        month,
        status: 'draft',
        workingDays: workingDaysOf(month).length,
        deductions: json(settings.deductions),
        gross: 0,
        totalDeductions: 0,
        net: 0,
        createdByName: name,
        computedById: actor.userId,
        computedByName: name,
        computedAt: new Date(),
      },
      select: RUN_SELECT,
    })) as RunRow;
    const computed = await this.compute(tenantId, run, settings.deductions, settings.absencesUnpaid);
    await this.audit.record({
      action: 'payroll.run.computed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_run',
      entityId: run.id,
      detail: { month, staff: computed.slips, gross: computed.gross, net: computed.net },
      ipAddress: ip,
    });
    return this.run(run.id);
  }

  /** Computes a draft again, with today's scales, allowances, deductions and absences. */
  async recompute(actor: AuthContext, id: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const run = await this.findRun(id);
    if (run.status !== 'draft') throw fail(409, { code: 'RUN_LOCKED', message: `The payroll of ${monthName(run.month)} is ${run.status}; it can no longer change.` });
    const settings = await this.settings();
    await this.db.payslip.deleteMany({ where: { payrollRunId: run.id } });
    await this.db.payrollRun.update({ where: { id: run.id }, data: { computedById: actor.userId, computedByName: (await this.userName(actor.userId)) ?? 'Unknown' } });
    const computed = await this.compute(tenantId, run, settings.deductions, settings.absencesUnpaid);
    await this.audit.record({
      action: 'payroll.run.recomputed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_run',
      entityId: run.id,
      detail: { month: run.month, staff: computed.slips, gross: computed.gross, net: computed.net, before: run.net },
      ipAddress: ip,
    });
    return this.run(run.id);
  }

  /** A draft can be thrown away; an approved payroll is cancelled instead. */
  async discard(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const run = await this.findRun(id);
    if (run.status !== 'draft') throw fail(409, { code: 'RUN_LOCKED', message: `The payroll of ${monthName(run.month)} is ${run.status}; cancel it instead.` });
    await this.db.payslip.deleteMany({ where: { payrollRunId: run.id } });
    await this.db.payrollRun.deleteMany({ where: { id: run.id } });
    await this.audit.record({
      action: 'payroll.run.discarded',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_run',
      entityId: run.id,
      detail: { month: run.month, net: run.net },
      ipAddress: ip,
    });
    return { removed: true };
  }

  /** Approves a draft: it is locked and staff can see their payslips. */
  async approve(actor: AuthContext, id: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const run = await this.findRun(id);
    if (run.status !== 'draft') throw fail(409, { code: 'RUN_LOCKED', message: `The payroll of ${monthName(run.month)} is already ${run.status}.` });
    const slips = await this.slipsOf(run.id);
    if (slips.length === 0) throw fail(409, { code: 'RUN_EMPTY', message: 'This payroll has no payslip: set up the pay of your staff, then compute it again.' });
    // Four-eyes rule (when the school turns it on): the person who computed it cannot approve it.
    const settings = await this.settings();
    if (settings.fourEyes && run.computedById === actor.userId) {
      throw fail(409, {
        code: 'FOUR_EYES',
        message: `You computed the payroll of ${monthName(run.month)}: someone else with the right to approve payrolls must approve it.`,
      });
    }
    const name = await this.userName(actor.userId);
    await this.db.payrollRun.update({ where: { id: run.id }, data: { status: 'approved', approvedByName: name, approvedAt: new Date() } });
    await this.audit.record({
      action: 'payroll.run.approved',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_run',
      entityId: run.id,
      detail: { month: run.month, staff: slips.length, gross: run.gross, deductions: run.totalDeductions, net: run.net },
      ipAddress: ip,
    });
    return this.run(run.id);
  }

  /** Cancels an approved payroll, with the reason; the month can then be computed again. */
  async cancel(actor: AuthContext, id: string, reasonText: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const run = await this.findRun(id);
    if (run.status === 'cancelled') throw fail(409, { code: 'ALREADY_CANCELLED', message: `This payroll of ${monthName(run.month)} is already cancelled.` });
    if (run.status === 'draft') throw fail(409, { code: 'RUN_IS_DRAFT', message: 'A draft is not cancelled: discard it.' });
    const reason = reasonText.trim();
    if (reason.length < 5) throw fail(400, { code: 'REASON_REQUIRED', message: 'Say why the payroll is cancelled.' });
    const name = await this.userName(actor.userId);
    await this.db.payrollRun.update({ where: { id: run.id }, data: { status: 'cancelled', cancelledByName: name, cancelledAt: new Date(), cancelReason: reason } });
    await this.audit.record({
      action: 'payroll.run.cancelled',
      tenantId,
      actorUserId: actor.userId,
      entity: 'payroll_run',
      entityId: run.id,
      detail: { month: run.month, net: run.net, reason },
      ipAddress: ip,
    });
    return this.run(run.id);
  }

  /** The payroll register as a CSV file (one row per payslip). */
  async runCsv(id: string): Promise<{ filename: string; body: string }> {
    const { run, payslips } = await this.run(id);
    const codes = [...new Map(payslips.flatMap((p) => p.deductions.map((d) => [d.code, d.name] as const))).entries()];
    const head = ['Payslip', 'Staff number', 'Name', 'Position', 'Scale', 'Basic', 'Allowances', 'Unpaid days', 'Absence deduction', 'Gross', ...codes.map(([, n]) => n), 'Total deductions', 'Net pay'];
    const rows = payslips.map((p) =>
      [
        p.number,
        p.staffMember.staffNumber,
        p.staffMember.name,
        p.staffMember.position,
        p.scale.code,
        p.basic,
        p.allowancesTotal,
        p.unpaidDays,
        p.absenceDeduction,
        p.gross,
        ...codes.map(([c]) => p.deductions.find((d) => d.code === c)?.amount ?? 0),
        p.totalDeductions,
        p.net,
      ]
        .map(csvCell)
        .join(','),
    );
    const total = ['Total', '', '', '', '', sum(payslips.map((p) => p.basic)), sum(payslips.map((p) => p.allowancesTotal)), '', sum(payslips.map((p) => p.absenceDeduction)), run.gross];
    const totals = [...total, ...codes.map(([c]) => sum(payslips.map((p) => p.deductions.find((d) => d.code === c)?.amount ?? 0))), run.totalDeductions, run.net];
    return {
      filename: `payroll-${run.month}${run.status === 'approved' ? '' : `-${run.status}`}.csv`,
      body: `\uFEFF${[head.map(csvCell).join(','), ...rows, totals.map(csvCell).join(',')].join('\r\n')}\r\n`,
    };
  }

  // ----------------------------------------------------------- payslips

  /** The signed-in staff member's payslips of approved payrolls, newest first. */
  async mine(actor: AuthContext) {
    this.requireSchool();
    const member = (await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: STAFF_SELECT })) as StaffRow | null;
    if (!member) return { staffMember: null, payslips: [] };
    const slips = (await this.db.payslip.findMany({ where: { staffMemberId: member.id }, select: SLIP_SELECT })) as SlipRow[];
    const runs = (await this.db.payrollRun.findMany({ where: { id: { in: [...new Set(slips.map((s) => s.payrollRunId))] } }, select: RUN_SELECT })) as RunRow[];
    const byId = new Map(runs.map((r) => [r.id, r]));
    const payslips = slips
      .filter((s) => byId.get(s.payrollRunId)?.status === 'approved')
      .map((s) => this.slipView(s, byId.get(s.payrollRunId)!))
      .sort((a, b) => b.month.localeCompare(a.month));
    return { staffMember: staffOf(member), payslips };
  }

  /** One payslip: its owner sees it once approved; payroll.report.view sees any. */
  async payslip(actor: AuthContext, id: string): Promise<PayslipView> {
    this.requireSchool();
    const slip = (await this.db.payslip.findFirst({ where: { id }, select: SLIP_SELECT })) as SlipRow | null;
    const notFound = fail(404, { code: 'PAYSLIP_NOT_FOUND', message: 'This payslip does not exist in your school.' });
    if (!slip) throw notFound;
    const run = await this.findRun(slip.payrollRunId);
    if (!(await this.auth.permissionsOf(actor.userId)).has(PAYROLL_REPORT)) {
      const member = (await this.db.staffMember.findFirst({ where: { id: slip.staffMemberId }, select: STAFF_SELECT })) as StaffRow | null;
      if (member?.userId !== actor.userId || run.status !== 'approved') throw notFound;
    }
    return this.slipView(slip, run);
  }

  // ------------------------------------------------------------ helpers

  private async compute(tenantId: string, run: RunRow, rules: DeductionRule[], absencesUnpaid: boolean) {
    const [scales, staff, pays] = await Promise.all([this.scales(), this.activeStaff(), this.pays()]);
    const scaleById = new Map(scales.map((s) => [s.id, s]));
    const payByStaff = new Map(pays.map((p) => [p.staffMemberId, p]));
    const days = workingDaysOf(run.month);
    const [first, last] = [days[0], days[days.length - 1]];
    const leave = (await this.db.leaveRequest.findMany({ where: { type: 'unpaid', status: 'approved' }, select: { staffMemberId: true, startDate: true, endDate: true } })) as {
      staffMemberId: string;
      startDate: Date;
      endDate: Date;
    }[];
    const absences = absencesUnpaid
      ? ((await this.db.staffAttendanceRecord.findMany({ where: { status: 'absent' }, select: { staffMemberId: true, date: true } })) as { staffMemberId: string; date: Date }[])
          .map((a) => ({ staffMemberId: a.staffMemberId, day: formatDay(a.date) }))
          .filter((a) => a.day >= first && a.day <= last)
      : [];
    const paid = staff.filter((m) => payByStaff.has(m.id) && scaleById.has(payByStaff.get(m.id)!.salaryScaleId)).sort((a, b) => a.staffNumber.localeCompare(b.staffNumber));
    const compact = run.month.replace('-', '');
    let gross = 0;
    let deductions = 0;
    let net = 0;
    for (const [i, m] of paid.entries()) {
      const pay = payByStaff.get(m.id)!;
      const scale = scaleById.get(pay.salaryScaleId)!;
      const unpaid = unpaidDaysOf(
        run.month,
        leave.filter((l) => l.staffMemberId === m.id).map((l) => ({ start: formatDay(l.startDate), end: formatDay(l.endDate) })),
        absences.filter((a) => a.staffMemberId === m.id).map((a) => a.day),
      );
      const slip = computePayslip({ basic: scale.basicSalary, allowances: allowancesOf(pay.allowances), unpaidDays: unpaid.length, workingDays: days.length }, rules);
      await this.db.payslip.create({
        data: {
          tenantId,
          payrollRunId: run.id,
          staffMemberId: m.id,
          number: `PS-${compact}-${String(i + 1).padStart(4, '0')}`,
          staffNumber: m.staffNumber,
          staffName: `${m.firstName} ${m.lastName}`,
          position: m.position,
          scaleCode: scale.code,
          scaleName: scale.name,
          basic: slip.basic,
          allowances: json(slip.allowances),
          allowancesTotal: slip.allowancesTotal,
          unpaidDays: slip.unpaidDays,
          absenceDeduction: slip.absenceDeduction,
          gross: slip.gross,
          deductions: json(slip.deductions),
          totalDeductions: slip.totalDeductions,
          net: slip.net,
        },
      });
      gross += slip.gross;
      deductions += slip.totalDeductions;
      net += slip.net;
    }
    await this.db.payrollRun.update({
      where: { id: run.id },
      data: { gross, totalDeductions: deductions, net, workingDays: days.length, deductions: json(rules), computedAt: new Date() },
    });
    return { slips: paid.length, gross, net };
  }

  private slipView(s: SlipRow, run: RunRow): PayslipView {
    return {
      id: s.id,
      number: s.number,
      month: run.month,
      runStatus: run.status,
      school: currentTenant()?.name ?? '',
      staffMember: { id: s.staffMemberId, staffNumber: s.staffNumber, name: s.staffName, position: s.position },
      scale: { code: s.scaleCode, name: s.scaleName },
      basic: s.basic,
      allowances: allowancesOf(s.allowances),
      allowancesTotal: s.allowancesTotal,
      workingDays: run.workingDays,
      unpaidDays: s.unpaidDays,
      absenceDeduction: s.absenceDeduction,
      gross: s.gross,
      deductions: Array.isArray(s.deductions) ? (s.deductions as PayslipView['deductions']) : [],
      totalDeductions: s.totalDeductions,
      net: s.net,
    };
  }

  private async settings(): Promise<{ deductions: DeductionRule[]; absencesUnpaid: boolean; fourEyes: boolean; configured: boolean }> {
    const row = (await this.db.payrollSetting.findFirst({ select: { deductions: true, absencesUnpaid: true, fourEyes: true } })) as {
      deductions: unknown;
      absencesUnpaid: boolean;
      fourEyes?: boolean;
    } | null;
    if (!row) return { deductions: [], absencesUnpaid: false, fourEyes: false, configured: false };
    return { deductions: Array.isArray(row.deductions) ? (row.deductions as DeductionRule[]) : [], absencesUnpaid: row.absencesUnpaid, fourEyes: row.fourEyes === true, configured: true };
  }

  private async scales(): Promise<ScaleRow[]> {
    return (await this.db.salaryScale.findMany({ select: SCALE_SELECT })) as ScaleRow[];
  }

  private async pays(): Promise<PayRow[]> {
    return (await this.db.staffPay.findMany({ select: PAY_SELECT })) as PayRow[];
  }

  private async activeStaff(): Promise<StaffRow[]> {
    const rows = (await this.db.staffMember.findMany({ where: { status: 'active' }, select: STAFF_SELECT })) as StaffRow[];
    return rows.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  }

  private async unpaidStaff(): Promise<StaffRow[]> {
    const [staff, pays] = await Promise.all([this.activeStaff(), this.pays()]);
    const set = new Set(pays.map((p) => p.staffMemberId));
    return staff.filter((m) => !set.has(m.id));
  }

  private async slipsOf(runId: string): Promise<SlipRow[]> {
    const rows = (await this.db.payslip.findMany({ where: { payrollRunId: runId }, select: SLIP_SELECT })) as SlipRow[];
    return rows.sort((a, b) => a.number.localeCompare(b.number));
  }

  private async slipCounts(): Promise<Map<string, number>> {
    const rows = (await this.db.payslip.findMany({ select: { payrollRunId: true } })) as { payrollRunId: string }[];
    const out = new Map<string, number>();
    for (const r of rows) out.set(r.payrollRunId, (out.get(r.payrollRunId) ?? 0) + 1);
    return out;
  }

  private async findRun(id: string): Promise<RunRow> {
    const row = (await this.db.payrollRun.findFirst({ where: { id }, select: RUN_SELECT })) as RunRow | null;
    if (!row) throw fail(404, { code: 'RUN_NOT_FOUND', message: 'This payroll does not exist in your school.' });
    return row;
  }

  private async userName(userId: string): Promise<string | null> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : null;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

function allowancesOf(v: unknown): Allowance[] {
  return Array.isArray(v) ? (v as Allowance[]).filter((a) => a && typeof a.name === 'string' && typeof a.amount === 'number') : [];
}

function staffOf(m: StaffRow) {
  return { id: m.id, staffNumber: m.staffNumber, name: `${m.firstName} ${m.lastName}`, position: m.position };
}

const statusOrder = (s: string) => (s === 'cancelled' ? 1 : 0);

function runView(r: RunRow, staff: number): RunView {
  return {
    id: r.id,
    month: r.month,
    status: r.status as RunView['status'],
    workingDays: r.workingDays,
    staff,
    gross: r.gross,
    totalDeductions: r.totalDeductions,
    net: r.net,
    computedBy: r.computedByName ?? r.createdByName,
    computedAt: r.computedAt.toISOString(),
    approved: r.approvedAt ? { by: r.approvedByName, at: r.approvedAt.toISOString() } : null,
    cancelled: r.cancelledAt ? { by: r.cancelledByName, at: r.cancelledAt.toISOString(), reason: r.cancelReason } : null,
  };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function monthName(month: string): string {
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}
