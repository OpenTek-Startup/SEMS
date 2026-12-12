import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, toSectionList, today as todayOf, type Problem } from '../academic/academic-rules';
import { EnrollmentService } from '../enrollment/enrollment.service';
import { cellKey, TeachingService } from '../teaching/teaching.service';
import { DEFAULT_PERIODS, type PeriodInput } from '../timetable/timetable-rules';
import {
  checkRegisterDay,
  countStatuses,
  lessonsBySubject,
  registerLines,
  skippedLessons,
  weekday,
  type AttendanceStatus,
  type Counts,
  type SubjectAttendance,
} from './attendance-rules';
import type { SaveLessonDto } from './dto/lessons.dto';

type Status = 400 | 403 | 404;

function fail(status: Status, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  return new BadRequestException(problem);
}

const SCHOOL_WIDE = 'attendance.register.edit_late';

interface Slot {
  sectionId: string;
  day: number;
  period: number;
  subjectId: string;
  staffMemberId: string | null;
  room: string | null;
}

export interface LessonView {
  section: { id: string; label: string };
  period: number;
  start: string | null;
  end: string | null;
  subject: { id: string; name: string };
  teacher: string | null;
  room: string | null;
  taken: { by: string; at: string; counts: Counts } | null;
}

export interface LessonRegisterView extends Omit<LessonView, 'taken'> {
  year: { id: string; name: string };
  day: string;
  taken: { by: string; at: string } | null;
  editable: boolean;
  reason: string | null;
  lines: { studentId: string; matricule: string; fullName: string; status: AttendanceStatus; note: string | null; daily: AttendanceStatus | null }[];
  counts: Counts;
}

export interface StudentLessonsView {
  student: { id: string; fullName: string; matricule: string };
  from: string;
  to: string;
  subjects: (SubjectAttendance & { name: string })[];
  skipped: { day: string; period: number; subject: string }[];
}

/**
 * Lesson registers (SRS FR-AC-07, period level). Each lesson of the
 * timetable can have its own register, taken by the teacher of that lesson
 * (holders of attendance.register.edit_late: any lesson, also past days).
 * The daily register stays the record of the school day; lesson registers
 * show who missed which lesson, and the lessons skipped by students who were
 * at school that day.
 */
@Injectable()
export class LessonsService {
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

  /** The lessons of a day: the caller's (teachers), or every lesson of the school (edit_late), with whether each register is taken. */
  async lessons(actor: AuthContext, dayText?: string): Promise<{ day: string; weekday: number; lessons: LessonView[] }> {
    this.requireSchool();
    const day = this.dayOf(dayText);
    const year = await this.yearOf(day);
    const wd = weekday(day);
    let slots = (await this.db.timetableSlot.findMany({
      where: { academicYearId: year.id, day: wd },
      select: { sectionId: true, day: true, period: true, subjectId: true, staffMemberId: true, room: true },
    })) as Slot[];
    if (!(await this.wide(actor))) {
      const mine = await this.mine(actor, year.id);
      slots = slots.filter((s) => this.isMine(mine, s));
    }
    const [labels, subjects, staff, periods, registers] = await Promise.all([
      this.sectionLabels(),
      this.subjects(),
      this.staffNames(),
      this.periods(year.id),
      this.db.lessonRegister.findMany({ where: { day: parseDay(day)! }, select: { id: true, sectionId: true, period: true, takenByName: true, updatedAt: true } }) as Promise<
        { id: string; sectionId: string; period: number; takenByName: string; updatedAt: Date }[]
      >,
    ]);
    const records = registers.length
      ? ((await this.db.lessonAttendance.findMany({ where: { registerId: { in: registers.map((r) => r.id) } }, select: { registerId: true, status: true } })) as {
          registerId: string;
          status: AttendanceStatus;
        }[])
      : [];
    const lessons = slots
      .map((s) => {
        const reg = registers.find((r) => r.sectionId === s.sectionId && r.period === s.period);
        const p = periods.find((x) => x.number === s.period);
        return {
          section: { id: s.sectionId, label: labels.get(s.sectionId) ?? '' },
          period: s.period,
          start: p?.start ?? null,
          end: p?.end ?? null,
          subject: { id: s.subjectId, name: subjects.get(s.subjectId) ?? '' },
          teacher: s.staffMemberId ? (staff.get(s.staffMemberId) ?? null) : null,
          room: s.room,
          taken: reg
            ? { by: reg.takenByName, at: new Date(reg.updatedAt).toISOString(), counts: countStatuses(records.filter((x) => x.registerId === reg.id).map((x) => x.status)) }
            : null,
        };
      })
      .sort((a, b) => a.period - b.period || a.section.label.localeCompare(b.section.label));
    return { day, weekday: wd, lessons };
  }

  /** The register of one lesson: the class list, each student's status, and their status on the day's register. */
  async register(actor: AuthContext, sectionId: string, period: number, dayText?: string): Promise<LessonRegisterView> {
    this.requireSchool();
    const day = this.dayOf(dayText);
    const year = await this.yearOf(day);
    const { slot, wide } = await this.lessonOf(actor, year.id, sectionId, day, period);
    const roster = await this.enrollment.rosterOf(sectionId, year.id);
    const dayDate = parseDay(day)!;
    const [saved, labels, subjects, staff, periods, dailyRegister] = await Promise.all([
      this.db.lessonRegister.findFirst({ where: { sectionId, day: dayDate, period }, select: { id: true, takenByName: true, updatedAt: true } }) as Promise<{
        id: string;
        takenByName: string;
        updatedAt: Date;
      } | null>,
      this.sectionLabels(),
      this.subjects(),
      this.staffNames(),
      this.periods(year.id),
      this.db.attendanceRegister.findFirst({ where: { sectionId, day: dayDate }, select: { id: true } }) as Promise<{ id: string } | null>,
    ]);
    const records = saved
      ? ((await this.db.lessonAttendance.findMany({ where: { registerId: saved.id }, select: { studentId: true, status: true, note: true } })) as {
          studentId: string;
          status: AttendanceStatus;
          note: string | null;
        }[])
      : [];
    const daily = dailyRegister
      ? ((await this.db.attendanceRecord.findMany({ where: { registerId: dailyRegister.id }, select: { studentId: true, status: true } })) as { studentId: string; status: AttendanceStatus }[])
      : [];
    const lines = roster.map((s) => {
      const r = records.find((x) => x.studentId === s.studentId);
      return {
        studentId: s.studentId,
        matricule: s.matricule,
        fullName: s.fullName,
        status: r?.status ?? 'present',
        note: r?.note ?? null,
        daily: dailyRegister ? (daily.find((x) => x.studentId === s.studentId)?.status ?? 'present') : null,
      };
    });
    const problem = checkRegisterDay(day, formatDay(todayOf()), wide);
    const p = periods.find((x) => x.number === period);
    return {
      section: { id: sectionId, label: labels.get(sectionId) ?? '' },
      year,
      day,
      period,
      start: p?.start ?? null,
      end: p?.end ?? null,
      subject: { id: slot.subjectId, name: subjects.get(slot.subjectId) ?? '' },
      teacher: slot.staffMemberId ? (staff.get(slot.staffMemberId) ?? null) : null,
      room: slot.room,
      taken: saved ? { by: saved.takenByName, at: new Date(saved.updatedAt).toISOString() } : null,
      editable: problem === null,
      reason: problem?.message ?? null,
      lines,
      counts: countStatuses(lines.map((l) => l.status)),
    };
  }

  async save(actor: AuthContext, dto: SaveLessonDto, ip: string | null): Promise<LessonRegisterView> {
    const tenantId = this.requireSchool();
    const day = this.dayOf(dto.day);
    const year = await this.yearOf(day);
    const { slot, wide } = await this.lessonOf(actor, year.id, dto.sectionId, day, dto.period);
    const problem = checkRegisterDay(day, formatDay(todayOf()), wide);
    if (problem) throw fail(problem.code === 'FUTURE_DAY' ? 400 : 403, problem);
    const roster = await this.enrollment.rosterOf(dto.sectionId, year.id);
    if (roster.length === 0) throw fail(400, { code: 'EMPTY_SECTION', message: 'There is no student in this class.' });
    const planned = registerLines(
      roster.map((s) => s.studentId),
      dto.lines,
    );
    if (!planned.ok) throw fail(400, planned.problem);

    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const takenByName = user ? `${user.firstName} ${user.lastName}`.trim() : '';
    const dayDate = parseDay(day)!;
    const existing = (await this.db.lessonRegister.findFirst({ where: { sectionId: dto.sectionId, day: dayDate, period: dto.period }, select: { id: true } })) as { id: string } | null;
    let registerId: string;
    if (existing) {
      registerId = existing.id;
      await this.db.lessonRegister.update({ where: { id: registerId }, data: { takenByUserId: actor.userId, takenByName, subjectId: slot.subjectId } });
      await this.db.lessonAttendance.deleteMany({ where: { registerId } });
    } else {
      const created = (await this.db.lessonRegister.create({
        data: { tenantId, academicYearId: year.id, sectionId: dto.sectionId, subjectId: slot.subjectId, day: dayDate, period: dto.period, takenByUserId: actor.userId, takenByName },
        select: { id: true },
      })) as { id: string };
      registerId = created.id;
    }
    await this.db.lessonAttendance.createMany({
      data: planned.lines.map((l) => ({ tenantId, registerId, studentId: l.studentId, status: l.status, note: l.note })),
    });
    const counts = countStatuses(planned.lines.map((l) => l.status));
    await this.audit.record({
      action: existing ? 'attendance.lesson.corrected' : 'attendance.lesson.taken',
      tenantId,
      actorUserId: actor.userId,
      entity: 'lesson_register',
      entityId: registerId,
      detail: { sectionId: dto.sectionId, day, period: dto.period, subjectId: slot.subjectId, ...counts },
      ipAddress: ip,
    });
    return this.register(actor, dto.sectionId, dto.period, day);
  }

  /** A student's lessons by subject, and the lessons skipped on days they were at school (the current year by default). */
  async student(studentId: string, from?: string, to?: string): Promise<StudentLessonsView> {
    this.requireSchool();
    const row = (await this.db.student.findFirst({ where: { id: studentId }, select: { id: true, firstName: true, lastName: true, matricule: true } })) as {
      id: string;
      firstName: string;
      lastName: string;
      matricule: string;
    } | null;
    if (!row) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    const current = (await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { startDate: true } })) as { startDate: Date } | null;
    const fromDay = from ?? (current ? formatDay(new Date(current.startDate)) : formatDay(todayOf()));
    const toDay = to ?? formatDay(todayOf());
    const range = { gte: this.parse(fromDay, 'from'), lte: this.parse(toDay, 'to') };

    const mine = (await this.db.lessonAttendance.findMany({ where: { studentId }, select: { registerId: true, status: true } })) as { registerId: string; status: AttendanceStatus }[];
    const registers = mine.length
      ? ((await this.db.lessonRegister.findMany({
          where: { id: { in: mine.map((m) => m.registerId) }, day: range },
          select: { id: true, subjectId: true, day: true, period: true },
        })) as { id: string; subjectId: string; day: Date; period: number }[])
      : [];
    const lessons = registers.map((r) => ({
      subjectId: r.subjectId,
      day: formatDay(new Date(r.day)),
      period: r.period,
      status: mine.find((m) => m.registerId === r.id)!.status,
    }));
    const daily = new Map<string, AttendanceStatus>();
    if (lessons.length) {
      const dailyRegs = (await this.db.attendanceRegister.findMany({ where: { day: range }, select: { id: true, day: true } })) as { id: string; day: Date }[];
      const dailyRecs = dailyRegs.length
        ? ((await this.db.attendanceRecord.findMany({ where: { studentId, registerId: { in: dailyRegs.map((d) => d.id) } }, select: { registerId: true, status: true } })) as {
            registerId: string;
            status: AttendanceStatus;
          }[])
        : [];
      for (const r of dailyRecs) {
        const reg = dailyRegs.find((d) => d.id === r.registerId);
        if (reg) daily.set(formatDay(new Date(reg.day)), r.status);
      }
    }
    const names = await this.subjects();
    return {
      student: { id: row.id, fullName: `${row.lastName} ${row.firstName}`, matricule: row.matricule },
      from: fromDay,
      to: toDay,
      subjects: lessonsBySubject(lessons).map((s) => ({ ...s, name: names.get(s.subjectId) ?? '' })),
      skipped: skippedLessons(daily, lessons).map((l) => ({ day: l.day, period: l.period, subject: names.get(l.subjectId) ?? '' })),
    };
  }

  // ------------------------------------------------------------ helpers

  /** The timetable lesson of a section at a period on that day, and whether the caller may take its register. */
  private async lessonOf(actor: AuthContext, yearId: string, sectionId: string, day: string, period: number): Promise<{ slot: Slot; wide: boolean }> {
    const slot = (await this.db.timetableSlot.findFirst({
      where: { academicYearId: yearId, sectionId, day: weekday(day), period },
      select: { sectionId: true, day: true, period: true, subjectId: true, staffMemberId: true, room: true },
    })) as Slot | null;
    if (!slot) throw fail(404, { code: 'NO_LESSON', message: 'The timetable has no lesson for this class at this period on that day.' });
    const wide = await this.wide(actor);
    if (!wide && !this.isMine(await this.mine(actor, yearId), slot)) {
      throw fail(403, { code: 'NOT_YOUR_LESSON', message: 'Only the teacher of this lesson (or the administrator) can take its register.' });
    }
    return { slot, wide };
  }

  private async mine(actor: AuthContext, yearId: string): Promise<{ staffId: string | null; cells: Set<string> }> {
    const staff = (await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: { id: true } })) as { id: string } | null;
    return { staffId: staff?.id ?? null, cells: await this.teaching.cellsOf(actor.userId, yearId) };
  }

  /** The lesson is the caller's: they are its teacher in the timetable, or they teach that subject to that class. */
  private isMine(mine: { staffId: string | null; cells: Set<string> }, s: Slot): boolean {
    return (mine.staffId !== null && s.staffMemberId === mine.staffId) || mine.cells.has(cellKey(s.sectionId, s.subjectId));
  }

  private async wide(actor: AuthContext): Promise<boolean> {
    return (await this.auth.permissionsOf(actor.userId)).has(SCHOOL_WIDE);
  }

  private async periods(yearId: string): Promise<PeriodInput[]> {
    const rows = (await this.db.timetablePeriod.findMany({ where: { academicYearId: yearId }, select: { number: true, startTime: true, endTime: true, kind: true } })) as {
      number: number;
      startTime: string;
      endTime: string;
      kind: string;
    }[];
    return rows.length ? rows.map((r) => ({ number: r.number, start: r.startTime, end: r.endTime, kind: r.kind as PeriodInput['kind'] })) : DEFAULT_PERIODS;
  }

  private async subjects(): Promise<Map<string, string>> {
    const rows = (await this.db.subject.findMany({ select: { id: true, name: true } })) as { id: string; name: string }[];
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async staffNames(): Promise<Map<string, string>> {
    const rows = (await this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true } })) as { id: string; firstName: string; lastName: string }[];
    return new Map(rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`]));
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private async yearOf(day: string): Promise<{ id: string; name: string }> {
    const date = parseDay(day)!;
    const year = (await this.db.academicYear.findFirst({ where: { startDate: { lte: date }, endDate: { gte: date } }, select: { id: true, name: true } })) as {
      id: string;
      name: string;
    } | null;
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

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
