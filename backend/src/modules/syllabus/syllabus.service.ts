import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, toSectionList, today as todayOf, type Problem } from '../academic/academic-rules';
import type { CoverageDto, TopicDto, UpdateTopicDto } from './dto/syllabus.dto';
import { checkCoverage, checkOrder, checkTopic, csvCell, MAX_TOPICS, progress, type Progress } from './syllabus-rules';

export const SYLLABUS_PLAN = 'syllabus.plan.manage';
export const SYLLABUS_COVERAGE = 'syllabus.coverage.manage';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

interface TopicRow {
  id: string;
  academicYearId: string;
  classId: string;
  subjectId: string;
  termId: string | null;
  position: number;
  title: string;
  plannedDate: Date | null;
}

const TOPIC_SELECT = {
  id: true,
  academicYearId: true,
  classId: true,
  subjectId: true,
  termId: true,
  position: true,
  title: true,
  plannedDate: true,
} as const;

export interface TopicView {
  id: string;
  position: number;
  title: string;
  plannedDate: string | null;
  term: { id: string; name: string } | null;
}

export interface Year {
  id: string;
  name: string;
  start: string;
  end: string;
}

/**
 * Syllabus progress (module "syllabus", SRS FR-AC-02).
 * Whoever plans the curriculum (syllabus.plan.manage) lists the topics of a
 * subject for a class, with the date each should be reached. Every section
 * of the class shares the plan. The teacher assigned to a subject in a
 * section records when each topic is covered there (others need
 * syllabus.coverage.manage). Progress compares the topics covered with the
 * topics due by today; the report lists every section and subject and
 * downloads as CSV.
 */
@Injectable()
export class SyllabusService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // -------------------------------------------------------------- plan

  async plan(classId: string, subjectId: string, yearId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    await this.requireClassSubject(classId, subjectId);
    const [topics, terms, coverage, sections] = await Promise.all([
      this.topicsOf(year.id, classId, subjectId),
      this.termsOf(year.id),
      this.db.syllabusCoverage.findMany({ select: { topicId: true } }),
      this.db.section.findMany({ where: { classId }, select: { id: true } }),
    ]);
    const coveredIn = new Map<string, number>();
    for (const c of coverage) coveredIn.set(c.topicId, (coveredIn.get(c.topicId) ?? 0) + 1);
    return {
      year,
      terms: terms.map((t) => ({ id: t.id, name: t.name, start: t.start, end: t.end })),
      sections: sections.length,
      topics: topics.map((t) => ({ ...this.view(t, terms), coveredIn: coveredIn.get(t.id) ?? 0 })),
    };
  }

  async addTopic(actor: AuthContext, dto: TopicDto, ip: string | null): Promise<TopicView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    await this.requireClassSubject(dto.classId, dto.subjectId);
    const terms = await this.termsOf(year.id);
    const checked = this.checkTopicIn(dto, year, terms);
    const existing = await this.topicsOf(year.id, dto.classId, dto.subjectId);
    if (existing.length >= MAX_TOPICS) throw fail(409, { code: 'TOO_MANY_TOPICS', message: `A plan can hold at most ${MAX_TOPICS} topics.` });
    const row = (await this.db.syllabusTopic.create({
      data: {
        tenantId,
        academicYearId: year.id,
        classId: dto.classId,
        subjectId: dto.subjectId,
        termId: dto.termId ?? null,
        position: existing.length === 0 ? 1 : Math.max(...existing.map((t) => t.position)) + 1,
        title: checked.title,
        plannedDate: checked.plannedDate ? parseDay(checked.plannedDate) : null,
      },
      select: TOPIC_SELECT,
    })) as TopicRow;
    await this.audit.record({
      action: 'syllabus.topic.added',
      tenantId,
      actorUserId: actor.userId,
      entity: 'syllabus_topic',
      entityId: row.id,
      detail: { title: row.title, plannedDate: checked.plannedDate, year: year.name },
      ipAddress: ip,
    });
    return this.view(row, terms);
  }

  async updateTopic(actor: AuthContext, id: string, dto: UpdateTopicDto, ip: string | null): Promise<TopicView> {
    const tenantId = this.requireSchool();
    const before = await this.findTopic(id);
    const year = await this.findYear(before.academicYearId);
    const terms = await this.termsOf(year.id);
    const checked = this.checkTopicIn(dto, year, terms);
    const row = (await this.db.syllabusTopic.update({
      where: { id: before.id },
      data: { title: checked.title, termId: dto.termId ?? null, plannedDate: checked.plannedDate ? parseDay(checked.plannedDate) : null },
      select: TOPIC_SELECT,
    })) as TopicRow;
    await this.audit.record({
      action: 'syllabus.topic.updated',
      tenantId,
      actorUserId: actor.userId,
      entity: 'syllabus_topic',
      entityId: row.id,
      detail: {
        before: { title: before.title, plannedDate: before.plannedDate ? formatDay(before.plannedDate) : null },
        after: { title: row.title, plannedDate: checked.plannedDate },
      },
      ipAddress: ip,
    });
    return this.view(row, terms);
  }

  /** A topic already covered somewhere stays: removing it would rewrite history. */
  async removeTopic(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const topic = await this.findTopic(id);
    const covered = await this.db.syllabusCoverage.findMany({ where: { topicId: topic.id }, select: { id: true } });
    if (covered.length > 0) {
      throw fail(409, {
        code: 'TOPIC_COVERED',
        message: `This topic is already covered in ${covered.length} section${covered.length === 1 ? '' : 's'}; clear that first.`,
        sections: covered.length,
      });
    }
    await this.db.syllabusTopic.deleteMany({ where: { id: topic.id } });
    await this.audit.record({
      action: 'syllabus.topic.removed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'syllabus_topic',
      entityId: topic.id,
      detail: { title: topic.title },
      ipAddress: ip,
    });
    return { removed: true };
  }

  async reorder(actor: AuthContext, classId: string, subjectId: string, yearId: string | undefined, topicIds: string[], ip: string | null) {
    const tenantId = this.requireSchool();
    const year = await this.findYear(yearId);
    const topics = await this.topicsOf(year.id, classId, subjectId);
    const problem = checkOrder(
      topics.map((t) => t.id),
      topicIds,
    );
    if (problem) throw fail(400, problem);
    for (const [i, id] of topicIds.entries()) {
      const t = topics.find((x) => x.id === id);
      if (t && t.position !== i + 1) await this.db.syllabusTopic.update({ where: { id }, data: { position: i + 1 } });
    }
    await this.audit.record({
      action: 'syllabus.plan.reordered',
      tenantId,
      actorUserId: actor.userId,
      entity: 'syllabus_plan',
      entityId: null,
      detail: { classId, subjectId, year: year.name, topics: topicIds.length },
      ipAddress: ip,
    });
    return this.plan(classId, subjectId, year.id);
  }

  // ---------------------------------------------------------- coverage

  /** One section's progress in one subject, topic by topic. */
  async section(actor: AuthContext, sectionId: string, subjectId: string, yearId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const labels = await this.sectionLabels();
    const section = labels.get(sectionId);
    if (!section) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This class does not exist in your school.' });
    const subject = await this.requireClassSubject(section.classId, subjectId);
    const [topics, terms, coverage, teacherId, staff] = await Promise.all([
      this.topicsOf(year.id, section.classId, subjectId),
      this.termsOf(year.id),
      this.db.syllabusCoverage.findMany({
        where: { sectionId },
        select: { topicId: true, coveredOn: true, note: true, recordedByName: true },
      }),
      this.teacherOf(year.id, sectionId, subjectId),
      this.staffNames(),
    ]);
    const byTopic = new Map(coverage.map((c) => [c.topicId, c]));
    const today = formatDay(todayOf());
    const lines = topics.map((t) => {
      const c = byTopic.get(t.id);
      return {
        ...this.view(t, terms),
        coveredOn: c ? formatDay(c.coveredOn) : null,
        note: c?.note ?? null,
        recordedBy: c?.recordedByName ?? null,
      };
    });
    const states = lines.map((l) => ({ id: l.id, plannedDate: l.plannedDate, coveredOn: l.coveredOn }));
    return {
      year,
      today,
      section: { id: sectionId, label: section.label },
      subject,
      teacher: teacherId ? { id: teacherId, name: staff.get(teacherId) ?? '' } : null,
      canRecord: await this.mayRecord(actor, teacherId),
      progress: progress(states, today),
      terms: terms.map((term) => ({
        id: term.id,
        name: term.name,
        progress: progress(
          lines.filter((l) => l.term?.id === term.id).map((l) => ({ id: l.id, plannedDate: l.plannedDate, coveredOn: l.coveredOn })),
          today,
        ),
      })),
      topics: lines,
    };
  }

  async cover(actor: AuthContext, dto: CoverageDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const topic = await this.findTopic(dto.topicId);
    const year = await this.findYear(topic.academicYearId);
    const labels = await this.sectionLabels();
    const section = labels.get(dto.sectionId);
    if (!section || section.classId !== topic.classId) {
      throw fail(400, { code: 'SECTION_NOT_IN_CLASS', message: 'This topic belongs to the plan of another class.' });
    }
    await this.requireRecorder(actor, year.id, dto.sectionId, topic.subjectId);
    const problem = checkCoverage(dto.coveredOn, formatDay(todayOf()), year);
    if (problem) throw fail(400, problem);
    const note = dto.note?.trim() || null;
    const name = await this.userName(actor.userId);
    const existing = await this.db.syllabusCoverage.findFirst({ where: { topicId: topic.id, sectionId: dto.sectionId }, select: { id: true, coveredOn: true } });
    const data = { coveredOn: parseDay(dto.coveredOn)!, note, recordedById: actor.userId, recordedByName: name };
    if (existing) await this.db.syllabusCoverage.update({ where: { id: existing.id }, data });
    else await this.db.syllabusCoverage.create({ data: { tenantId, topicId: topic.id, sectionId: dto.sectionId, ...data } });
    await this.audit.record({
      action: 'syllabus.topic.covered',
      tenantId,
      actorUserId: actor.userId,
      entity: 'syllabus_topic',
      entityId: topic.id,
      detail: { class: section.label, topic: topic.title, coveredOn: dto.coveredOn, before: existing ? formatDay(existing.coveredOn) : null },
      ipAddress: ip,
    });
    return this.section(actor, dto.sectionId, topic.subjectId, year.id);
  }

  async uncover(actor: AuthContext, topicId: string, sectionId: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const topic = await this.findTopic(topicId);
    await this.requireRecorder(actor, topic.academicYearId, sectionId, topic.subjectId);
    const existing = await this.db.syllabusCoverage.findFirst({ where: { topicId, sectionId }, select: { id: true, coveredOn: true } });
    if (existing) {
      await this.db.syllabusCoverage.deleteMany({ where: { id: existing.id } });
      await this.audit.record({
        action: 'syllabus.topic.uncovered',
        tenantId,
        actorUserId: actor.userId,
        entity: 'syllabus_topic',
        entityId: topic.id,
        detail: { sectionId, topic: topic.title, was: formatDay(existing.coveredOn) },
        ipAddress: ip,
      });
    }
    return this.section(actor, sectionId, topic.subjectId, topic.academicYearId);
  }

  // ------------------------------------------------------------ report

  /** Every section and subject with a plan: where it stands today. */
  async report(yearId?: string, termId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const terms = await this.termsOf(year.id);
    if (termId && !terms.some((t) => t.id === termId)) throw fail(404, { code: 'TERM_NOT_FOUND', message: 'This term does not belong to the year.' });
    const topicRows = (await this.db.syllabusTopic.findMany({ where: { academicYearId: year.id }, select: TOPIC_SELECT })) as TopicRow[];
    const [coverage, sections, subjects, assignments, staff] = await Promise.all([
      this.db.syllabusCoverage.findMany({ select: { topicId: true, sectionId: true, coveredOn: true } }),
      this.sectionLabels(),
      this.subjectsById(),
      this.db.teacherAssignment.findMany({ where: { academicYearId: year.id }, select: { sectionId: true, subjectId: true, staffMemberId: true } }),
      this.staffNames(),
    ]);
    const topics = topicRows.filter((t) => !termId || t.termId === termId);
    const covered = new Map(coverage.map((c) => [`${c.topicId}:${c.sectionId}`, formatDay(c.coveredOn)]));
    const teacher = new Map(assignments.map((a) => [`${a.sectionId}:${a.subjectId}`, a.staffMemberId]));
    const today = formatDay(todayOf());
    const lines: {
      section: { id: string; label: string };
      subject: { id: string; code: string; name: string };
      teacher: string | null;
      progress: Progress;
    }[] = [];
    const pairs = new Map<string, { classId: string; subjectId: string }>();
    for (const t of topics) pairs.set(`${t.classId}:${t.subjectId}`, { classId: t.classId, subjectId: t.subjectId });
    for (const [sectionId, s] of sections) {
      for (const { classId, subjectId } of pairs.values()) {
        if (classId !== s.classId) continue;
        const states = topics
          .filter((t) => t.classId === classId && t.subjectId === subjectId)
          .map((t) => ({ id: t.id, plannedDate: t.plannedDate ? formatDay(t.plannedDate) : null, coveredOn: covered.get(`${t.id}:${sectionId}`) ?? null }));
        const subject = subjects.get(subjectId);
        const staffId = teacher.get(`${sectionId}:${subjectId}`);
        lines.push({
          section: { id: sectionId, label: s.label },
          subject: { id: subjectId, code: subject?.code ?? '', name: subject?.name ?? '' },
          teacher: staffId ? (staff.get(staffId) ?? null) : null,
          progress: progress(states, today),
        });
      }
    }
    lines.sort((a, b) => a.section.label.localeCompare(b.section.label) || a.subject.code.localeCompare(b.subject.code));
    const term = termId ? terms.find((t) => t.id === termId) : undefined;
    return {
      year,
      term: term ? { id: term.id, name: term.name, start: term.start, end: term.end } : null,
      today,
      lines,
      totals: {
        lines: lines.length,
        behind: lines.filter((l) => l.progress.pace === 'behind').length,
        onTrack: lines.filter((l) => l.progress.pace === 'on_track').length,
        ahead: lines.filter((l) => l.progress.pace === 'ahead').length,
      },
    };
  }

  /** The report as a CSV file (Excel opens it). */
  async reportCsv(yearId?: string, termId?: string): Promise<{ filename: string; body: string }> {
    const r = await this.report(yearId, termId);
    const head = ['Class', 'Subject', 'Teacher', 'Topics', 'Covered', 'Due by today', 'Overdue', 'Covered late', 'Covered %', 'Expected %', 'Pace'];
    const pace = { ahead: 'Ahead', on_track: 'On track', behind: 'Behind', not_planned: 'No dates' };
    const rows = r.lines.map((l) =>
      [
        l.section.label,
        `${l.subject.code} ${l.subject.name}`,
        l.teacher,
        l.progress.topics,
        l.progress.covered,
        l.progress.due,
        l.progress.overdue,
        l.progress.coveredLate,
        l.progress.percent,
        l.progress.expectedPercent,
        pace[l.progress.pace],
      ]
        .map(csvCell)
        .join(','),
    );
    const scope = r.term ? `${r.year.name}-${r.term.name}` : r.year.name;
    return {
      filename: `syllabus-progress-${scope.replace(/[^A-Za-z0-9-]+/g, '-')}-${r.today}.csv`,
      body: `﻿${[head.map(csvCell).join(','), ...rows].join('\r\n')}\r\n`,
    };
  }

  /**
   * The student portal's syllabus tracker (SRS FR-CM-05): for the signed-in
   * student's class this year, each subject with its progress and pace, and
   * its topics in order with the date each was covered. Only the student's
   * own class; nothing about other classes or teachers' notes.
   */
  async myClass(actor: AuthContext) {
    this.requireSchool();
    const year = await this.findYear();
    const student = (await this.db.student.findFirst({ where: { userId: actor.userId }, select: { id: true } })) as { id: string } | null;
    if (!student) throw fail(404, { code: 'NOT_A_STUDENT', message: 'This page is for students.' });
    const enrolment = (await this.db.enrollment.findFirst({
      where: { studentId: student.id, academicYearId: year.id, status: 'active' },
      select: { sectionId: true },
    })) as { sectionId: string } | null;
    if (!enrolment) return { year, section: null, today: formatDay(todayOf()), subjects: [] };
    const labels = await this.sectionLabels();
    const section = labels.get(enrolment.sectionId);
    if (!section) return { year, section: null, today: formatDay(todayOf()), subjects: [] };
    const [topicRows, coverage, subjects] = await Promise.all([
      this.db.syllabusTopic.findMany({ where: { academicYearId: year.id, classId: section.classId }, select: TOPIC_SELECT }) as Promise<TopicRow[]>,
      this.db.syllabusCoverage.findMany({ where: { sectionId: enrolment.sectionId }, select: { topicId: true, coveredOn: true } }) as Promise<{ topicId: string; coveredOn: Date }[]>,
      this.subjectsById(),
    ]);
    const covered = new Map(coverage.map((c) => [c.topicId, formatDay(c.coveredOn)]));
    const today = formatDay(todayOf());
    const bySubject = new Map<string, TopicRow[]>();
    for (const t of topicRows) bySubject.set(t.subjectId, [...(bySubject.get(t.subjectId) ?? []), t]);
    const lines = [...bySubject.entries()].map(([subjectId, topics]) => {
      const ordered = [...topics].sort((a, b) => a.position - b.position);
      const states = ordered.map((t) => ({ id: t.id, plannedDate: t.plannedDate ? formatDay(t.plannedDate) : null, coveredOn: covered.get(t.id) ?? null }));
      const subject = subjects.get(subjectId);
      return {
        subject: { id: subjectId, code: subject?.code ?? '', name: subject?.name ?? '' },
        progress: progress(states, today),
        topics: ordered.map((t, i) => ({ title: t.title, plannedDate: states[i].plannedDate, coveredOn: states[i].coveredOn })),
      };
    });
    lines.sort((a, b) => a.subject.name.localeCompare(b.subject.name));
    return { year, section: { id: enrolment.sectionId, label: section.label }, today, subjects: lines };
  }

  /** The signed-in teacher's classes and subjects with where each stands. */
  async mine(actor: AuthContext, yearId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const me = await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    if (!me) return { year, lines: [] };
    const mineKeys = new Set(
      (await this.db.teacherAssignment.findMany({ where: { academicYearId: year.id, staffMemberId: me.id }, select: { sectionId: true, subjectId: true } })).map(
        (a) => `${a.sectionId}:${a.subjectId}`,
      ),
    );
    const report = await this.report(year.id);
    const withPlan = new Set(report.lines.map((l) => `${l.section.id}:${l.subject.id}`));
    const labels = await this.sectionLabels();
    const subjects = await this.subjectsById();
    // assignments without a plan yet still show, with nothing to cover
    const extra = [...mineKeys]
      .filter((k) => !withPlan.has(k))
      .map((k) => {
        const [sectionId, subjectId] = k.split(':');
        const subject = subjects.get(subjectId);
        return {
          section: { id: sectionId, label: labels.get(sectionId)?.label ?? '' },
          subject: { id: subjectId, code: subject?.code ?? '', name: subject?.name ?? '' },
          teacher: null,
          progress: progress([], report.today),
        };
      });
    return {
      year,
      lines: [...report.lines.filter((l) => mineKeys.has(`${l.section.id}:${l.subject.id}`)), ...extra].sort(
        (a, b) => a.section.label.localeCompare(b.section.label) || a.subject.code.localeCompare(b.subject.code),
      ),
    };
  }

  // ----------------------------------------------------------- helpers

  private view(t: TopicRow, terms: readonly (Year & { id: string })[]): TopicView {
    const term = t.termId ? terms.find((x) => x.id === t.termId) : undefined;
    return {
      id: t.id,
      position: t.position,
      title: t.title,
      plannedDate: t.plannedDate ? formatDay(t.plannedDate) : null,
      term: term ? { id: term.id, name: term.name } : null,
    };
  }

  private checkTopicIn(dto: { title: string; plannedDate?: string | null; termId?: string | null }, year: Year, terms: readonly Year[]) {
    const term = dto.termId ? terms.find((t) => t.id === dto.termId) : undefined;
    if (dto.termId && !term) throw fail(404, { code: 'TERM_NOT_FOUND', message: 'This term does not belong to the year.' });
    const checked = checkTopic({ title: dto.title, plannedDate: dto.plannedDate }, term ?? year);
    if (!checked.ok) throw fail(400, checked.problem);
    return checked;
  }

  private async topicsOf(yearId: string, classId: string, subjectId: string): Promise<TopicRow[]> {
    const rows = (await this.db.syllabusTopic.findMany({ where: { academicYearId: yearId, classId, subjectId }, select: TOPIC_SELECT })) as TopicRow[];
    return rows.sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  }

  private async termsOf(yearId: string): Promise<(Year & { id: string })[]> {
    const rows = await this.db.term.findMany({ where: { academicYearId: yearId }, select: { id: true, name: true, startDate: true, endDate: true } });
    return rows
      .map((t) => ({ id: t.id, name: t.name, start: formatDay(t.startDate), end: formatDay(t.endDate) }))
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  private async findTopic(id: string): Promise<TopicRow> {
    const row = (await this.db.syllabusTopic.findFirst({ where: { id }, select: TOPIC_SELECT })) as TopicRow | null;
    if (!row) throw fail(404, { code: 'TOPIC_NOT_FOUND', message: 'This topic does not exist in your school.' });
    return row;
  }

  private async requireClassSubject(classId: string, subjectId: string): Promise<{ id: string; code: string; name: string }> {
    const [link, subject] = await Promise.all([
      this.db.classSubject.findFirst({ where: { classId, subjectId }, select: { subjectId: true } }),
      this.db.subject.findFirst({ where: { id: subjectId }, select: { id: true, code: true, name: true } }),
    ]);
    if (!subject) throw fail(404, { code: 'SUBJECT_NOT_FOUND', message: 'This subject does not exist in your school.' });
    if (!link) throw fail(400, { code: 'SUBJECT_NOT_IN_CLASS', message: `${subject.name} is not taught in this class.` });
    return subject;
  }

  private async teacherOf(yearId: string, sectionId: string, subjectId: string): Promise<string | null> {
    const a = await this.db.teacherAssignment.findFirst({ where: { academicYearId: yearId, sectionId, subjectId }, select: { staffMemberId: true } });
    return a?.staffMemberId ?? null;
  }

  /** The assigned teacher, or anyone with syllabus.coverage.manage. */
  private async mayRecord(actor: AuthContext, teacherId: string | null): Promise<boolean> {
    if ((await this.auth.permissionsOf(actor.userId)).has(SYLLABUS_COVERAGE)) return true;
    if (!teacherId) return false;
    const me = await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    return me?.id === teacherId;
  }

  private async requireRecorder(actor: AuthContext, yearId: string, sectionId: string, subjectId: string) {
    if (!(await this.mayRecord(actor, await this.teacherOf(yearId, sectionId, subjectId)))) {
      throw fail(403, { code: 'NOT_YOUR_CLASS', message: 'Only the teacher of this subject in this class can record its progress.' });
    }
  }

  private async sectionLabels(): Promise<Map<string, { classId: string; label: string }>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    const labels = new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
    return new Map(sections.map((s) => [s.id, { classId: s.classId, label: labels.get(s.id) ?? s.name }]));
  }

  private async subjectsById(): Promise<Map<string, { code: string; name: string }>> {
    const rows = await this.db.subject.findMany({ select: { id: true, code: true, name: true } });
    return new Map(rows.map((s) => [s.id, { code: s.code, name: s.name }]));
  }

  private async staffNames(): Promise<Map<string, string>> {
    const rows = await this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((s) => [s.id, `${s.firstName} ${s.lastName}`]));
  }

  private async userName(userId: string): Promise<string | null> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : null;
  }

  private async findYear(yearId?: string): Promise<Year> {
    const row = yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true, startDate: true, endDate: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true, endDate: true } });
    if (!row) {
      throw yearId
        ? fail(404, { code: 'YEAR_NOT_FOUND', message: 'This academic year does not exist in your school.' })
        : fail(400, { code: 'YEAR_REQUIRED', message: 'There is no current academic year. Choose a year.' });
    }
    return { id: row.id, name: row.name, start: formatDay(row.startDate), end: formatDay(row.endDate) };
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
