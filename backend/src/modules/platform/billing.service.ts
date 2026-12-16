import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import {
  checkBillingSettings,
  checkSettle,
  checkVoid,
  CURRENCY,
  CYCLE,
  cycleOf,
  dayOf,
  dueDate,
  invoiceNumber,
  invoiceSeq,
  isOverdue,
  maySuspend,
  monthlyPrice,
  nextSuspension,
  periodAmount,
  periodsDue,
  suspendingInvoices,
  suspendsOn,
} from './billing-rules';
import type { BillingSettingsDto, SettleInvoiceDto, VoidInvoiceDto } from './dto/billing.dto';
import { planName } from './platform-rules';
import { PlatformService } from './platform.service';

const isUniqueViolation = (err: unknown) => typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  plan: string | null;
  billingCycle: string | null;
  billingPrice: number | null;
  billedUntil: Date | null;
  suspendedReason: string | null;
  autoSuspend: boolean;
  autoSuspendPausedUntil: Date | null;
}

interface InvoiceRow {
  id: string;
  tenantId: string;
  number: string;
  plan: string;
  planName: string;
  cycle: string;
  periodStart: Date;
  periodEnd: Date;
  amount: number;
  status: string;
  dueOn: Date;
  paidOn: Date | null;
  paymentReference: string | null;
  voidReason: string | null;
  issuedByName: string;
  settledByName: string | null;
  createdAt: Date;
}

const TENANT_SELECT = {
  id: true,
  slug: true,
  name: true,
  status: true,
  plan: true,
  billingCycle: true,
  billingPrice: true,
  billedUntil: true,
  suspendedReason: true,
  autoSuspend: true,
  autoSuspendPausedUntil: true,
} as const;

interface Issued {
  id: string;
  tenantId: string;
  number: string;
  school: string;
  amount: number;
  periodStart: string;
}

/** What the run did. */
export interface BillingRun {
  issued: { number: string; school: string; amount: number; periodStart: string }[];
  /** schools on a custom plan with no price: nothing can be invoiced */
  noPrice: string[];
  /** schools another run was billing at the same moment */
  busy: string[];
  /** schools suspended by this run for an unpaid invoice */
  suspended: string[];
}

/**
 * Billing cycles (FR-PL-02): YESE invoices each school for its plan.
 *
 * `run` invoices every period that has started (see billing-rules.ts); it is
 * safe to run twice or from two servers at once: an invoice is unique per
 * school and period start, so a second run's transaction fails and is skipped
 * whole. The BillingScheduler calls it a few times a day; the Super Admin can
 * also run it by hand. An invoice is never deleted: it is paid with the
 * payment's reference or voided with a reason.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger('Billing');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly platform: PlatformService,
  ) {}

  // ------------------------------------------------------------------- run

  /** A run started by the Super Admin, under their name. */
  async runBy(actor: AuthContext, ip: string | null, today: Date) {
    return this.run(today, await this.nameOf(actor.userId), actor.userId, ip);
  }

  async run(today: Date, byName: string, actorUserId: string | null, ip: string | null): Promise<BillingRun> {
    const out: BillingRun = { issued: [], noPrice: [], busy: [], suspended: [] };
    const made: Issued[] = [];
    const tenants = (await this.prisma.tenant.findMany({ select: TENANT_SELECT, orderBy: { name: 'asc' } })) as TenantRow[];
    for (const t of tenants) {
      const cycle = cycleOf(t.billingCycle);
      if (periodsDue(t.billedUntil, today, cycle).length === 0) continue;
      const monthly = monthlyPrice(t.plan ?? 'standard', t.billingPrice);
      if (monthly === null) {
        out.noPrice.push(t.name);
        continue;
      }
      try {
        made.push(...(await this.billSchool(t, today, monthly, byName)));
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        out.busy.push(t.name);
      }
    }
    for (const i of made) {
      out.issued.push({ number: i.number, school: i.school, amount: i.amount, periodStart: i.periodStart });
      await this.audit.record({
        action: 'tenant.invoice.issued',
        tenantId: i.tenantId,
        actorUserId,
        entity: 'platform_invoice',
        entityId: i.id,
        detail: { number: i.number, amount: i.amount, periodStart: i.periodStart, automatic: actorUserId === null },
        ipAddress: ip,
      });
    }
    out.suspended = await this.suspendUnpaid(today);
    if (out.issued.length > 0 || out.noPrice.length > 0 || out.suspended.length > 0) {
      this.logger.log(`Billing run: ${out.issued.length} invoice(s) issued; no price: ${out.noPrice.join(', ') || 'none'}; suspended: ${out.suspended.join(', ') || 'none'}`);
    }
    return out;
  }

  /**
   * Suspends the schools with an invoice still unpaid SUSPEND_AFTER_DAYS
   * after its due date (FR-PL-02), unless exempted or within a pause after a
   * manual reactivation. Paying or voiding the invoice reactivates them.
   */
  private async suspendUnpaid(today: Date): Promise<string[]> {
    const open = (await this.prisma.platformInvoice.findMany({ where: { status: 'open' } })) as InvoiceRow[];
    const late = suspendingInvoices(open, today);
    if (late.length === 0) return [];
    const ids = new Set(late.map((i) => i.tenantId));
    const tenants = ((await this.prisma.tenant.findMany({ where: { id: { in: [...ids] } }, select: TENANT_SELECT })) as TenantRow[]).filter((t) => ids.has(t.id));
    const suspended: string[] = [];
    for (const t of tenants) {
      if (!maySuspend(t, today)) continue;
      const mine = late.filter((i) => i.tenantId === t.id);
      const done = await this.platform.changeStatus(t.id, 'suspended', {
        reason: 'overdue',
        actorUserId: null,
        ipAddress: null,
        detail: { invoices: mine.map((i) => i.number), owed: mine.reduce((sum, i) => sum + i.amount, 0) },
      });
      if (done) suspended.push(t.name);
    }
    return suspended;
  }

  /** After a payment or a void: a school suspended for non-payment with nothing left that suspends it is reactivated. */
  private async reactivateIfSettled(tenantId: string, today: Date) {
    const t = (await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: TENANT_SELECT })) as TenantRow | null;
    if (!t || t.status !== 'suspended' || t.suspendedReason !== 'overdue') return;
    const open = (await this.prisma.platformInvoice.findMany({ where: { tenantId, status: 'open' } })) as InvoiceRow[];
    if (suspendingInvoices(open, today).length > 0) return;
    await this.platform.changeStatus(tenantId, 'active', { reason: 'overdue', actorUserId: null, ipAddress: null, detail: { settled: true } });
  }

  /** One school's due periods in one transaction: invoices for those with something to pay, then billedUntil moves on. */
  private async billSchool(t: TenantRow, today: Date, monthly: number, byName: string) {
    const cycle = cycleOf(t.billingCycle);
    const plan = t.plan ?? 'standard';
    const periods = periodsDue(t.billedUntil, today, cycle);
    const amount = periodAmount(monthly, cycle);
    const year = dayOf(today).getUTCFullYear();
    return this.prisma.$transaction(async (tx) => {
      const made: Issued[] = [];
      // Nothing to pay (trial, price 0) or a suspended school: the periods pass without an invoice.
      if (amount > 0 && t.status === 'active') {
        const numbers = (await tx.platformInvoice.findMany({ where: { number: { startsWith: `YESE-${year}-` } }, select: { number: true } })) as { number: string }[];
        let seq = numbers.reduce((m, n) => Math.max(m, invoiceSeq(n.number)), 0);
        for (const p of periods) {
          seq += 1;
          const inv = (await tx.platformInvoice.create({
            data: {
              tenantId: t.id,
              number: invoiceNumber(year, seq),
              plan,
              planName: planName(plan),
              cycle,
              periodStart: p.start,
              periodEnd: p.end,
              amount,
              status: 'open',
              dueOn: dueDate(p.start),
              issuedByName: byName,
            },
            select: { id: true, number: true },
          })) as { id: string; number: string };
          made.push({ id: inv.id, tenantId: t.id, number: inv.number, school: t.name, amount, periodStart: isoDay(p.start)! });
        }
      }
      await tx.tenant.update({ where: { id: t.id }, data: { billedUntil: periods[periods.length - 1].end } });
      return made;
    });
  }

  // ----------------------------------------------------------- Super Admin

  /** Every school's billing settings and what it owes, with the platform's totals. */
  async overview(today: Date) {
    const tenants = (await this.prisma.tenant.findMany({ select: TENANT_SELECT, orderBy: { name: 'asc' } })) as TenantRow[];
    const invoices = (await this.prisma.platformInvoice.findMany({ where: { status: 'open' } })) as InvoiceRow[];
    const schools = tenants.map((t) => {
      const mine = invoices.filter((i) => i.tenantId === t.id);
      return { ...this.settingsView(t, mine), open: this.sum(mine), overdue: this.sum(mine.filter((i) => isOverdue(i, today))) };
    });
    const year = dayOf(today).getUTCFullYear();
    const paid = (await this.prisma.platformInvoice.findMany({ where: { status: 'paid', paidOn: { gte: new Date(Date.UTC(year, 0, 1)) } }, select: { amount: true } })) as { amount: number }[];
    return {
      currency: CURRENCY,
      totals: { open: this.sum(invoices), overdue: this.sum(invoices.filter((i) => isOverdue(i, today))), paidThisYear: paid.reduce((t, i) => t + i.amount, 0) },
      schools,
    };
  }

  async invoices(today: Date, status = 'all', tenantId?: string) {
    const where: Record<string, unknown> = {};
    if (tenantId) where.tenantId = tenantId;
    if (status === 'open' || status === 'paid' || status === 'void') where.status = status;
    if (status === 'overdue') Object.assign(where, { status: 'open', dueOn: { lt: dayOf(today) } });
    const rows = (await this.prisma.platformInvoice.findMany({ where, orderBy: [{ periodStart: 'desc' }, { number: 'desc' }], take: 300 })) as InvoiceRow[];
    const names = new Map(((await this.prisma.tenant.findMany({ select: { id: true, slug: true, name: true } })) as { id: string; slug: string; name: string }[]).map((t) => [t.id, t]));
    return rows
      .sort((a, b) => b.periodStart.getTime() - a.periodStart.getTime() || b.number.localeCompare(a.number))
      .map((i) => ({ ...this.invoiceView(i, today), school: names.get(i.tenantId) ?? null }));
  }

  async setSettings(actor: AuthContext, tenantId: string, dto: BillingSettingsDto, ip: string | null, today: Date) {
    const t = (await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: TENANT_SELECT })) as TenantRow | null;
    if (!t) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });
    const price = dto.price ?? null;
    const problem = checkBillingSettings(dto.cycle, price);
    if (problem) throw new BadRequestException(problem);
    const autoSuspend = dto.autoSuspend ?? t.autoSuspend;
    const after = (await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { billingCycle: dto.cycle, billingPrice: price, autoSuspend },
      select: TENANT_SELECT,
    })) as TenantRow;
    await this.audit.record({
      action: 'tenant.billing.changed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: { before: { cycle: cycleOf(t.billingCycle), price: t.billingPrice, autoSuspend: t.autoSuspend }, after: { cycle: dto.cycle, price, autoSuspend } },
      ipAddress: ip,
    });
    const open = (await this.prisma.platformInvoice.findMany({ where: { tenantId, status: 'open' } })) as InvoiceRow[];
    return { ...this.settingsView(after, open), open: this.sum(open), overdue: this.sum(open.filter((i) => isOverdue(i, today))) };
  }

  async settle(actor: AuthContext, id: string, dto: SettleInvoiceDto, ip: string | null, today: Date) {
    const inv = await this.invoice(id);
    const problem = checkSettle(inv.status, dto.reference);
    if (problem) throw (problem.code === 'INVOICE_NOT_OPEN' ? new ConflictException(problem) : new BadRequestException(problem));
    const paidOn = dto.paidOn ? new Date(`${dto.paidOn}T00:00:00Z`) : dayOf(today);
    if (Number.isNaN(paidOn.getTime()) || paidOn.getTime() > dayOf(today).getTime()) {
      throw new BadRequestException({ code: 'DATE_INVALID', message: 'The payment date cannot be in the future.' });
    }
    const by = await this.nameOf(actor.userId);
    const row = (await this.prisma.platformInvoice.update({
      where: { id },
      data: { status: 'paid', paidOn, paymentReference: dto.reference.trim(), settledByName: by },
    })) as InvoiceRow;
    await this.audit.record({
      action: 'tenant.invoice.paid',
      tenantId: inv.tenantId,
      actorUserId: actor.userId,
      entity: 'platform_invoice',
      entityId: id,
      detail: { number: inv.number, amount: inv.amount, reference: dto.reference.trim(), paidOn: isoDay(paidOn) },
      ipAddress: ip,
    });
    await this.reactivateIfSettled(inv.tenantId, today);
    return this.invoiceView(row, today);
  }

  async void(actor: AuthContext, id: string, dto: VoidInvoiceDto, ip: string | null, today: Date) {
    const inv = await this.invoice(id);
    const problem = checkVoid(inv.status, dto.reason);
    if (problem) throw (problem.code === 'REASON_REQUIRED' ? new BadRequestException(problem) : new ConflictException(problem));
    const by = await this.nameOf(actor.userId);
    const row = (await this.prisma.platformInvoice.update({ where: { id }, data: { status: 'void', voidReason: dto.reason.trim(), settledByName: by } })) as InvoiceRow;
    await this.audit.record({
      action: 'tenant.invoice.voided',
      tenantId: inv.tenantId,
      actorUserId: actor.userId,
      entity: 'platform_invoice',
      entityId: id,
      detail: { number: inv.number, amount: inv.amount, reason: dto.reason.trim() },
      ipAddress: ip,
    });
    await this.reactivateIfSettled(inv.tenantId, today);
    return this.invoiceView(row, today);
  }

  // ---------------------------------------------------------------- school

  /** The school's own subscription: plan, billing, invoices (newest first). */
  async mine(tenantId: string, today: Date) {
    const t = (await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: TENANT_SELECT })) as TenantRow | null;
    if (!t) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });
    const invoices = (await this.invoices(today, 'all', tenantId)).map(({ school: _school, ...i }) => i);
    const open = invoices.filter((i) => i.status === 'open');
    const openRows = (await this.prisma.platformInvoice.findMany({ where: { tenantId, status: 'open' } })) as InvoiceRow[];
    return {
      ...this.settingsView(t, openRows),
      currency: CURRENCY,
      open: { count: open.length, amount: open.reduce((s, i) => s + i.amount, 0) },
      overdue: { count: open.filter((i) => i.overdue).length, amount: open.filter((i) => i.overdue).reduce((s, i) => s + i.amount, 0) },
      invoices,
    };
  }

  // --------------------------------------------------------------- helpers

  private async invoice(id: string) {
    const inv = (await this.prisma.platformInvoice.findUnique({ where: { id } })) as InvoiceRow | null;
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'No such invoice.' });
    return inv;
  }

  private async nameOf(userId: string) {
    const me = (await this.prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    return me ? `${me.firstName} ${me.lastName}` : 'YESE';
  }

  private sum(rows: { amount: number }[]) {
    return { count: rows.length, amount: rows.reduce((t, i) => t + i.amount, 0) };
  }

  private settingsView(t: TenantRow, open: InvoiceRow[] = []) {
    const plan = t.plan ?? 'standard';
    const cycle = cycleOf(t.billingCycle);
    const monthly = monthlyPrice(plan, t.billingPrice);
    return {
      school: { id: t.id, slug: t.slug, name: t.name },
      status: t.status,
      plan,
      planName: planName(plan),
      cycle,
      cycleName: CYCLE[cycle].name,
      /** the school's own monthly price; null: the plan's */
      price: t.billingPrice ?? null,
      /** what it pays a month; null: custom plan with no price */
      monthly,
      periodAmount: monthly === null ? null : periodAmount(monthly, cycle),
      /** the next period starts (and is invoiced) on this day; null: on the next run */
      billedUntil: isoDay(t.billedUntil),
      /** suspended: manual (Super Admin) or overdue (unpaid invoice) */
      suspendedReason: t.status === 'suspended' ? (t.suspendedReason ?? 'manual') : null,
      autoSuspend: t.autoSuspend,
      autoSuspendPausedUntil: isoDay(t.autoSuspendPausedUntil),
      /** the day an unpaid invoice suspends the school (null: none open, or exempted) */
      suspendsOn: t.autoSuspend ? isoDay(nextSuspension(open)) : null,
    };
  }

  private invoiceView(i: InvoiceRow, today: Date) {
    const cycle = cycleOf(i.cycle);
    return {
      id: i.id,
      number: i.number,
      plan: i.plan,
      planName: i.planName,
      cycle,
      cycleName: CYCLE[cycle].name,
      periodStart: isoDay(i.periodStart)!,
      /** last day of the period */
      periodLast: isoDay(new Date(dayOf(i.periodEnd).getTime() - 86_400_000))!,
      amount: i.amount,
      currency: CURRENCY,
      status: i.status as 'open' | 'paid' | 'void',
      overdue: isOverdue(i, today),
      dueOn: isoDay(i.dueOn)!,
      /** from this day an unpaid invoice suspends the school */
      suspendsOn: i.status === 'open' ? isoDay(suspendsOn(i.dueOn)) : null,
      paidOn: isoDay(i.paidOn),
      paymentReference: i.paymentReference,
      voidReason: i.voidReason,
      issuedByName: i.issuedByName,
      settledByName: i.settledByName,
      createdAt: i.createdAt.toISOString(),
    };
  }
}
