import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import type { Problem } from '../academic/academic-rules';
import { cellKey, TeachingService } from '../teaching/teaching.service';
import type { AssignmentDto, CreateAssignmentDto } from './dto/homework.dto';
import { canSubmit, checkAnswer, checkAssignment, checkGrade, checkPublish, isLate, stateOf, summarise, type WorkState } from './homework-rules';

export const HW_MANAGE = 'homework.assignment.manage';
export const HW_OVERSEE = 'homework.oversee';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

const NOT_FOUND: Problem = { code: 'ASSIGNMENT_NOT_FOUND', message: 'This work does not exist in your school.' };

interface AssignmentRow {
  id: string;
  academicYearId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  instructions: string;
  bookReference: string | null;
  links: string[];
  dueAt: Date;
  maxScore: number | null;
  allowLate: boolean;
  status: string;
  createdById: string;
  createdByName: string;
  publishedAt: Date | null;
}

interface SubmissionRow {
  id: string;
  assignmentId: string;
  studentId: string;
  text: string | null;
  link: string | null;
  onPaper: boolean;
  submittedAt: Date | null;
  late: boolean;
  score: number | null;
  feedback: string | null;
  gradedAt: Date | null;
  gradedByName: string | null;
}

const A_SELECT = {
  id: true,
  academicYearId: true,
  sectionId: true,
  subjectId: true,
  title: true,
  instructions: true,
  bookReference: true,
  links: true,
  dueAt: true,
  maxScore: true,
  allowLate: true,
  status: true,
  createdById: true,
  createdByName: true,
  publishedAt: true,
} as const;

const S_SELECT = {
  id: true,
  assignmentId: true,
  studentId: true,
  text: true,
  link: true,
  onPaper: true,
  submittedAt: true,
  late: true,
  score: true,
  feedback: true,
  gradedAt: true,
  gradedByName: true,
} as const;

export interface AssignmentView {
  id: string;
  title: string;
  instructions: string;
  bookReference: string | null;
  links: string[];
  dueAt: string;
  maxScore: number | null;
  allowLate: boolean;
  status: string;
  section: { id: string; label: string };
  subject: { id: string; name: string };
  setBy: string;
  publishedAt: string | null;
}

export interface SubmissionView {
  text: string | null;
  link: string | null;
  onPaper: boolean;
  submittedAt: string | null;
  late: boolean;
  score: number | null;
  feedback: string | null;
  gradedAt: string | null;
  gradedBy: string | null;
}

export interface StudentWork extends AssignmentView {
  state: WorkState;
  submission: SubmissionView | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function submissionView(s: SubmissionRow | null | undefined): SubmissionView | null {
  if (!s) return null;
  return {
    text: s.text,
    link: s.link,
    onPaper: s.onPaper,
    submittedAt: iso(s.submittedAt),
    late: s.late,
    score: s.score,
    feedback: s.feedback,
    gradedAt: iso(s.gradedAt),
    gradedBy: s.gradedByName,
  };
}

/**
 * Homework and assignments (module "homework", SRS FR-AC-04).
 * Teachers (homework.assignment.manage) set work for the subjects and
 * sections they teach; homework.oversee (head of department, administrator)
 * covers every class. Students hand in from their portal; parents follow
 * their children's work. Answers are text or a link to a file; textbook
 * pages are a reference on the work.
 */
@Injectable()
export class HomeworkService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly teaching: TeachingService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // -------------------------------------------------------------- teachers

  /** The work of the classes the caller teaches (or of every class), newest deadline first, with counts. */
  async list(actor: AuthContext, filter: { sectionId?: string; subjectId?: string }) {
    this.requireSchool();
    const year = await this.currentYear();
    const scope = await this.scope(actor, year.id);
    const rows = ((await this.db.assignment.findMany({
      where: { academicYearId: year.id, ...(filter.sectionId ? { sectionId: filter.sectionId } : {}), ...(filter.subjectId ? { subjectId: filter.subjectId } : {}) },
      select: A_SELECT,
    })) as AssignmentRow[]).filter((a) => !scope || scope.has(cellKey(a.sectionId, a.subjectId)));
    const labels = await this.labels(rows);
    const subs = rows.length
      ? ((await this.db.assignmentSubmission.findMany({ where: { assignmentId: { in: rows.map((r) => r.id) } }, select: S_SELECT })) as SubmissionRow[])
      : [];
    const rosters = await this.rosters(year.id, [...new Set(rows.map((r) => r.sectionId))]);
    return rows
      .map((a) => {
        const roster = rosters.get(a.sectionId) ?? [];
        const lines = roster.map((studentId) => subs.find((s) => s.assignmentId === a.id && s.studentId === studentId) ?? null);
        return {
          ...this.view(a, labels),
          summary: summarise(
            lines.map((s) => ({ submittedAt: s?.submittedAt ?? null, late: s?.late ?? false, score: s?.score ?? null, gradedAt: s?.gradedAt ?? null })),
            a.maxScore,
          ),
        };
      })
      .sort((x, y) => y.dueAt.localeCompare(x.dueAt));
  }

  /** The classes and subjects the caller may set work for. */
  async classes(actor: AuthContext) {
    this.requireSchool();
    const year = await this.currentYear();
    const scope = await this.scope(actor, year.id);
    const cells = (await this.db.teacherAssignment.findMany({ where: { academicYearId: year.id }, select: { sectionId: true, subjectId: true } })) as { sectionId: string; subjectId: string }[];
    const mine = [...new Map(cells.filter((c) => !scope || scope.has(cellKey(c.sectionId, c.subjectId))).map((c) => [cellKey(c.sectionId, c.subjectId), c])).values()];
    const labels = await this.labels(mine);
    return mine
      .map((c) => ({ section: { id: c.sectionId, label: labels.sections.get(c.sectionId) ?? '' }, subject: { id: c.subjectId, name: labels.subjects.get(c.subjectId) ?? '' } }))
      .sort((a, b) => a.section.label.localeCompare(b.section.label) || a.subject.name.localeCompare(b.subject.name));
  }

  async create(actor: AuthContext, dto: CreateAssignmentDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const year = await this.currentYear();
    await this.assertOwn(actor, year.id, dto.sectionId, dto.subjectId);
    const checked = checkAssignment(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    const name = await this.userName(actor.userId);
    const row = (await this.db.assignment.create({
      data: { tenantId, academicYearId: year.id, sectionId: dto.sectionId, subjectId: dto.subjectId, ...checked.value, status: 'draft', createdById: actor.userId, createdByName: name },
      select: A_SELECT,
    })) as AssignmentRow;
    await this.log(actor, 'homework.created', row, ip);
    return this.detail(actor, row.id);
  }

  async update(actor: AuthContext, id: string, dto: AssignmentDto, ip: string | null) {
    const row = await this.ownAssignment(actor, id);
    if (row.status === 'closed') throw fail(409, { code: 'CLOSED', message: 'This work is closed; it can no longer change.' });
    const checked = checkAssignment(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    if (checked.value.maxScore !== row.maxScore) {
      const graded = await this.db.assignmentSubmission.count({ where: { assignmentId: id, gradedAt: { not: null } } });
      if (graded > 0) throw fail(409, { code: 'ALREADY_GRADED', message: 'Some answers are graded: the maximum score can no longer change.' });
    }
    await this.db.assignment.update({ where: { id }, data: checked.value });
    await this.log(actor, 'homework.updated', row, ip);
    return this.detail(actor, id);
  }

  async publish(actor: AuthContext, id: string, ip: string | null) {
    const row = await this.ownAssignment(actor, id);
    if (row.status !== 'draft') throw fail(409, { code: 'NOT_DRAFT', message: 'This work is already published.' });
    const problem = checkPublish(row.dueAt, new Date());
    if (problem) throw fail(400, problem);
    await this.db.assignment.update({ where: { id }, data: { status: 'published', publishedAt: new Date() } });
    await this.log(actor, 'homework.published', row, ip);
    return this.detail(actor, id);
  }

  /** No more answers; grading goes on. */
  async close(actor: AuthContext, id: string, ip: string | null) {
    const row = await this.ownAssignment(actor, id);
    if (row.status !== 'published') throw fail(409, { code: 'NOT_PUBLISHED', message: 'Only published work can be closed.' });
    await this.db.assignment.update({ where: { id }, data: { status: 'closed' } });
    await this.log(actor, 'homework.closed', row, ip);
    return this.detail(actor, id);
  }

  /** A draft, or published work nobody has answered yet. */
  async remove(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const row = await this.ownAssignment(actor, id);
    const answers = await this.db.assignmentSubmission.count({ where: { assignmentId: id } });
    if (answers > 0) throw fail(409, { code: 'HAS_ANSWERS', message: 'Students have answered this work: close it instead of deleting it.' });
    await this.db.assignment.deleteMany({ where: { id } });
    await this.log(actor, 'homework.deleted', row, ip);
    return { removed: true };
  }

  /** The work with every student of the section and where they stand. */
  async detail(actor: AuthContext, id: string) {
    const a = await this.ownAssignment(actor, id);
    const labels = await this.labels([a]);
    const roster = (await this.rosters(a.academicYearId, [a.sectionId])).get(a.sectionId) ?? [];
    const [students, subs] = await Promise.all([
      roster.length
        ? (this.db.student.findMany({ where: { id: { in: roster } }, select: { id: true, firstName: true, lastName: true, matricule: true } }) as Promise<
            { id: string; firstName: string; lastName: string; matricule: string }[]
          >)
        : Promise.resolve([]),
      this.db.assignmentSubmission.findMany({ where: { assignmentId: id }, select: S_SELECT }) as Promise<SubmissionRow[]>,
    ]);
    const now = new Date();
    const lines = students
      .map((s) => {
        const sub = subs.find((x) => x.studentId === s.id) ?? null;
        return { student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule }, state: stateOf(a, sub, now), submission: submissionView(sub) };
      })
      .sort((x, y) => x.student.fullName.localeCompare(y.student.fullName));
    return {
      assignment: this.view(a, labels),
      summary: summarise(
        lines.map((l) => ({
          submittedAt: l.submission?.submittedAt ? new Date(l.submission.submittedAt) : null,
          late: l.submission?.late ?? false,
          score: l.submission?.score ?? null,
          gradedAt: l.submission?.gradedAt ? new Date(l.submission.gradedAt) : null,
        })),
        a.maxScore,
      ),
      students: lines,
    };
  }

  /** Grades a student's work (or work handed in on paper). */
  async grade(actor: AuthContext, id: string, studentId: string, input: { score?: number | null; feedback?: string | null }) {
    const tenantId = this.requireSchool();
    const a = await this.ownAssignment(actor, id);
    if (a.status === 'draft') throw fail(409, { code: 'NOT_PUBLISHED', message: 'Publish the work before grading it.' });
    const roster = (await this.rosters(a.academicYearId, [a.sectionId])).get(a.sectionId) ?? [];
    if (!roster.includes(studentId)) throw fail(404, { code: 'STUDENT_NOT_IN_CLASS', message: 'This student is not in this class.' });
    const checked = checkGrade(input, a.maxScore);
    if (!checked.ok) throw fail(400, checked.problem);
    const by = await this.userName(actor.userId);
    const now = new Date();
    const existing = (await this.db.assignmentSubmission.findFirst({ where: { assignmentId: id, studentId }, select: S_SELECT })) as SubmissionRow | null;
    if (existing) {
      await this.db.assignmentSubmission.update({ where: { id: existing.id }, data: { score: checked.score, feedback: checked.feedback, gradedAt: now, gradedByName: by } });
    } else {
      await this.db.assignmentSubmission.create({
        data: { tenantId, assignmentId: id, studentId, onPaper: true, submittedAt: now, late: false, score: checked.score, feedback: checked.feedback, gradedAt: now, gradedByName: by },
      });
    }
    return this.detail(actor, id);
  }

  // -------------------------------------------------------------- students

  /** The signed-in student's work: published work of their class this year, soonest deadline first. */
  async mine(actor: AuthContext): Promise<StudentWork[]> {
    this.requireSchool();
    const own = await this.db.student.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    if (!own) throw fail(404, { code: 'NO_STUDENT_RECORD', message: 'Your account is not linked to a student record.' });
    return this.workOf(own.id);
  }

  /** A student hands in (or replaces) their answer. */
  async submit(actor: AuthContext, id: string, input: { text?: string | null; link?: string | null }): Promise<StudentWork> {
    const tenantId = this.requireSchool();
    const own = await this.db.student.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    if (!own) throw fail(404, { code: 'NO_STUDENT_RECORD', message: 'Your account is not linked to a student record.' });
    const a = (await this.db.assignment.findFirst({ where: { id }, select: A_SELECT })) as AssignmentRow | null;
    const section = a ? await this.sectionOf(own.id, a.academicYearId) : null;
    if (!a || a.status === 'draft' || section !== a.sectionId) throw fail(404, NOT_FOUND);
    const existing = (await this.db.assignmentSubmission.findFirst({ where: { assignmentId: id, studentId: own.id }, select: S_SELECT })) as SubmissionRow | null;
    const now = new Date();
    const problem = canSubmit(a, Boolean(existing?.gradedAt), now);
    if (problem) throw fail(409, problem);
    const answer = checkAnswer(input);
    if (!answer.ok) throw fail(400, answer.problem);
    const data = { text: answer.text, link: answer.link, onPaper: false, submittedAt: now, late: isLate(a.dueAt, now) };
    if (existing) await this.db.assignmentSubmission.update({ where: { id: existing.id }, data });
    else await this.db.assignmentSubmission.create({ data: { tenantId, assignmentId: id, studentId: own.id, ...data } });
    return (await this.workOf(own.id)).find((w) => w.id === id)!;
  }

  // --------------------------------------------------------------- parents

  /** Each linked child's work, for the parent portal. */
  async children(actor: AuthContext) {
    this.requireSchool();
    const links = (await this.db.guardianLink.findMany({ where: { userId: actor.userId }, select: { studentId: true } })) as { studentId: string }[];
    const students = links.length
      ? ((await this.db.student.findMany({ where: { id: { in: links.map((l) => l.studentId) } }, select: { id: true, firstName: true, lastName: true } })) as {
          id: string;
          firstName: string;
          lastName: string;
        }[])
      : [];
    const out = [];
    for (const s of students.sort((a, b) => a.lastName.localeCompare(b.lastName))) {
      out.push({ student: { id: s.id, fullName: `${s.lastName} ${s.firstName}` }, work: await this.workOf(s.id) });
    }
    return out;
  }

  // ------------------------------------------------------------- helpers

  private async workOf(studentId: string): Promise<StudentWork[]> {
    const year = await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (!year) return [];
    const sectionId = await this.sectionOf(studentId, year.id);
    if (!sectionId) return [];
    const rows = ((await this.db.assignment.findMany({ where: { academicYearId: year.id, sectionId }, select: A_SELECT })) as AssignmentRow[]).filter((a) => a.status !== 'draft');
    if (rows.length === 0) return [];
    const [labels, subs] = await Promise.all([
      this.labels(rows),
      this.db.assignmentSubmission.findMany({ where: { studentId, assignmentId: { in: rows.map((r) => r.id) } }, select: S_SELECT }) as Promise<SubmissionRow[]>,
    ]);
    const now = new Date();
    const order: Record<WorkState, number> = { todo: 0, late: 1, submitted: 1, missed: 2, graded: 3 };
    return rows
      .map((a) => {
        const sub = subs.find((s) => s.assignmentId === a.id) ?? null;
        return { ...this.view(a, labels), state: stateOf(a, sub, now), submission: submissionView(sub) };
      })
      .sort((x, y) => order[x.state] - order[y.state] || x.dueAt.localeCompare(y.dueAt));
  }

  private async sectionOf(studentId: string, yearId: string): Promise<string | null> {
    const e = (await this.db.enrollment.findFirst({ where: { academicYearId: yearId, studentId, status: 'active' }, select: { sectionId: true } })) as { sectionId: string } | null;
    return e?.sectionId ?? null;
  }

  private async rosters(yearId: string, sectionIds: string[]): Promise<Map<string, string[]>> {
    if (sectionIds.length === 0) return new Map();
    const rows = (await this.db.enrollment.findMany({ where: { academicYearId: yearId, status: 'active', sectionId: { in: sectionIds } }, select: { sectionId: true, studentId: true } })) as {
      sectionId: string;
      studentId: string;
    }[];
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.sectionId, [...(out.get(r.sectionId) ?? []), r.studentId]);
    return out;
  }

  private async ownAssignment(actor: AuthContext, id: string): Promise<AssignmentRow> {
    this.requireSchool();
    const row = (await this.db.assignment.findFirst({ where: { id }, select: A_SELECT })) as AssignmentRow | null;
    if (!row) throw fail(404, NOT_FOUND);
    await this.assertOwn(actor, row.academicYearId, row.sectionId, row.subjectId);
    return row;
  }

  private async scope(actor: AuthContext, yearId: string): Promise<Set<string> | null> {
    if ((await this.auth.permissionsOf(actor.userId)).has(HW_OVERSEE)) return null;
    return this.teaching.cellsOf(actor.userId, yearId);
  }

  private async assertOwn(actor: AuthContext, yearId: string, sectionId: string, subjectId: string) {
    const scope = await this.scope(actor, yearId);
    if (!scope || scope.has(cellKey(sectionId, subjectId))) return;
    throw fail(403, { code: 'NOT_YOUR_CLASS', message: 'Only the teacher of this subject in this class (or a supervisor) can do this.' });
  }

  private async labels(rows: { sectionId: string; subjectId: string }[]) {
    const sectionIds = [...new Set(rows.map((r) => r.sectionId))];
    const subjectIds = [...new Set(rows.map((r) => r.subjectId))];
    const [sections, subjects] = await Promise.all([
      sectionIds.length ? (this.db.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, name: true, classId: true } }) as Promise<{ id: string; name: string; classId: string }[]>) : Promise.resolve([]),
      subjectIds.length ? (this.db.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>) : Promise.resolve([]),
    ]);
    const classIds = [...new Set(sections.map((s) => s.classId))];
    const classes = classIds.length ? ((await this.db.schoolClass.findMany({ where: { id: { in: classIds } }, select: { id: true, name: true } })) as { id: string; name: string }[]) : [];
    return {
      sections: new Map(sections.map((s) => [s.id, `${classes.find((c) => c.id === s.classId)?.name ?? ''} ${s.name}`.trim()])),
      subjects: new Map(subjects.map((s) => [s.id, s.name])),
    };
  }

  private view(a: AssignmentRow, labels: { sections: Map<string, string>; subjects: Map<string, string> }): AssignmentView {
    return {
      id: a.id,
      title: a.title,
      instructions: a.instructions,
      bookReference: a.bookReference,
      links: a.links ?? [],
      dueAt: a.dueAt.toISOString(),
      maxScore: a.maxScore,
      allowLate: a.allowLate,
      status: a.status,
      section: { id: a.sectionId, label: labels.sections.get(a.sectionId) ?? '' },
      subject: { id: a.subjectId, name: labels.subjects.get(a.subjectId) ?? '' },
      setBy: a.createdByName,
      publishedAt: iso(a.publishedAt),
    };
  }

  private async currentYear(): Promise<{ id: string }> {
    const year = (await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } })) as { id: string } | null;
    if (!year) throw fail(409, { code: 'NO_CURRENT_YEAR', message: 'Set the current academic year first.' });
    return year;
  }

  private async userName(userId: string): Promise<string> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : 'Unknown';
  }

  private async log(actor: AuthContext, action: string, a: AssignmentRow, ip: string | null) {
    await this.audit.record({
      action,
      tenantId: currentTenantId(),
      actorUserId: actor.userId,
      entity: 'assignment',
      entityId: a.id,
      detail: { title: a.title, sectionId: a.sectionId, subjectId: a.subjectId },
      ipAddress: ip,
    });
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
