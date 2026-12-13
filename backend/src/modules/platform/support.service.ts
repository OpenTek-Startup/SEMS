import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { hashToken, newRefreshToken } from '../../core/auth/auth-rules';
import type { AuthContext } from '../../core/auth/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreditMovementDto, SetPlanDto, StartSupportDto } from './dto/support.dto';
import { checkMovement, LOW_CREDIT } from '../notifications/credit-rules';
import { checkSupportRequest, PLANS, planName, resolvePlan, SUPPORT_TICKET_SECONDS, storageOf } from './platform-rules';

export interface SupportSessionView {
  id: string;
  school: { id: string; slug: string; name: string };
  as: { id: string; name: string };
  by: string;
  reason: string;
  readOnly: boolean;
  createdAt: string;
  startedAt: string | null;
  endsAt: string;
  endedAt: string | null;
  endedReason: string | null;
  /** waiting (ticket not used yet), active, ended */
  state: 'waiting' | 'active' | 'ended';
}

/**
 * Platform side of plans (FR-PL-02) and Super Admin support sessions
 * (FR-PL-03).
 *
 * Support: the Super Admin, signed in with a second factor, names the school
 * user to see YESE as, a reason the school will read, a length (5 to 60
 * minutes) and whether changes are allowed (read-only by default). The answer
 * is a one-time ticket, good for two minutes, that the browser redeems on the
 * school's address (POST /auth/support/redeem). Everything done in the session
 * is audited with the Super Admin as the impersonator; it can be ended from
 * either side.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ----------------------------------------------------------------- plans

  plans() {
    return PLANS;
  }

  /** Every school's plan, quota and students enrolled this year. */
  async usage() {
    const tenants = await this.prisma.tenant.findMany({ select: { id: true, slug: true, name: true, plan: true, studentQuota: true }, orderBy: { name: 'asc' } });
    const out = [];
    for (const t of tenants) out.push({ school: { id: t.id, slug: t.slug, name: t.name }, ...(await this.usageOf(t.id, t.plan ?? 'standard', t.studentQuota ?? null)) });
    return out;
  }

  async setPlan(actor: AuthContext, tenantId: string, dto: SetPlanDto, ip: string | null) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, slug: true, name: true, plan: true, studentQuota: true } });
    if (!tenant) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });
    const resolved = resolvePlan(dto.plan, dto.studentQuota);
    if (!resolved.ok) throw new BadRequestException(resolved.problem);
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { plan: resolved.plan, studentQuota: resolved.studentQuota } });
    await this.audit.record({
      action: 'tenant.plan.changed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: { before: { plan: tenant.plan ?? null, studentQuota: tenant.studentQuota ?? null }, after: { plan: resolved.plan, studentQuota: resolved.studentQuota } },
      ipAddress: ip,
    });
    const usage = await this.usageOf(tenantId, resolved.plan, resolved.studentQuota);
    return { school: { id: tenant.id, slug: tenant.slug, name: tenant.name }, ...usage };
  }

  private async usageOf(tenantId: string, plan: string, studentQuota: number | null) {
    const year = await this.prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true, name: true } });
    const enrolled = year ? await this.prisma.enrollment.count({ where: { tenantId, academicYearId: year.id, status: 'active' } }) : 0;
    const files = (await this.prisma.studentDocument.findMany({ where: { tenantId }, select: { sizeBytes: true } })) as { sizeBytes: number }[];
    const storageUsed = files.reduce((t, f) => t + f.sizeBytes, 0);
    return { plan, planName: planName(plan), studentQuota, enrolled, year: year ? year.name : null, storageUsed, storageQuota: storageOf(plan) };
  }

  // ------------------------------------------------- message credits (FR-PL-04)

  /** Every school's message credit balance. */
  async credits() {
    const tenants = (await this.prisma.tenant.findMany({ select: { id: true, slug: true, name: true, messageCredits: true }, orderBy: { name: 'asc' } })) as {
      id: string;
      slug: string;
      name: string;
      messageCredits: number | null;
    }[];
    return tenants.map((t) => ({ school: { id: t.id, slug: t.slug, name: t.name }, balance: t.messageCredits ?? 0, low: (t.messageCredits ?? 0) < LOW_CREDIT }));
  }

  /** A top-up (with the payment's reference) or an adjustment (with a reason), on the school's ledger and in its audit log. */
  async addCredits(actor: AuthContext, tenantId: string, dto: CreditMovementDto, ip: string | null) {
    const tenant = (await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, slug: true, name: true, messageCredits: true } })) as {
      id: string;
      slug: string;
      name: string;
      messageCredits: number | null;
    } | null;
    if (!tenant) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });
    const checked = checkMovement(dto, tenant.messageCredits ?? 0);
    if (!checked.ok) throw new BadRequestException(checked.problem);
    const m = checked.value;
    const me = (await this.prisma.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const after = (await this.prisma.tenant.update({ where: { id: tenantId }, data: { messageCredits: { increment: m.amount } }, select: { messageCredits: true } })) as { messageCredits: number };
    await this.prisma.creditMovement.create({
      data: { tenantId, kind: m.kind, amount: m.amount, balanceAfter: after.messageCredits, reference: m.reference, note: m.note, byName: me ? `${me.firstName} ${me.lastName}` : 'YESE' },
    });
    await this.audit.record({
      action: m.kind === 'top_up' ? 'tenant.credits.topped_up' : 'tenant.credits.adjusted',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: { amount: m.amount, balanceAfter: after.messageCredits, reference: m.reference, note: m.note },
      ipAddress: ip,
    });
    return { school: { id: tenant.id, slug: tenant.slug, name: tenant.name }, balance: after.messageCredits, low: after.messageCredits < LOW_CREDIT };
  }

  // --------------------------------------------------------------- support

  /** The people of a school the Super Admin may enter as (active, never another Super Admin). */
  async users(tenantId: string, search?: string) {
    await this.school(tenantId);
    const q = (search ?? '').trim().toLowerCase();
    const rows = await this.prisma.user.findMany({
      where: { tenantId, status: 'active', isSuperAdmin: false },
      select: { id: true, email: true, firstName: true, lastName: true, roles: { select: { role: { select: { name: true } } } } },
    });
    return rows
      .map((u) => ({ id: u.id, email: u.email, name: `${u.firstName} ${u.lastName}`, roles: (u.roles ?? []).map((r) => r.role?.name).filter(Boolean) }))
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 50);
  }

  async start(actor: AuthContext, tenantId: string, dto: StartSupportDto, ip: string | null) {
    const school = await this.school(tenantId);
    if (school.status !== 'active') throw new ConflictException({ code: 'SCHOOL_SUSPENDED', message: `${school.name} is suspended: reactivate it before entering it.` });
    const reason = dto.reason.trim().replace(/\s+/g, ' ');
    const problem = checkSupportRequest({ reason, minutes: dto.minutes });
    if (problem) throw new BadRequestException(problem);
    const me = await this.prisma.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, mfaEnabledAt: true } });
    if (!me?.mfaEnabledAt) {
      throw new ForbiddenException({ code: 'MFA_REQUIRED', message: 'Set up your second factor (Security) before entering a school.' });
    }
    const target = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true, tenantId: true, status: true, isSuperAdmin: true, firstName: true, lastName: true } });
    if (!target || target.tenantId !== tenantId || target.isSuperAdmin) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: `This person is not a user of ${school.name}.` });
    }
    if (target.status !== 'active') throw new ConflictException({ code: 'ACCOUNT_DISABLED', message: 'This account is disabled.' });

    const now = new Date();
    const ticket = newRefreshToken();
    const row = await this.prisma.supportSession.create({
      data: {
        tenantId,
        superAdminId: actor.userId,
        superAdminName: `${me.firstName} ${me.lastName}`,
        targetUserId: target.id,
        targetName: `${target.firstName} ${target.lastName}`,
        reason,
        readOnly: !dto.allowChanges,
        ticketHash: hashToken(ticket),
        ticketExpiresAt: new Date(now.getTime() + SUPPORT_TICKET_SECONDS * 1000),
        endsAt: new Date(now.getTime() + dto.minutes * 60 * 1000),
      },
      select: { id: true, endsAt: true, readOnly: true },
    });
    await this.audit.record({
      action: 'support.session.requested',
      tenantId,
      actorUserId: actor.userId,
      impersonatorId: actor.userId,
      entity: 'support_session',
      entityId: row.id,
      detail: { as: `${target.firstName} ${target.lastName}`, reason, minutes: dto.minutes, readOnly: row.readOnly },
      ipAddress: ip,
    });
    return {
      id: row.id,
      ticket,
      ticketExpiresInSeconds: SUPPORT_TICKET_SECONDS,
      school: { id: school.id, slug: school.slug, name: school.name },
      as: { id: target.id, name: `${target.firstName} ${target.lastName}` },
      endsAt: row.endsAt.toISOString(),
      readOnly: row.readOnly,
    };
  }

  /** The latest support sessions, every school (most recent first). */
  async list(): Promise<SupportSessionView[]> {
    const rows = await this.prisma.supportSession.findMany({
      select: {
        id: true,
        tenantId: true,
        targetUserId: true,
        targetName: true,
        superAdminName: true,
        reason: true,
        readOnly: true,
        createdAt: true,
        startedAt: true,
        endsAt: true,
        endedAt: true,
        endedReason: true,
        ticketExpiresAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const tenants = await this.prisma.tenant.findMany({ select: { id: true, slug: true, name: true } });
    const now = Date.now();
    return rows.map((r) => {
      const t = tenants.find((x) => x.id === r.tenantId);
      const over = r.endedAt !== null || new Date(r.endsAt).getTime() <= now || (!r.startedAt && new Date(r.ticketExpiresAt).getTime() <= now);
      return {
        id: r.id,
        school: { id: r.tenantId, slug: t?.slug ?? '', name: t?.name ?? '' },
        as: { id: r.targetUserId, name: r.targetName },
        by: r.superAdminName,
        reason: r.reason,
        readOnly: r.readOnly,
        createdAt: new Date(r.createdAt).toISOString(),
        startedAt: r.startedAt ? new Date(r.startedAt).toISOString() : null,
        endsAt: new Date(r.endsAt).toISOString(),
        endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
        endedReason: r.endedReason ?? (over ? (r.startedAt ? 'expired' : 'ticket_unused') : null),
        state: over ? 'ended' : r.startedAt ? 'active' : 'waiting',
      };
    });
  }

  /** Ends a support session from the platform: its sign-in stops working at once. */
  async end(actor: AuthContext, id: string, ip: string | null): Promise<{ ended: true }> {
    const row = await this.prisma.supportSession.findUnique({ where: { id }, select: { id: true, tenantId: true, endedAt: true } });
    if (!row) throw new NotFoundException({ code: 'SUPPORT_SESSION_NOT_FOUND', message: 'No such support session.' });
    if (row.endedAt) return { ended: true };
    const now = new Date();
    await this.prisma.supportSession.update({ where: { id }, data: { endedAt: now, endedReason: 'ended_by_platform' } });
    await this.prisma.session.updateMany({ where: { supportSessionId: id, revokedAt: null }, data: { revokedAt: now, revokedReason: 'support_ended' } });
    await this.audit.record({
      action: 'support.session.ended',
      tenantId: row.tenantId,
      actorUserId: actor.userId,
      impersonatorId: actor.userId,
      entity: 'support_session',
      entityId: id,
      detail: { from: 'platform' },
      ipAddress: ip,
    });
    return { ended: true };
  }

  private async school(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, slug: true, name: true, status: true } });
    if (!t) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });
    return t;
  }
}
