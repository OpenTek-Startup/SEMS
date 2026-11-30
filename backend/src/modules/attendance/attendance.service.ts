import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, toSectionList, today as todayOf, type Problem } from '../academic/academic-rules';
import { EnrollmentService } from '../enrollment/enrollment.service';
import { TeachingService } from '../teaching/teaching.service';
import {
  ABSENCE_ALERT,
  absenceAlerts,
  attendanceRate,
  checkRegisterDay,
  countStatuses,
  isWeekend,
  registerLines,
  studentTotals,
  type AttendanceStatus,
  type Counts,
} from './attendance-rules';
import type { SaveRegisterDto } from './dto/attendance.dto';

type Status = 400 | 403 | 404;

function fail(status: Status, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  return new BadRequestException(problem);
}

/** Holders of this permission take or correct any register, also of past days. */
const SCHOOL_WIDE = 'attendance.register.edit_late';

export interface RegisterLineView {
  studentId: string;
  matricule: string;
  fullName: string;
  status: AttendanceStatus;
  note: string | null;
}

export interface RegisterView {
  section: { id: string; label: string };
  year: { id: string; name: string };
  day: string;
  weekend: boolean;
  /** null: not taken yet (everyone shown present) */
  taken: { by: string; at: string } | null;
  /** the caller may save it now */
  editable: boolean;
  /** why it cannot be saved, when not editable */
  reason: string | null;
  lines: RegisterLineView[];
  counts: Counts;
}

export interface DaySectionView {
  sectionId: string;
  label: string;
  size: number;
  taken: { by: string; at: string } | null;
  counts: Counts | null;
}

export interface StudentAttendanceView {
  student: { id: string; fullName: string; matricule: string };
  from: string | null;
  to: string | null;
  totals: Counts & { days: number };
  rate: number | null;
  /** every day not present, newest first */
  days: { day: string; status: Exclude<AttendanceStatus, 'present'>; note: string | null; section: string }[];
}

export interface AbsenceAlertView {
  student: { id: string; fullName: string; matricule: string };
  /** the class of the student's latest register in the period */
  section: string;
  days: number;
  absent: number;
  excused: number;
  late: number;
  absenceRate: number;
  level: 'warning' | 'severe';
}

export interface AbsenceAlertsView {
  from: string;
  to: string;
  /** the term the period is, when it was chosen by default */
  period: string | null;
  rule: typeof ABSENCE_ALERT;
  alerts: AbsenceAlertView[];
}

/**
 * Attendance (mockup 09): the daily register of each section, the day's
 * overview for the school, and a student's absences over a period (used by
 * the report cards). A teacher takes the registers of the sections they
 * teach; holders of attendance.register.edit_late take any, also past days.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly enrollment: EnrollmentService,
    private readonly teaching: TeachingService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------- reads

  async register(actor: AuthContext, sectionId: string, dayText?: string): Promise<RegisterView> {
    this.requireSchool();
    const day = this.dayOf(dayText);
    const section = await this.findSection(sectionId);
    const year = await this.yearOf(day);
    const wide = await this.schoolWide(actor);
    if (!wide) await this.assertTeaches(actor, sectionId, year.id);

    const roster = await this.enrollment.rosterOf(sectionId, year.id);
    const saved = await this.db.attendanceRegister.findFirst({
      where: { sectionId, day: parseDay(day)! },
      select: { id: true, takenByName: true, updatedAt: true },
    });
    const records = saved
      ? await this.db.attendanceRecord.findMany({ where: { registerId: saved.id }, select: { studentId: true, status: true, note: true } })
      : [];
    const byStudent = new Map(records.map((r) => [r.studentId, r]));
    const lines: RegisterLineView[] = roster.map((s) => {
      const r = byStudent.get(s.studentId);
      return {
        studentId: s.studentId,
        matricule: s.matricule,
        fullName: s.fullName,
        status: (r?.status as AttendanceStatus | undefined) ?? 'present',
        note: r?.note ?? null,
      };
    });
    const problem = checkRegisterDay(day, formatDay(todayOf()), wide);
    return {
      section,
      year,
      day,
      weekend: isWeekend(day),
      taken: saved ? { by: saved.takenByName, at: saved.updatedAt.toISOString() } : null,
      editable: problem === null,
      reason: problem?.message ?? null,
      lines,
      counts: countStatuses(lines.map((l) => l.status)),
    };
  }

  /** Every section of the school (or of the teacher) on a day: taken or not, and the counts. */
  async day(actor: AuthContext, dayText?: string): Promise<{ day: string; weekend: boolean; sections: DaySectionView[]; totals: Counts }> {
    this.requireSchool();
    const day = this.dayOf(dayText);
    const year = await this.yearOf(day);
    const wide = await this.schoolWide(actor);
    const mine = wide ? null : await this.sectionsTaught(actor, year.id);

    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    const list = toSectionList(classes, sections).filter((s) => !mine || mine.has(s.id));
    const registers = await this.db.attendanceRegister.findMany({
      where: { day: parseDay(day)!, sectionId: { in: list.map((s) => s.id) } },
      select: { id: true, sectionId: true, takenByName: true, updatedAt: true },
    });
    const records = registers.length
      ? await this.db.attendanceRecord.findMany({
          where: { registerId: { in: registers.map((r) => r.id) } },
          select: { registerId: true, status: true },
        })
      : [];
    const enrolled = await this.db.enrollment.findMany({
      where: { academicYearId: year.id, status: 'active', sectionId: { in: list.map((s) => s.id) } },
      select: { sectionId: true },
    });

    const totals: Counts = { present: 0, absent: 0, late: 0, excused: 0 };
    const views = list.map((s): DaySectionView => {
      const reg = registers.find((r) => r.sectionId === s.id);
      const counts = reg
        ? countStatuses(records.filter((r) => r.registerId === reg.id).map((r) => r.status as AttendanceStatus))
        : null;
      if (counts) for (const k of Object.keys(totals) as (keyof Counts)[]) totals[k] += counts[k];
      return {
        sectionId: s.id,
        label: s.label,
        size: enrolled.filter((e) => e.sectionId === s.id).length,
        taken: reg ? { by: reg.takenByName, at: reg.updatedAt.toISOString() } : null,
        counts,
      };
    });
    return { day, weekend: isWeekend(day), sections: views, totals };
  }

  /** A student's attendance over a period (the whole history when from/to are left out). */
  async student(studentId: string, from?: string, to?: string): Promise<StudentAttendanceView> {
    this.requireSchool();
    const row = await this.db.student.findFirst({ where: { id: studentId }, select: { id: true, firstName: true, lastName: true, matricule: true } });
    if (!row) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    const fromDay = from ? this.parse(from, 'from') : null;
    const toDay = to ? this.parse(to, 'to') : null;
    const records = await this.records([studentId], fromDay, toDay);
    const totals = studentTotals(records).get(studentId) ?? { present: 0, absent: 0, late: 0, excused: 0, days: 0 };
    return {
      student: { id: row.id, fullName: `${row.lastName} ${row.firstName}`, matricule: row.matricule },
      from: from ?? null,
      to: to ?? null,
      totals,
      rate: attendanceRate(totals),
      days: records
        .filter((r) => r.status !== 'present')
        .sort((a, b) => b.day.localeCompare(a.day))
        .map((r) => ({ day: r.day, status: r.status as Exclude<AttendanceStatus, 'present'>, note: r.note, section: r.section })),
    };
  }

  /**
   * Totals per student between two days (report cards: the term). Used by
   * the Results module; empty when nothing was recorded.
   */
  /**
   * Students with chronic absences over a period (SRS FR-AC-07): by default
   * the current term up to today, else the last 30 days. Teachers see the
   * students of the classes they teach; holders of edit_late see the school.
   */
  async alerts(actor: AuthContext, from?: string, to?: string): Promise<AbsenceAlertsView> {
    this.requireSchool();
    const today = formatDay(todayOf());
    if (to) this.parse(to, 'to');
    const toDay = to ?? today;
    let fromDay: string;
    let period: string | null = null;
    if (from) {
      this.parse(from, 'from');
      fromDay = from;
    } else {
      const end = parseDay(toDay)!;
      const term = await this.db.term.findFirst({
        where: { startDate: { lte: end }, endDate: { gte: end } },
        select: { name: true, startDate: true },
      });
      if (term) {
        fromDay = formatDay(new Date(term.startDate));
        period = term.name;
      } else {
        fromDay = formatDay(new Date(end.getTime() - 30 * 86_400_000));
      }
    }
    if (fromDay > toDay) throw fail(400, { code: 'INVALID_PERIOD', message: 'The period starts after it ends.' });

    let records = await this.records(null, parseDay(fromDay), parseDay(toDay));
    if (!(await this.schoolWide(actor))) {
      const year = await this.db.academicYear.findFirst({
        where: { startDate: { lte: parseDay(toDay)! }, endDate: { gte: parseDay(toDay)! } },
        select: { id: true },
      });
      const taught = year ? await this.sectionsTaught(actor, year.id) : new Set<string>();
      records = records.filter((r) => taught.has(r.sectionId));
    }
    const alerts = absenceAlerts(studentTotals(records));
    const students = alerts.length
      ? await this.db.student.findMany({
          where: { id: { in: alerts.map((a) => a.studentId) } },
          select: { id: true, firstName: true, lastName: true, matricule: true },
        })
      : [];
    const byId = new Map(students.map((s) => [s.id, s]));
    const latest = new Map<string, { day: string; section: string }>();
    for (const r of records) {
      const seen = latest.get(r.studentId);
      if (!seen || r.day > seen.day) latest.set(r.studentId, { day: r.day, section: r.section });
    }
    return {
      from: fromDay,
      to: toDay,
      period,
      rule: ABSENCE_ALERT,
      alerts: alerts
        .filter((a) => byId.has(a.studentId))
        .map((a) => {
          const s = byId.get(a.studentId)!;
          return {
            student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule },
            section: latest.get(a.studentId)?.section ?? '',
            days: a.days,
            absent: a.absent,
            excused: a.excused,
            late: a.late,
            absenceRate: a.absenceRate,
            level: a.level,
          };
        }),
    };
  }

  async totalsFor(studentIds: readonly string[], from: Date, to: Date): Promise<Map<string, Counts & { days: number }>> {
    if (studentIds.length === 0) return new Map();
    return studentTotals(await this.records(studentIds, from, to));
  }

  // ------------------------------------------------------------ writes

  async save(actor: AuthContext, dto: SaveRegisterDto, ip: string | null): Promise<RegisterView> {
    const tenantId = this.requireSchool();
    const day = this.dayOf(dto.day);
    const section = await this.findSection(dto.sectionId);
    const year = await this.yearOf(day);
    const wide = await this.schoolWide(actor);
    if (!wide) await this.assertTeaches(actor, section.id, year.id);
    const problem = checkRegisterDay(day, formatDay(todayOf()), wide);
    if (problem) throw fail(problem.code === 'FUTURE_DAY' ? 400 : 403, problem);

    const roster = await this.enrollment.rosterOf(section.id, year.id);
    if (roster.length === 0) throw fail(400, { code: 'EMPTY_SECTION', message: 'There is no student in this class.' });
    const planned = registerLines(
      roster.map((s) => s.studentId),
      dto.lines,
    );
    if (!planned.ok) throw fail(400, planned.problem);

    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const takenByName = user ? `${user.firstName} ${user.lastName}`.trim() : '';
    const dayDate = parseDay(day)!;
    const existing = await this.db.attendanceRegister.findFirst({ where: { sectionId: section.id, day: dayDate }, select: { id: true } });
    let registerId: string;
    if (existing) {
      registerId = existing.id;
      await this.db.attendanceRegister.update({ where: { id: registerId }, data: { takenByUserId: actor.userId, takenByName } });
      await this.db.attendanceRecord.deleteMany({ where: { registerId } });
    } else {
      const created = await this.db.attendanceRegister.create({
        data: { tenantId, sectionId: section.id, academicYearId: year.id, day: dayDate, takenByUserId: actor.userId, takenByName },
        select: { id: true },
      });
      registerId = created.id;
    }
    await this.db.attendanceRecord.createMany({
      data: planned.lines.map((l) => ({ tenantId, registerId, studentId: l.studentId, status: l.status, note: l.note })),
    });

    const counts = countStatuses(planned.lines.map((l) => l.status));
    await this.audit.record({
      action: existing ? 'attendance.register.corrected' : 'attendance.register.taken',
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entity: 'attendance_register',
      entityId: registerId,
      detail: { section: section.label, day, ...counts },
      ipAddress: ip,
    });
    return this.register(actor, section.id, day);
  }

  // ----------------------------------------------------------- helpers

  /** Records of the registers in the period, for these students (null: every student). */
  private async records(
    studentIds: readonly string[] | null,
    from: Date | null,
    to: Date | null,
  ): Promise<{ studentId: string; status: AttendanceStatus; note: string | null; day: string; section: string; sectionId: string }[]> {
    const dayFilter: { gte?: Date; lte?: Date } = {};
    if (from) dayFilter.gte = from;
    if (to) dayFilter.lte = to;
    const registers = await this.db.attendanceRegister.findMany({
      where: from || to ? { day: dayFilter } : {},
      select: { id: true, day: true, sectionId: true },
    });
    if (registers.length === 0) return [];
    const regById = new Map(registers.map((r) => [r.id, r]));
    const rows = await this.db.attendanceRecord.findMany({
      where: {
        ...(studentIds ? { studentId: { in: [...studentIds] } } : {}),
        registerId: { in: registers.map((r) => r.id) },
      },
      select: { studentId: true, status: true, note: true, registerId: true },
    });
    const labels = await this.sectionLabels();
    return rows.map((r) => {
      const reg = regById.get(r.registerId)!;
      return {
        studentId: r.studentId,
        status: r.status as AttendanceStatus,
        note: r.note,
        day: formatDay(new Date(reg.day)),
        section: labels.get(reg.sectionId) ?? '',
        sectionId: reg.sectionId,
      };
    });
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private async findSection(sectionId: string): Promise<{ id: string; label: string }> {
    const labels = await this.sectionLabels();
    const label = labels.get(sectionId);
    if (!label) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This section does not exist in your school.' });
    return { id: sectionId, label };
  }

  /** The academic year that contains the day. */
  private async yearOf(day: string): Promise<{ id: string; name: string }> {
    const date = parseDay(day)!;
    const year = await this.db.academicYear.findFirst({
      where: { startDate: { lte: date }, endDate: { gte: date } },
      select: { id: true, name: true },
    });
    if (!year) throw fail(400, { code: 'NO_YEAR_FOR_DAY', message: 'This day is not inside an academic year of your school.' });
    return year;
  }

  private dayOf(text?: string): string {
    if (!text) return formatDay(todayOf());
    this.parse(text, 'day');
    return text;
  }

  private parse(text: string, field: string): Date {
    const date = parseDay(text);
    if (!date) throw fail(400, { code: 'INVALID_DAY', message: `${field} is not a real date.` });
    return date;
  }

  private async schoolWide(actor: AuthContext): Promise<boolean> {
    return (await this.auth.permissionsOf(actor.userId)).has(SCHOOL_WIDE);
  }

  /** The sections where the caller teaches at least one subject this year. */
  private async sectionsTaught(actor: AuthContext, yearId: string): Promise<Set<string>> {
    const cells = await this.teaching.cellsOf(actor.userId, yearId);
    return new Set([...cells].map((key) => key.split('|')[0]));
  }

  private async assertTeaches(actor: AuthContext, sectionId: string, yearId: string): Promise<void> {
    if ((await this.sectionsTaught(actor, yearId)).has(sectionId)) return;
    throw fail(403, { code: 'NOT_YOUR_CLASS', message: 'Only a teacher of this class (or the administrator) can take its register.' });
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
