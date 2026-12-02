import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { toSectionList, type Problem } from '../academic/academic-rules';
import type { PeriodDto, SlotDto } from './dto/timetable.dto';
import {
  checkPeriods,
  checkSlot,
  DAY_NAMES,
  DAYS,
  DEFAULT_PERIODS,
  weeklyLoad,
  type PeriodInput,
  type PeriodKind,
  type SlotRow,
} from './timetable-rules';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

/** Monday to Friday, plus Saturday when a class has lessons on it. */
const WEEKDAYS = [1, 2, 3, 4, 5];

export interface PeriodsView {
  year: { id: string; name: string };
  /** false: the school has not set its own yet, these are the defaults */
  saved: boolean;
  periods: PeriodInput[];
}

export interface SlotView {
  id: string;
  day: number;
  period: number;
  subject: { id: string; code: string; name: string };
  teacher: { id: string; name: string } | null;
  section: { id: string; label: string };
  room: string | null;
}

export interface GridView {
  year: { id: string; name: string };
  days: { day: number; name: string }[];
  periods: PeriodInput[];
  slots: SlotView[];
}

/**
 * The weekly timetable (module "timetable", SRS FR-AC-03): the bell times of
 * the year, and the lessons of each class in them. A lesson's teacher is the
 * one assigned to the subject in that class (Academic structure → Teachers).
 * Teachers and rooms cannot be in two places at once.
 */
@Injectable()
export class TimetableService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------ periods

  async periods(yearId?: string): Promise<PeriodsView> {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const saved = await this.savedPeriods(year.id);
    return { year, saved: saved.length > 0, periods: saved.length > 0 ? saved : DEFAULT_PERIODS };
  }

  /** Replaces the bell times of the year. A period with lessons in it cannot disappear or become a break. */
  async savePeriods(actor: AuthContext, yearId: string | undefined, input: PeriodDto[], ip: string | null): Promise<PeriodsView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(yearId);
    const checked = checkPeriods(input.map((p) => ({ number: p.number, start: p.start, end: p.end, kind: p.kind, label: p.label ?? null })));
    if (!checked.ok) throw fail(400, checked.problem);
    const used = new Set((await this.slotRows(year.id)).map((s) => s.period));
    for (const n of used) {
      const p = checked.periods.find((x) => x.number === n);
      if (!p || p.kind !== 'lesson') {
        throw fail(409, {
          code: 'PERIOD_IN_USE',
          message: `Period ${n} has lessons in the timetable. Move or clear them before removing it or making it a break.`,
          period: n,
        });
      }
    }
    await this.db.timetablePeriod.deleteMany({ where: { academicYearId: year.id } });
    await this.db.timetablePeriod.createMany({
      data: checked.periods.map((p) => ({
        tenantId,
        academicYearId: year.id,
        number: p.number,
        startTime: p.start,
        endTime: p.end,
        kind: p.kind,
        label: p.label ?? null,
      })),
    });
    await this.audit.record({
      action: 'timetable.periods.saved',
      tenantId,
      actorUserId: actor.userId,
      entity: 'academic_year',
      entityId: year.id,
      detail: { year: year.name, periods: checked.periods.length, lessons: checked.periods.filter((p) => p.kind === 'lesson').length },
      ipAddress: ip,
    });
    return this.periods(year.id);
  }

  // -------------------------------------------------------------- grids

  /** One class's week, and how many lessons each subject has. */
  async section(sectionId: string, yearId?: string): Promise<GridView & { section: { id: string; label: string }; load: { subjectId: string; code: string; name: string; lessons: number; teacher: string | null }[] }> {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const labels = await this.sectionLabels();
    const section = labels.get(sectionId);
    if (!section) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This class does not exist in your school.' });
    const rows = (await this.slotRows(year.id)).filter((s) => s.sectionId === sectionId);
    const views = await this.views(rows, labels);
    const classSubjects = await this.db.classSubject.findMany({ where: { classId: section.classId }, select: { subjectId: true } });
    const subjects = await this.subjectsById();
    const teachers = await this.assignedTeachers(year.id, sectionId);
    const staff = await this.staffNames();
    const count = weeklyLoad(rows);
    return {
      ...(await this.frame(year, rows)),
      section: { id: sectionId, label: section.label },
      slots: views,
      load: classSubjects
        .map((cs) => {
          const subject = subjects.get(cs.subjectId);
          const t = teachers.get(cs.subjectId);
          return {
            subjectId: cs.subjectId,
            code: subject?.code ?? '',
            name: subject?.name ?? '',
            lessons: count.get(cs.subjectId) ?? 0,
            teacher: t ? (staff.get(t) ?? null) : null,
          };
        })
        .sort((a, b) => a.code.localeCompare(b.code)),
    };
  }

  /** A teacher's week across every class (their own when no staff member is given). */
  async teacher(actor: AuthContext, staffMemberId?: string, yearId?: string): Promise<GridView & { teacher: { id: string; name: string } | null }> {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const staffRow = staffMemberId
      ? await this.db.staffMember.findFirst({ where: { id: staffMemberId }, select: { id: true, firstName: true, lastName: true } })
      : await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: { id: true, firstName: true, lastName: true } });
    if (staffMemberId && !staffRow) throw fail(404, { code: 'STAFF_NOT_FOUND', message: 'This staff member does not exist in your school.' });
    const rows = staffRow ? (await this.slotRows(year.id)).filter((s) => s.staffMemberId === staffRow.id) : [];
    return {
      ...(await this.frame(year, rows)),
      teacher: staffRow ? { id: staffRow.id, name: `${staffRow.firstName} ${staffRow.lastName}` } : null,
      slots: await this.views(rows, await this.sectionLabels()),
    };
  }

  // -------------------------------------------------------------- slots

  /** Puts a subject in a cell of a class's week (replacing what was there). */
  async setSlot(actor: AuthContext, dto: SlotDto, ip: string | null): Promise<SlotView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const labels = await this.sectionLabels();
    const section = labels.get(dto.sectionId);
    if (!section) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This class does not exist in your school.' });
    const subjects = await this.subjectsById();
    const subject = subjects.get(dto.subjectId);
    if (!subject) throw fail(404, { code: 'SUBJECT_NOT_FOUND', message: 'This subject does not exist in your school.' });
    const classSubjects = await this.db.classSubject.findMany({ where: { classId: section.classId }, select: { subjectId: true } });
    const staffMemberId = (await this.assignedTeachers(year.id, dto.sectionId)).get(dto.subjectId) ?? null;
    const room = dto.room?.trim().replace(/\s+/g, ' ') || null;
    const slots = await this.slotRows(year.id);
    const problem = checkSlot(
      { sectionId: dto.sectionId, day: dto.day, period: dto.period, subjectId: dto.subjectId, staffMemberId, room },
      { periods: await this.periodsOf(year.id), days: [...DAYS], classSubjects: new Set(classSubjects.map((c) => c.subjectId)), slots },
    );
    if (problem) {
      const status = problem.code === 'TEACHER_BUSY' || problem.code === 'ROOM_BUSY' ? 409 : 400;
      const other = typeof problem.sectionId === 'string' ? labels.get(problem.sectionId)?.label : undefined;
      throw fail(status, other ? { ...problem, message: `${problem.message.replace(/\.$/, '')} (${other}).`, with: other } : problem);
    }
    const before = slots.find((s) => s.sectionId === dto.sectionId && s.day === dto.day && s.period === dto.period);
    if (before) await this.db.timetableSlot.deleteMany({ where: { id: before.id } });
    const row = await this.db.timetableSlot.create({
      data: { tenantId, academicYearId: year.id, sectionId: dto.sectionId, day: dto.day, period: dto.period, subjectId: dto.subjectId, staffMemberId, room },
      select: { id: true },
    });
    await this.audit.record({
      action: 'timetable.slot.set',
      tenantId,
      actorUserId: actor.userId,
      entity: 'timetable_slot',
      entityId: row.id,
      detail: {
        class: section.label,
        day: DAY_NAMES[dto.day],
        period: dto.period,
        subject: subject.code,
        room,
        replaced: before ? (subjects.get(before.subjectId)?.code ?? null) : null,
      },
      ipAddress: ip,
    });
    const [view] = await this.views([{ id: row.id, sectionId: dto.sectionId, day: dto.day, period: dto.period, subjectId: dto.subjectId, staffMemberId, room }], labels);
    return view;
  }

  async clearSlot(actor: AuthContext, sectionId: string, day: number, period: number, yearId: string | undefined, ip: string | null): Promise<{ cleared: boolean }> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(yearId);
    const slot = (await this.slotRows(year.id)).find((s) => s.sectionId === sectionId && s.day === day && s.period === period);
    if (!slot) return { cleared: false };
    await this.db.timetableSlot.deleteMany({ where: { id: slot.id } });
    const labels = await this.sectionLabels();
    await this.audit.record({
      action: 'timetable.slot.cleared',
      tenantId,
      actorUserId: actor.userId,
      entity: 'timetable_slot',
      entityId: slot.id,
      detail: { class: labels.get(sectionId)?.label ?? sectionId, day: DAY_NAMES[day], period },
      ipAddress: ip,
    });
    return { cleared: true };
  }

  // ----------------------------------------------------------- helpers

  private async frame(year: { id: string; name: string }, rows: readonly SlotRow[]) {
    const days = rows.some((s) => s.day === 6) ? [...WEEKDAYS, 6] : WEEKDAYS;
    return { year, days: days.map((d) => ({ day: d, name: DAY_NAMES[d] })), periods: await this.periodsOf(year.id), slots: [] as SlotView[] };
  }

  private async savedPeriods(yearId: string): Promise<PeriodInput[]> {
    const rows = await this.db.timetablePeriod.findMany({
      where: { academicYearId: yearId },
      select: { number: true, startTime: true, endTime: true, kind: true, label: true },
    });
    return rows
      .map((r) => ({ number: r.number, start: r.startTime, end: r.endTime, kind: r.kind as PeriodKind, label: r.label }))
      .sort((a, b) => a.number - b.number);
  }

  /** The saved bell times, or the defaults while the school has none. */
  private async periodsOf(yearId: string): Promise<PeriodInput[]> {
    const saved = await this.savedPeriods(yearId);
    return saved.length > 0 ? saved : DEFAULT_PERIODS;
  }

  private async slotRows(yearId: string): Promise<SlotRow[]> {
    const rows = await this.db.timetableSlot.findMany({
      where: { academicYearId: yearId },
      select: { id: true, sectionId: true, day: true, period: true, subjectId: true, staffMemberId: true, room: true },
    });
    return rows.map((r) => ({ ...r }));
  }

  private async views(rows: readonly SlotRow[], labels: Map<string, { classId: string; label: string }>): Promise<SlotView[]> {
    if (rows.length === 0) return [];
    const [subjects, staff] = await Promise.all([this.subjectsById(), this.staffNames()]);
    return [...rows]
      .sort((a, b) => a.day - b.day || a.period - b.period || (labels.get(a.sectionId)?.label ?? '').localeCompare(labels.get(b.sectionId)?.label ?? ''))
      .map((r) => {
        const subject = subjects.get(r.subjectId);
        return {
          id: r.id,
          day: r.day,
          period: r.period,
          subject: { id: r.subjectId, code: subject?.code ?? '', name: subject?.name ?? '' },
          teacher: r.staffMemberId ? { id: r.staffMemberId, name: staff.get(r.staffMemberId) ?? '' } : null,
          section: { id: r.sectionId, label: labels.get(r.sectionId)?.label ?? '' },
          room: r.room,
        };
      });
  }

  /** subjectId -> staff member assigned to it in this section and year. */
  private async assignedTeachers(yearId: string, sectionId: string): Promise<Map<string, string>> {
    const rows = await this.db.teacherAssignment.findMany({
      where: { academicYearId: yearId, sectionId },
      select: { subjectId: true, staffMemberId: true },
    });
    return new Map(rows.map((r) => [r.subjectId, r.staffMemberId]));
  }

  private async subjectsById(): Promise<Map<string, { code: string; name: string }>> {
    const rows = await this.db.subject.findMany({ select: { id: true, code: true, name: true } });
    return new Map(rows.map((s) => [s.id, { code: s.code, name: s.name }]));
  }

  private async staffNames(): Promise<Map<string, string>> {
    const rows = await this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((s) => [s.id, `${s.firstName} ${s.lastName}`]));
  }

  /** sectionId -> its class and label ("Form 1 A"). */
  private async sectionLabels(): Promise<Map<string, { classId: string; label: string }>> {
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
