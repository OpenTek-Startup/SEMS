import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, type Problem } from '../academic/academic-rules';
import type { DayLineDto, PolicyDto } from './dto/staff-attendance.dto';
import {
  checkLine,
  checkPolicy,
  DEFAULT_POLICY,
  localNow,
  STATUS_NAMES,
  statusForCheckIn,
  summarise,
  type AttendancePolicy,
  type RecordRow,
  type StaffDayStatus,
} from './staff-attendance-rules';

/** A report covers at most this many days. */
const MAX_REPORT_DAYS = 400;

function fail(status: 400 | 403 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

interface Row {
  id: string;
  staffMemberId: string;
  date: Date;
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
  source: string;
  recordedByName: string | null;
}

const ROW_SELECT = {
  id: true,
  staffMemberId: true,
  date: true,
  status: true,
  checkIn: true,
  checkOut: true,
  note: true,
  source: true,
  recordedByName: true,
} as const;

export interface DayRecord {
  date: string;
  status: StaffDayStatus;
  statusName: string;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
  source: string;
  recordedBy: string | null;
}

const toRecord = (r: Row): DayRecord => ({
  date: formatDay(r.date),
  status: r.status as StaffDayStatus,
  statusName: STATUS_NAMES[r.status as StaffDayStatus] ?? r.status,
  checkIn: r.checkIn,
  checkOut: r.checkOut,
  note: r.note,
  source: r.source,
  recordedBy: r.recordedByName,
});

/**
 * Staff attendance (module "staffattendance", SRS FR-HR-04).
 * A staff member with a linked account checks in and out themselves; the
 * time is the school's clock, and lateness follows the school's start time.
 * The office keeps the daily register for everyone (staffattendance.record.manage)
 * and reads the metrics of a period (staffattendance.report.view).
 * Staff on approved leave are shown as such.
 */
@Injectable()
export class StaffAttendanceService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------ policy

  async policy(): Promise<AttendancePolicy & { isDefault: boolean }> {
    this.requireSchool();
    const row = await this.db.staffAttendancePolicy.findFirst({ select: { startTime: true, graceMinutes: true, endTime: true, timeZone: true } });
    return row ? { ...row, isDefault: false } : { ...DEFAULT_POLICY, isDefault: true };
  }

  async savePolicy(actor: AuthContext, dto: PolicyDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const next: AttendancePolicy = { startTime: dto.startTime.trim(), graceMinutes: dto.graceMinutes, endTime: dto.endTime.trim(), timeZone: dto.timeZone.trim() };
    const problem = checkPolicy(next);
    if (problem) throw fail(400, problem);
    const before = await this.policy();
    const existing = await this.db.staffAttendancePolicy.findFirst({ select: { id: true } });
    if (existing) await this.db.staffAttendancePolicy.update({ where: { id: existing.id }, data: next });
    else await this.db.staffAttendancePolicy.create({ data: { tenantId, ...next } });
    await this.audit.record({
      action: 'staffattendance.policy.saved',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: {
        before: { startTime: before.startTime, graceMinutes: before.graceMinutes, endTime: before.endTime, timeZone: before.timeZone },
        after: { ...next },
      },
      ipAddress: ip,
    });
    return this.policy();
  }

  // ------------------------------------------------------------- self

  /** Today for the signed-in staff member, and their last 30 days. */
  async me(actor: AuthContext) {
    this.requireSchool();
    const policy = await this.policy();
    const now = localNow(new Date(), policy.timeZone);
    const me = await this.staffOf(actor);
    if (!me) return { staff: null, policy, today: { date: now.day, time: now.time, record: null, onLeave: false }, recent: [], summary: null };
    const from = addDays(now.day, -29);
    const rows = await this.rowsBetween(from, now.day, me.id);
    const today = rows.find((r) => formatDay(r.date) === now.day) ?? null;
    return {
      staff: { id: me.id, name: `${me.firstName} ${me.lastName}`, position: me.position },
      policy,
      today: { date: now.day, time: now.time, record: today ? toRecord(today) : null, onLeave: (await this.onLeave(now.day)).has(me.id) },
      recent: rows.sort((a, b) => b.date.getTime() - a.date.getTime()).map(toRecord),
      summary: summarise(me.id, rows.map(toRaw)),
    };
  }

  async checkIn(actor: AuthContext, ip: string | null): Promise<DayRecord> {
    const tenantId = this.requireSchool();
    const me = await this.requireStaff(actor);
    const policy = await this.policy();
    const now = localNow(new Date(), policy.timeZone);
    if ((await this.onLeave(now.day)).has(me.id)) throw fail(409, { code: 'ON_LEAVE', message: 'You are on approved leave today.' });
    const existing = await this.db.staffAttendanceRecord.findFirst({ where: { staffMemberId: me.id, date: parseDay(now.day)! }, select: ROW_SELECT });
    if (existing?.checkIn) throw fail(409, { code: 'ALREADY_CHECKED_IN', message: `You already checked in today at ${existing.checkIn}.` });
    if (existing && existing.status !== 'present' && existing.status !== 'late') {
      throw fail(409, { code: 'ALREADY_RECORDED', message: `The office has recorded you as ${STATUS_NAMES[existing.status as StaffDayStatus].toLowerCase()} today.` });
    }
    const status = statusForCheckIn(now.time, policy);
    const name = `${me.firstName} ${me.lastName}`;
    const data = { status, checkIn: now.time, source: 'self', recordedById: actor.userId, recordedByName: name };
    const row = (existing
      ? await this.db.staffAttendanceRecord.update({ where: { id: existing.id }, data, select: ROW_SELECT })
      : await this.db.staffAttendanceRecord.create({ data: { tenantId, staffMemberId: me.id, date: parseDay(now.day)!, ...data }, select: ROW_SELECT })) as Row;
    await this.audit.record({
      action: 'staffattendance.checked_in',
      tenantId,
      actorUserId: actor.userId,
      entity: 'staff_member',
      entityId: me.id,
      detail: { date: now.day, time: now.time, status },
      ipAddress: ip,
    });
    return toRecord(row);
  }

  async checkOut(actor: AuthContext, ip: string | null): Promise<DayRecord> {
    const tenantId = this.requireSchool();
    const me = await this.requireStaff(actor);
    const policy = await this.policy();
    const now = localNow(new Date(), policy.timeZone);
    const existing = await this.db.staffAttendanceRecord.findFirst({ where: { staffMemberId: me.id, date: parseDay(now.day)! }, select: ROW_SELECT });
    if (!existing?.checkIn) throw fail(409, { code: 'NOT_CHECKED_IN', message: 'Check in first.' });
    if (existing.checkOut) throw fail(409, { code: 'ALREADY_CHECKED_OUT', message: `You already checked out today at ${existing.checkOut}.` });
    const time = now.time <= existing.checkIn ? existing.checkIn : now.time;
    const row = (await this.db.staffAttendanceRecord.update({ where: { id: existing.id }, data: { checkOut: time }, select: ROW_SELECT })) as Row;
    await this.audit.record({
      action: 'staffattendance.checked_out',
      tenantId,
      actorUserId: actor.userId,
      entity: 'staff_member',
      entityId: me.id,
      detail: { date: now.day, time },
      ipAddress: ip,
    });
    return toRecord(row);
  }

  // ----------------------------------------------------------- office

  /** The register of one day: every active staff member, with their record. */
  async day(date?: string) {
    this.requireSchool();
    const policy = await this.policy();
    const today = localNow(new Date(), policy.timeZone).day;
    const day = date ?? today;
    const [staff, rows, leave] = await Promise.all([this.activeStaff(), this.rowsBetween(day, day), this.onLeave(day)]);
    const byStaff = new Map(rows.map((r) => [r.staffMemberId, r]));
    const lines = staff.map((s) => {
      const r = byStaff.get(s.id);
      return {
        staff: { id: s.id, name: `${s.firstName} ${s.lastName}`, position: s.position, category: s.category, staffNumber: s.staffNumber },
        onLeave: leave.has(s.id),
        record: r ? toRecord(r) : null,
      };
    });
    const count = (status: StaffDayStatus) => rows.filter((r) => r.status === status).length;
    return {
      date: day,
      today,
      policy,
      lines,
      totals: {
        staff: staff.length,
        recorded: rows.length,
        present: count('present'),
        late: count('late'),
        absent: count('absent'),
        excused: count('excused'),
        leave: count('leave'),
      },
    };
  }

  async saveDay(actor: AuthContext, date: string, lines: DayLineDto[], ip: string | null) {
    const tenantId = this.requireSchool();
    const policy = await this.policy();
    const today = localNow(new Date(), policy.timeZone).day;
    if (!parseDay(date)) throw fail(400, { code: 'DATE_INVALID', message: 'Give the day as a date.' });
    if (date > today) throw fail(400, { code: 'DATE_IN_FUTURE', message: 'The register cannot be kept for a day that has not come yet.' });
    const staffIds = new Set((await this.activeStaff()).map((s) => s.id));
    const seen = new Set<string>();
    const checked: { staffMemberId: string; status: StaffDayStatus; checkIn: string | null; checkOut: string | null; note: string | null }[] = [];
    for (const [i, line] of lines.entries()) {
      if (!staffIds.has(line.staffMemberId)) {
        throw fail(400, { code: 'STAFF_NOT_FOUND', message: `Line ${i + 1}: this staff member is not active in your school.`, line: i + 1 });
      }
      if (seen.has(line.staffMemberId)) throw fail(400, { code: 'DUPLICATE_LINE', message: `Line ${i + 1}: this staff member is listed twice.`, line: i + 1 });
      seen.add(line.staffMemberId);
      const r = checkLine({ status: line.status as StaffDayStatus, checkIn: line.checkIn, checkOut: line.checkOut }, policy);
      if (!r.ok) throw fail(400, { ...r.problem, message: `Line ${i + 1}: ${r.problem.message}`, line: i + 1 });
      checked.push({ staffMemberId: line.staffMemberId, ...r.line, note: line.note?.trim() || null });
    }
    const existing = new Map((await this.rowsBetween(date, date)).map((r) => [r.staffMemberId, r]));
    const name = await this.userName(actor.userId);
    let changed = 0;
    for (const line of checked) {
      const before = existing.get(line.staffMemberId);
      const same =
        before && before.status === line.status && before.checkIn === line.checkIn && before.checkOut === line.checkOut && before.note === line.note;
      if (same) continue;
      changed += 1;
      const data = { status: line.status, checkIn: line.checkIn, checkOut: line.checkOut, note: line.note, source: 'office', recordedById: actor.userId, recordedByName: name };
      if (before) await this.db.staffAttendanceRecord.update({ where: { id: before.id }, data });
      else await this.db.staffAttendanceRecord.create({ data: { tenantId, staffMemberId: line.staffMemberId, date: parseDay(date)!, ...data } });
    }
    if (changed > 0) {
      await this.audit.record({
        action: 'staffattendance.register.saved',
        tenantId,
        actorUserId: actor.userId,
        entity: 'staff_attendance',
        detail: { date, lines: checked.length, changed, late: checked.filter((l) => l.status === 'late').length, absent: checked.filter((l) => l.status === 'absent').length },
        ipAddress: ip,
      });
    }
    return { ...(await this.day(date)), changed };
  }

  /** Metrics per staff member over a period. */
  async report(from: string, to: string) {
    this.requireSchool();
    if (!parseDay(from) || !parseDay(to) || to < from) throw fail(400, { code: 'RANGE_INVALID', message: 'Give the period as two dates, the first before the second.' });
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 > MAX_REPORT_DAYS) {
      throw fail(400, { code: 'RANGE_INVALID', message: `Ask for at most ${MAX_REPORT_DAYS} days at a time.` });
    }
    const [staff, rows] = await Promise.all([this.activeStaff(), this.rowsBetween(from, to)]);
    const raw = rows.map(toRaw);
    const lines = staff.map((s) => ({
      staff: { id: s.id, name: `${s.firstName} ${s.lastName}`, position: s.position, category: s.category },
      ...summarise(s.id, raw),
    }));
    const all = summarise('*', raw.map((r) => ({ ...r, staffMemberId: '*' })));
    return { from, to, lines, totals: all };
  }

  // ----------------------------------------------------------- helpers

  private async rowsBetween(from: string, to: string, staffMemberId?: string): Promise<Row[]> {
    const rows = (await this.db.staffAttendanceRecord.findMany({
      where: { date: { gte: parseDay(from)!, lte: parseDay(to)! }, ...(staffMemberId ? { staffMemberId } : {}) },
      select: ROW_SELECT,
    })) as Row[];
    return rows;
  }

  /** Staff members on approved leave that day. */
  private async onLeave(day: string): Promise<Set<string>> {
    const d = parseDay(day)!;
    const rows = await this.db.leaveRequest.findMany({
      where: { status: 'approved', startDate: { lte: d } },
      select: { staffMemberId: true, endDate: true },
    });
    return new Set(rows.filter((r) => r.endDate.getTime() >= d.getTime()).map((r) => r.staffMemberId));
  }

  private async activeStaff() {
    const rows = await this.db.staffMember.findMany({
      where: { status: 'active' },
      select: { id: true, firstName: true, lastName: true, position: true, category: true, staffNumber: true },
    });
    return rows.sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`));
  }

  private async staffOf(actor: AuthContext) {
    return this.db.staffMember.findFirst({
      where: { userId: actor.userId },
      select: { id: true, firstName: true, lastName: true, position: true, status: true },
    });
  }

  private async requireStaff(actor: AuthContext) {
    const me = await this.staffOf(actor);
    if (!me) throw fail(403, { code: 'NO_STAFF_RECORD', message: 'Your account is not linked to a staff record. Ask the school administrator.' });
    if (me.status !== 'active') throw fail(403, { code: 'STAFF_INACTIVE', message: 'Your staff record is inactive.' });
    return me;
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

function toRaw(r: Row): RecordRow {
  return { staffMemberId: r.staffMemberId, day: formatDay(r.date), status: r.status as StaffDayStatus, checkIn: r.checkIn, checkOut: r.checkOut };
}

function addDays(day: string, n: number): string {
  const d = parseDay(day)!;
  d.setUTCDate(d.getUTCDate() + n);
  return formatDay(d);
}
