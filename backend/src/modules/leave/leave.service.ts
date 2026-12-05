import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { toSectionList, today as todayOf, type Problem } from '../academic/academic-rules';
import type { CoverDto, CreateLeaveDto, PolicyLineDto } from './dto/leave.dto';
import {
  balances,
  checkRequest,
  coverNeeds,
  dayText,
  DEFAULT_ENTITLEMENTS,
  HOLDING_STATUSES,
  LEAVE_TYPE_NAMES,
  LEAVE_TYPES,
  nextStatus,
  overlaps,
  parseDay,
  substitutesFor,
  weekday,
  type Balance,
  type HeldLeave,
  type LeaveAction,
  type LeaveStatus,
  type LeaveType,
  type TeachingSlot,
} from './leave-rules';

export const LEAVE_REVIEW = 'leave.request.review';
export const LEAVE_APPROVE = 'leave.request.approve';
export const LEAVE_COVER = 'leave.cover.manage';
export const LEAVE_POLICY = 'leave.policy.manage';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

interface RequestRow {
  id: string;
  staffMemberId: string;
  type: string;
  startDate: Date;
  endDate: Date;
  days: number;
  reason: string;
  status: string;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
}

export interface LeaveView {
  id: string;
  staff: { id: string; name: string };
  type: LeaveType;
  typeName: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  review: { by: string | null; at: string | null; note: string | null } | null;
  decision: { by: string | null; at: string | null; note: string | null } | null;
  requestedAt: string;
}

export interface CoverLine {
  date: string;
  day: number;
  period: number;
  time: string | null;
  slotId: string;
  section: { id: string; label: string };
  subject: { id: string; code: string; name: string };
  substitute: { id: string; name: string } | null;
  candidates: { id: string; name: string; sameSubject: boolean; lessonsThatDay: number }[];
}

const REQUEST_SELECT = {
  id: true,
  staffMemberId: true,
  type: true,
  startDate: true,
  endDate: true,
  days: true,
  reason: true,
  status: true,
  reviewedByName: true,
  reviewedAt: true,
  reviewNote: true,
  decidedByName: true,
  decidedAt: true,
  decisionNote: true,
  createdAt: true,
} as const;

/**
 * Staff leave (module "leave", SRS FR-HR-01 and FR-HR-02).
 * Any staff member with a linked account asks for leave and sees their own
 * balances. A reviewer (leave.request.review) recommends or rejects; an
 * approver (leave.request.approve) gives the final decision. Nobody decides
 * their own leave. For an approved leave, whoever manages cover
 * (leave.cover.manage) gives each missed lesson of the timetable to a free
 * teacher, best suited first.
 */
@Injectable()
export class LeaveService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------ policy

  async policy(): Promise<{ type: LeaveType; name: string; days: number | null; isDefault: boolean }[]> {
    this.requireSchool();
    const saved = await this.policyMap();
    return LEAVE_TYPES.map((type) => ({
      type,
      name: LEAVE_TYPE_NAMES[type],
      days: saved.has(type) ? (saved.get(type) ?? null) : DEFAULT_ENTITLEMENTS[type],
      isDefault: !saved.has(type),
    }));
  }

  async savePolicy(actor: AuthContext, lines: PolicyLineDto[], ip: string | null) {
    const tenantId = this.requireSchool();
    const seen = new Set<string>();
    for (const line of lines) {
      if (seen.has(line.type)) throw fail(400, { code: 'POLICY_INVALID', message: `${LEAVE_TYPE_NAMES[line.type as LeaveType]} is listed twice.` });
      seen.add(line.type);
    }
    for (const line of lines) {
      const days = line.days ?? null;
      const existing = await this.db.leavePolicy.findFirst({ where: { type: line.type }, select: { id: true } });
      if (existing) await this.db.leavePolicy.update({ where: { id: existing.id }, data: { days } });
      else await this.db.leavePolicy.create({ data: { tenantId, type: line.type, days } });
    }
    await this.audit.record({
      action: 'leave.policy.saved',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: { entitlements: Object.fromEntries(lines.map((l) => [l.type, l.days ?? null])) },
      ipAddress: ip,
    });
    return this.policy();
  }

  // -------------------------------------------------------- own leave

  /** The signed-in staff member's balances, requests and the lessons they cover. */
  async mine(actor: AuthContext) {
    this.requireSchool();
    const me = await this.staffOf(actor);
    if (!me) return { staff: null, year: null, balances: [], requests: [], covering: [] };
    const today = dayText(todayOf());
    const year = await this.leaveYear(today);
    const rows = await this.requestsOf(me.id);
    const names = await this.staffNames();
    const covering = await this.coveringOf(me.id, today);
    return {
      staff: { id: me.id, name: `${me.firstName} ${me.lastName}`, position: me.position },
      year,
      balances: await this.balancesOf(rows, year),
      requests: rows.map((r) => this.view(r, names)),
      covering,
    };
  }

  async create(actor: AuthContext, dto: CreateLeaveDto, ip: string | null): Promise<LeaveView> {
    const tenantId = this.requireSchool();
    const me = await this.staffOf(actor);
    if (!me) {
      throw fail(403, { code: 'NO_STAFF_RECORD', message: 'Your account is not linked to a staff record. Ask the school administrator.' });
    }
    if (me.status !== 'active') throw fail(403, { code: 'STAFF_INACTIVE', message: 'Your staff record is inactive.' });
    const rows = await this.requestsOf(me.id);
    const year = await this.leaveYear(dto.startDate);
    const held = rows.filter((r) => HOLDING_STATUSES.includes(r.status as LeaveStatus)).map(toHeld);
    const checked = checkRequest(
      { type: dto.type, start: dto.startDate, end: dto.endDate, reason: dto.reason },
      {
        today: dayText(todayOf()),
        held,
        yearHeld: held.filter((h) => overlaps(h, year)),
        policy: await this.policyMap(),
      },
    );
    if (!checked.ok) throw fail(checked.problem.code === 'LEAVE_OVERLAPS' ? 409 : 400, checked.problem);
    const row = await this.db.leaveRequest.create({
      data: {
        tenantId,
        staffMemberId: me.id,
        type: checked.type,
        startDate: parseDay(dto.startDate)!,
        endDate: parseDay(dto.endDate)!,
        days: checked.days,
        reason: dto.reason.trim(),
        status: 'pending',
        requestedById: actor.userId,
      },
      select: REQUEST_SELECT,
    });
    await this.audit.record({
      action: 'leave.requested',
      tenantId,
      actorUserId: actor.userId,
      entity: 'leave_request',
      entityId: row.id,
      detail: { type: checked.type, from: dto.startDate, to: dto.endDate, days: checked.days },
      ipAddress: ip,
    });
    return this.view(row, await this.staffNames());
  }

  // ------------------------------------------------------- the school

  /** Every request (reviewers, approvers and whoever manages cover). */
  async list(actor: AuthContext, filter: { status?: string; staffMemberId?: string }) {
    this.requireSchool();
    const can = await this.powers(actor);
    if (!can.review && !can.approve && !can.cover) {
      throw fail(403, { code: 'PERMISSION_DENIED', message: 'You cannot see the leave requests of the school.' });
    }
    const rows = (await this.db.leaveRequest.findMany({ select: REQUEST_SELECT })) as RequestRow[];
    const names = await this.staffNames();
    return rows
      .filter((r) => !filter.staffMemberId || r.staffMemberId === filter.staffMemberId)
      .filter((r) => {
        if (!filter.status) return true;
        if (filter.status === 'open') return r.status === 'pending' || r.status === 'recommended';
        return r.status === filter.status;
      })
      .sort((a, b) => b.startDate.getTime() - a.startDate.getTime() || b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => this.view(r, names));
  }

  /** One request with the staff member's balances; the owner or a manager. */
  async one(actor: AuthContext, id: string) {
    this.requireSchool();
    const row = await this.findRequest(id);
    const me = await this.staffOf(actor);
    const can = await this.powers(actor);
    const owner = me?.id === row.staffMemberId;
    if (!owner && !can.review && !can.approve && !can.cover) {
      throw fail(404, { code: 'LEAVE_NOT_FOUND', message: 'This leave request does not exist in your school.' });
    }
    const year = await this.leaveYear(dayText(row.startDate));
    return {
      request: this.view(row, await this.staffNames()),
      year,
      balances: await this.balancesOf(await this.requestsOf(row.staffMemberId), year),
      can: {
        recommend: !owner && can.review && row.status === 'pending',
        approve: !owner && can.approve && row.status === 'recommended',
        reject: !owner && ((row.status === 'pending' && (can.review || can.approve)) || (row.status === 'recommended' && can.approve)),
        cancel:
          ((owner || can.approve) && (row.status === 'pending' || row.status === 'recommended')) ||
          (can.approve && row.status === 'approved' && dayText(row.startDate) > dayText(todayOf())),
        cover: can.cover && row.status === 'approved',
      },
    };
  }

  async act(actor: AuthContext, id: string, action: LeaveAction, note: string | undefined, ip: string | null): Promise<LeaveView> {
    const tenantId = this.requireSchool();
    const row = await this.findRequest(id);
    const me = await this.staffOf(actor);
    const can = await this.powers(actor);
    const owner = me?.id === row.staffMemberId;
    if (!owner && !can.review && !can.approve) {
      throw fail(404, { code: 'LEAVE_NOT_FOUND', message: 'This leave request does not exist in your school.' });
    }
    const today = dayText(todayOf());
    const step = nextStatus(row.status as LeaveStatus, action, {
      owner,
      reviewer: can.review,
      approver: can.approve,
      started: dayText(row.startDate) <= today,
    });
    if (!step.ok) throw fail(step.problem.code === 'NOT_ALLOWED' || step.problem.code === 'OWN_REQUEST' ? 403 : 409, step.problem);
    const clean = note?.trim() || null;
    if (action === 'reject' && !clean) throw fail(400, { code: 'NOTE_REQUIRED', message: 'Give the reason for refusing the leave.' });

    if (action === 'approve') {
      // The balance may have changed since the request (another leave approved meanwhile).
      const rows = (await this.requestsOf(row.staffMemberId)).filter((r) => r.id !== row.id);
      const year = await this.leaveYear(dayText(row.startDate));
      const left = (await this.balancesOf(rows.filter((r) => r.status === 'approved'), year)).find((b) => b.type === row.type);
      if (left && left.remaining !== null && row.days > left.remaining) {
        throw fail(409, {
          code: 'BALANCE_EXCEEDED',
          message: `Only ${Math.max(left.remaining, 0)} working days of ${LEAVE_TYPE_NAMES[row.type as LeaveType].toLowerCase()} remain this year; this leave needs ${row.days}.`,
          days: row.days,
          remaining: Math.max(left.remaining, 0),
        });
      }
    }

    const name = await this.userName(actor.userId);
    const now = new Date();
    const data: Record<string, unknown> = { status: step.status };
    if (action === 'recommend' || (action === 'reject' && row.status === 'pending' && can.review && !can.approve)) {
      Object.assign(data, { reviewedById: actor.userId, reviewedByName: name, reviewedAt: now, reviewNote: clean });
    } else if (action !== 'cancel' || !owner) {
      Object.assign(data, { decidedById: actor.userId, decidedByName: name, decidedAt: now, decisionNote: clean });
    }
    const updated = (await this.db.leaveRequest.update({ where: { id: row.id }, data, select: REQUEST_SELECT })) as RequestRow;
    if (step.status === 'cancelled' && row.status === 'approved') {
      await this.db.leaveCover.deleteMany({ where: { leaveRequestId: row.id } });
    }
    const names = await this.staffNames();
    await this.audit.record({
      action: `leave.${step.status}`,
      tenantId,
      actorUserId: actor.userId,
      entity: 'leave_request',
      entityId: row.id,
      detail: {
        staff: names.get(row.staffMemberId) ?? row.staffMemberId,
        type: row.type,
        from: dayText(row.startDate),
        to: dayText(row.endDate),
        before: row.status,
        note: clean,
      },
      ipAddress: ip,
    });
    return this.view(updated, names);
  }

  // ------------------------------------------------------------ cover

  /** The lessons the staff member misses, each with its substitute and the free teachers. */
  async cover(actor: AuthContext, id: string): Promise<{ request: LeaveView; lessons: CoverLine[] }> {
    this.requireSchool();
    const can = await this.powers(actor);
    if (!can.cover && !can.approve && !can.review) {
      throw fail(403, { code: 'PERMISSION_DENIED', message: 'You cannot manage cover for leave.' });
    }
    const row = await this.findRequest(id);
    if (row.status !== 'approved') {
      throw fail(409, { code: 'LEAVE_NOT_APPROVED', message: 'Substitutes are arranged once the leave is approved.' });
    }
    const start = dayText(row.startDate);
    const end = dayText(row.endDate);
    const ctx = await this.coverContext(start, end);
    // a long leave can cross into another year: each day against its own timetable
    const all = this.needsByYear(row.staffMemberId, start, end, ctx);
    const mine = ctx.covers.filter((c) => c.leaveRequestId === row.id);
    const lessons: CoverLine[] = all.map((need) => {
      const others = ctx.covers.filter((c) => c.leaveRequestId !== row.id || c.date !== need.date || c.slotId !== need.slotId);
      const current = mine.find((c) => c.date === need.date && c.slotId === need.slotId);
      const candidates = substitutesFor(need, {
        absentId: row.staffMemberId,
        teachers: ctx.teachers,
        slots: ctx.slotsFor(need.date),
        covers: others,
        onLeave: ctx.onLeave,
        teaches: ctx.teaches,
      });
      const subject = ctx.subjects.get(need.subjectId);
      return {
        date: need.date,
        day: need.day,
        period: need.period,
        time: ctx.timeOf(need.date, need.period),
        slotId: need.slotId,
        section: { id: need.sectionId, label: ctx.sections.get(need.sectionId) ?? '' },
        subject: { id: need.subjectId, code: subject?.code ?? '', name: subject?.name ?? '' },
        substitute: current ? { id: current.substituteStaffMemberId, name: ctx.names.get(current.substituteStaffMemberId) ?? '' } : null,
        candidates: candidates.slice(0, 8).map((c) => ({ id: c.staffMemberId, name: ctx.names.get(c.staffMemberId) ?? '', sameSubject: c.sameSubject, lessonsThatDay: c.lessonsThatDay })),
      };
    });
    return { request: this.view(row, ctx.names), lessons };
  }

  async setCover(actor: AuthContext, id: string, dto: CoverDto, ip: string | null): Promise<{ request: LeaveView; lessons: CoverLine[] }> {
    const tenantId = this.requireSchool();
    const can = await this.powers(actor);
    if (!can.cover) throw fail(403, { code: 'PERMISSION_DENIED', message: 'You cannot manage cover for leave.' });
    const row = await this.findRequest(id);
    if (row.status !== 'approved') {
      throw fail(409, { code: 'LEAVE_NOT_APPROVED', message: 'Substitutes are arranged once the leave is approved.' });
    }
    const start = dayText(row.startDate);
    const end = dayText(row.endDate);
    if (dto.date < start || dto.date > end) throw fail(400, { code: 'DATE_OUTSIDE_LEAVE', message: 'This day is not part of the leave.' });
    const ctx = await this.coverContext(start, end);
    const need = this.needsByYear(row.staffMemberId, start, end, ctx).find((n) => n.date === dto.date && n.slotId === dto.slotId);
    if (!need) throw fail(404, { code: 'LESSON_NOT_FOUND', message: 'This lesson is not one the staff member misses.' });
    const existing = ctx.covers.find((c) => c.leaveRequestId === row.id && c.date === dto.date && c.slotId === dto.slotId);
    const subId = dto.substituteStaffMemberId ?? null;

    if (subId === null) {
      if (existing) await this.db.leaveCover.deleteMany({ where: { id: existing.id } });
    } else {
      if (!ctx.names.has(subId)) throw fail(404, { code: 'STAFF_NOT_FOUND', message: 'This staff member does not exist in your school.' });
      const free = substitutesFor(need, {
        absentId: row.staffMemberId,
        teachers: [subId],
        slots: ctx.slotsFor(need.date),
        covers: ctx.covers.filter((c) => c !== existing),
        onLeave: ctx.onLeave,
        teaches: ctx.teaches,
      });
      if (free.length === 0 || !ctx.teachers.includes(subId)) {
        throw fail(409, {
          code: 'SUBSTITUTE_BUSY',
          message: `${ctx.names.get(subId) ?? 'This teacher'} is not free on ${need.date} in period ${need.period}.`,
        });
      }
      if (existing) await this.db.leaveCover.update({ where: { id: existing.id }, data: { substituteStaffMemberId: subId } });
      else {
        await this.db.leaveCover.create({
          data: {
            tenantId,
            leaveRequestId: row.id,
            date: parseDay(need.date)!,
            period: need.period,
            slotId: need.slotId,
            sectionId: need.sectionId,
            subjectId: need.subjectId,
            substituteStaffMemberId: subId,
          },
        });
      }
    }
    await this.audit.record({
      action: subId ? 'leave.cover.set' : 'leave.cover.cleared',
      tenantId,
      actorUserId: actor.userId,
      entity: 'leave_request',
      entityId: row.id,
      detail: {
        date: need.date,
        period: need.period,
        class: ctx.sections.get(need.sectionId) ?? need.sectionId,
        subject: ctx.subjects.get(need.subjectId)?.code ?? need.subjectId,
        substitute: subId ? (ctx.names.get(subId) ?? subId) : null,
        replaced: existing ? (ctx.names.get(existing.substituteStaffMemberId) ?? null) : null,
      },
      ipAddress: ip,
    });
    return this.cover(actor, id);
  }

  // ----------------------------------------------------------- helpers

  private view(r: RequestRow, names: Map<string, string>): LeaveView {
    return {
      id: r.id,
      staff: { id: r.staffMemberId, name: names.get(r.staffMemberId) ?? '' },
      type: r.type as LeaveType,
      typeName: LEAVE_TYPE_NAMES[r.type as LeaveType] ?? r.type,
      startDate: dayText(r.startDate),
      endDate: dayText(r.endDate),
      days: r.days,
      reason: r.reason,
      status: r.status as LeaveStatus,
      review: r.reviewedAt ? { by: r.reviewedByName, at: r.reviewedAt.toISOString(), note: r.reviewNote } : null,
      decision: r.decidedAt ? { by: r.decidedByName, at: r.decidedAt.toISOString(), note: r.decisionNote } : null,
      requestedAt: r.createdAt.toISOString(),
    };
  }

  private async powers(actor: AuthContext) {
    const p = await this.auth.permissionsOf(actor.userId);
    return { review: p.has(LEAVE_REVIEW), approve: p.has(LEAVE_APPROVE), cover: p.has(LEAVE_COVER) };
  }

  private async staffOf(actor: AuthContext) {
    return this.db.staffMember.findFirst({
      where: { userId: actor.userId },
      select: { id: true, firstName: true, lastName: true, position: true, status: true },
    });
  }

  private async findRequest(id: string): Promise<RequestRow> {
    const row = (await this.db.leaveRequest.findFirst({ where: { id }, select: REQUEST_SELECT })) as RequestRow | null;
    if (!row) throw fail(404, { code: 'LEAVE_NOT_FOUND', message: 'This leave request does not exist in your school.' });
    return row;
  }

  private async requestsOf(staffMemberId: string): Promise<RequestRow[]> {
    const rows = (await this.db.leaveRequest.findMany({ where: { staffMemberId }, select: REQUEST_SELECT })) as RequestRow[];
    return rows.sort((a, b) => b.startDate.getTime() - a.startDate.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
  }

  private async balancesOf(rows: readonly RequestRow[], year: { start: string; end: string }): Promise<Balance[]> {
    const held = rows
      .filter((r) => HOLDING_STATUSES.includes(r.status as LeaveStatus))
      .map(toHeld)
      .filter((h) => overlaps(h, year));
    return balances(await this.policyMap(), held);
  }

  private async policyMap(): Promise<Map<string, number | null>> {
    const rows = await this.db.leavePolicy.findMany({ select: { type: true, days: true } });
    return new Map(rows.map((r) => [r.type, r.days]));
  }

  /** The leave year of a day: the academic year that contains it, else the calendar year. */
  private async leaveYear(day: string): Promise<{ start: string; end: string; name: string }> {
    const years = await this.db.academicYear.findMany({ select: { name: true, startDate: true, endDate: true } });
    const hit = years.find((y) => dayText(y.startDate) <= day && day <= dayText(y.endDate));
    if (hit) return { start: dayText(hit.startDate), end: dayText(hit.endDate), name: hit.name };
    const y = day.slice(0, 4);
    return { start: `${y}-01-01`, end: `${y}-12-31`, name: y };
  }

  private async staffNames(): Promise<Map<string, string>> {
    const rows = await this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((s) => [s.id, `${s.firstName} ${s.lastName}`]));
  }

  private async userName(userId: string): Promise<string | null> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : null;
  }

  /** Lessons the staff member covers for colleagues, from today on. */
  private async coveringOf(staffMemberId: string, from: string) {
    const rows = await this.db.leaveCover.findMany({
      where: { substituteStaffMemberId: staffMemberId },
      select: { date: true, period: true, sectionId: true, subjectId: true, leaveRequestId: true },
    });
    const upcoming = rows.filter((r) => dayText(r.date) >= from);
    if (upcoming.length === 0) return [];
    const [sections, subjects, names, requests] = await Promise.all([
      this.sectionLabels(),
      this.subjectsById(),
      this.staffNames(),
      this.db.leaveRequest.findMany({ select: { id: true, staffMemberId: true } }),
    ]);
    const absentOf = new Map(requests.map((r) => [r.id, r.staffMemberId]));
    return upcoming
      .map((r) => ({
        date: dayText(r.date),
        period: r.period,
        section: sections.get(r.sectionId) ?? '',
        subject: subjects.get(r.subjectId)?.code ?? '',
        for: names.get(absentOf.get(r.leaveRequestId) ?? '') ?? '',
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);
  }

  /** What the cover screens need, loaded once. */
  private async coverContext(start: string, end: string) {
    const [years, slotRows, periodRows, staffRows, assignments, coverRows, leaveRows, sections, subjects] = await Promise.all([
      this.db.academicYear.findMany({ select: { id: true, startDate: true, endDate: true, isCurrent: true } }),
      this.db.timetableSlot.findMany({ select: { id: true, academicYearId: true, sectionId: true, day: true, period: true, subjectId: true, staffMemberId: true } }),
      this.db.timetablePeriod.findMany({ select: { academicYearId: true, number: true, startTime: true, endTime: true } }),
      this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true, category: true, status: true } }),
      this.db.teacherAssignment.findMany({ select: { staffMemberId: true, subjectId: true } }),
      this.db.leaveCover.findMany({ select: { id: true, leaveRequestId: true, date: true, period: true, slotId: true, substituteStaffMemberId: true } }),
      this.db.leaveRequest.findMany({ where: { status: 'approved' }, select: { staffMemberId: true, startDate: true, endDate: true } }),
      this.sectionLabels(),
      this.subjectsById(),
    ]);
    const current = years.find((y) => y.isCurrent);
    const yearOf = (date: string) => years.find((y) => dayText(y.startDate) <= date && date <= dayText(y.endDate)) ?? current ?? null;
    const slotsByYear = new Map<string, TeachingSlot[]>();
    for (const s of slotRows) {
      const list = slotsByYear.get(s.academicYearId) ?? [];
      list.push({ id: s.id, sectionId: s.sectionId, day: s.day, period: s.period, subjectId: s.subjectId, staffMemberId: s.staffMemberId });
      slotsByYear.set(s.academicYearId, list);
    }
    const taught = new Set(assignments.map((a) => `${a.staffMemberId}:${a.subjectId}`));
    const leaves = leaveRows.map((l) => ({ id: l.staffMemberId, start: dayText(l.startDate), end: dayText(l.endDate) }));
    return {
      names: new Map(staffRows.map((s) => [s.id, `${s.firstName} ${s.lastName}`])),
      teachers: staffRows
        .filter((s) => s.category === 'teaching' && s.status === 'active')
        .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`))
        .map((s) => s.id),
      covers: coverRows.map((c) => ({ ...c, date: dayText(c.date) })),
      sections,
      subjects,
      slotsFor: (date: string) => {
        const y = yearOf(date);
        return y ? (slotsByYear.get(y.id) ?? []) : [];
      },
      timeOf: (date: string, period: number) => {
        const y = yearOf(date);
        const p = y ? periodRows.find((x) => x.academicYearId === y.id && x.number === period) : undefined;
        return p ? `${p.startTime}–${p.endTime}` : null;
      },
      onLeave: (staffMemberId: string, date: string) => leaves.some((l) => l.id === staffMemberId && l.start <= date && date <= l.end),
      teaches: (staffMemberId: string, subjectId: string) => taught.has(`${staffMemberId}:${subjectId}`),
    };
  }

  /** Missed lessons day by day, each day against the timetable of its own year. */
  private needsByYear(staffMemberId: string, start: string, end: string, ctx: Awaited<ReturnType<LeaveService['coverContext']>>) {
    const out: ReturnType<typeof coverNeeds> = [];
    for (let d = start; d <= end; d = nextDay(d)) {
      if (weekday(d) > 6) continue;
      out.push(...coverNeeds(staffMemberId, d, d, ctx.slotsFor(d)));
    }
    return out;
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private async subjectsById(): Promise<Map<string, { code: string; name: string }>> {
    const rows = await this.db.subject.findMany({ select: { id: true, code: true, name: true } });
    return new Map(rows.map((s) => [s.id, { code: s.code, name: s.name }]));
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

function toHeld(r: RequestRow): HeldLeave {
  return { id: r.id, type: r.type, start: dayText(r.startDate), end: dayText(r.endDate), days: r.days, status: r.status as LeaveStatus };
}

function nextDay(day: string): string {
  const d = parseDay(day)!;
  d.setUTCDate(d.getUTCDate() + 1);
  return dayText(d);
}
