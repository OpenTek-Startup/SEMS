import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { sameCode, verificationCode } from '../../core/security/secret-box';
import { DataKeys } from '../../core/security/data-keys.service';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, toSectionList, today as todayOf } from '../academic/academic-rules';
import type { Problem } from '../staff/staff-rules';
import { passedSubjects, transcriptNumber, transcriptTotals, transcriptYear, type TranscriptTotals, type TranscriptYear } from './results-rules';
import { ResultsService } from './results.service';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

export interface TranscriptView {
  school: { name: string; type: string };
  student: { id: string; fullName: string; matricule: string; dateOfBirth: string | null; placeOfBirth: string | null };
  grading: { scale: number; passMark: number; gpa: boolean };
  years: TranscriptYear[];
  totals: TranscriptTotals;
  /** the day it was produced (issued transcripts: the day of issue) */
  asOf: string;
}

export interface IssuedTranscriptView {
  id: string;
  number: string;
  issuedOn: string;
  issuedBy: string;
  transcript: TranscriptView;
  verification: { code: string; school: string };
  voided: { at: string; by: string; reason: string } | null;
}

type IssueRow = {
  id: string;
  studentId: string;
  number: string;
  issuedOn: Date;
  snapshot: unknown;
  issuedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
};

const ISSUE_SELECT = { id: true, studentId: true, number: true, issuedOn: true, snapshot: true, issuedByName: true, voidedAt: true, voidedByName: true, voidReason: true } as const;

/**
 * Official transcripts (SRS FR-AC-05) and the prerequisite check
 * (FR-AC-01). A transcript lists every academic year a student was enrolled,
 * from the PUBLISHED term results only. Issuing freezes it, gives it a
 * number and a verification code that anyone can check on the public page
 * (like receipts); an issued transcript is voided, never deleted.
 */
@Injectable()
export class TranscriptsService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly results: ResultsService,
    private readonly keys: DataKeys,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  /** The transcript as it stands today (not official until issued). */
  async live(studentId: string): Promise<TranscriptView> {
    this.requireSchool();
    const student = (await this.db.student.findFirst({
      where: { id: studentId },
      select: { id: true, firstName: true, lastName: true, matricule: true, dateOfBirth: true, placeOfBirth: true },
    })) as { id: string; firstName: string; lastName: string; matricule: string; dateOfBirth: Date | null; placeOfBirth: string | null } | null;
    if (!student) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    const profile = await this.results.profile();
    const years = (await this.yearsOf([studentId])).get(studentId) ?? [];
    const tenant = currentTenant();
    return {
      school: { name: tenant?.name ?? '', type: tenant?.type ?? '' },
      student: {
        id: student.id,
        fullName: `${student.lastName} ${student.firstName}`,
        matricule: student.matricule,
        dateOfBirth: student.dateOfBirth ? formatDay(new Date(student.dateOfBirth)) : null,
        placeOfBirth: student.placeOfBirth,
      },
      grading: { scale: profile.scale, passMark: profile.passMark, gpa: profile.gpa },
      years: years.map(({ startDate: _s, ...y }) => y),
      totals: transcriptTotals(years, profile),
      asOf: formatDay(todayOf()),
    };
  }

  async issue(actor: AuthContext, studentId: string, ip: string | null): Promise<IssuedTranscriptView> {
    const tenantId = this.requireSchool();
    const transcript = await this.live(studentId);
    if (transcript.years.length === 0) {
      throw fail(409, { code: 'NOTHING_PUBLISHED', message: `${transcript.student.fullName} has no published results yet: publish term results before issuing a transcript.` });
    }
    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const by = user ? `${user.firstName} ${user.lastName}` : 'Unknown';
    const today = todayOf();
    const series = today.getUTCFullYear();
    const prefix = `TR-${series}-`;
    const numbers = ((await this.db.transcriptIssue.findMany({ select: { number: true } })) as { number: string }[]).map((r) => r.number).filter((n) => n.startsWith(prefix));
    const next = numbers.reduce((max, n) => Math.max(max, Number(n.slice(prefix.length)) || 0), 0) + 1;
    const number = transcriptNumber(series, next);
    const snapshot = { ...transcript, asOf: formatDay(today) };
    const row = (await this.db.transcriptIssue.create({
      data: { tenantId, studentId, number, issuedOn: today, snapshot: snapshot as unknown as Prisma.InputJsonValue, issuedById: actor.userId, issuedByName: by },
      select: ISSUE_SELECT,
    })) as IssueRow;
    await this.audit.record({
      action: 'results.transcript.issued',
      tenantId,
      actorUserId: actor.userId,
      entity: 'transcript',
      entityId: row.id,
      detail: { number, student: transcript.student.fullName, years: transcript.years.length },
      ipAddress: ip,
    });
    return this.view(row);
  }

  async issued(studentId?: string) {
    this.requireSchool();
    const rows = (await this.db.transcriptIssue.findMany({ where: studentId ? { studentId } : {}, select: ISSUE_SELECT })) as IssueRow[];
    return rows
      .sort((a, b) => b.number.localeCompare(a.number))
      .map((r) => {
        const t = r.snapshot as TranscriptView;
        return { id: r.id, number: r.number, issuedOn: formatDay(new Date(r.issuedOn)), issuedBy: r.issuedByName, student: { id: r.studentId, fullName: t.student.fullName, matricule: t.student.matricule }, years: t.years.length, voided: r.voidedAt !== null };
      });
  }

  async get(id: string): Promise<IssuedTranscriptView> {
    this.requireSchool();
    const row = (await this.db.transcriptIssue.findFirst({ where: { id }, select: ISSUE_SELECT })) as IssueRow | null;
    if (!row) throw fail(404, { code: 'TRANSCRIPT_NOT_FOUND', message: 'This transcript does not exist in your school.' });
    return this.view(row);
  }

  async void(actor: AuthContext, id: string, reason: string, ip: string | null): Promise<IssuedTranscriptView> {
    const tenantId = this.requireSchool();
    const row = (await this.db.transcriptIssue.findFirst({ where: { id }, select: ISSUE_SELECT })) as IssueRow | null;
    if (!row) throw fail(404, { code: 'TRANSCRIPT_NOT_FOUND', message: 'This transcript does not exist in your school.' });
    if (row.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: `Transcript ${row.number} is already voided.` });
    const why = reason.trim().replace(/\s+/g, ' ');
    if (why.length < 10) throw fail(400, { code: 'REASON_REQUIRED', message: 'Give the reason for voiding this transcript (at least 10 characters).' });
    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    await this.db.transcriptIssue.update({ where: { id }, data: { voidedAt: new Date(), voidedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown', voidReason: why } });
    await this.audit.record({ action: 'results.transcript.voided', tenantId, actorUserId: actor.userId, entity: 'transcript', entityId: id, detail: { number: row.number, reason: why }, ipAddress: ip });
    return this.get(id);
  }

  /**
   * Public check: the number and code printed on a transcript give back who
   * it was issued to, when, and its totals, so a university or an employer can
   * trust a printed copy. A voided transcript says so.
   */
  async check(number: string, code: string) {
    this.requireSchool();
    const row = (await this.db.transcriptIssue.findFirst({ where: { number: number.trim().toUpperCase() }, select: ISSUE_SELECT })) as IssueRow | null;
    if (!row || !sameCode(code, this.code(row))) return { valid: false as const };
    const t = row.snapshot as TranscriptView;
    return {
      valid: true as const,
      number: row.number,
      issuedOn: formatDay(new Date(row.issuedOn)),
      student: { fullName: t.student.fullName, matricule: t.student.matricule },
      years: t.years.map((y) => y.year.name),
      average: t.totals.average,
      cgpa: t.totals.cgpa,
      voided: row.voidedAt !== null,
    };
  }

  /**
   * Prerequisites (FR-AC-01): the students of a section who have not passed,
   * in an earlier year, a subject that one of their class's subjects requires.
   */
  async prerequisiteGaps(sectionId: string, yearId?: string) {
    this.requireSchool();
    const year = (yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true, startDate: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true } })) as { id: string; name: string; startDate: Date } | null;
    if (!year) throw fail(404, { code: 'YEAR_NOT_FOUND', message: 'Choose an academic year.' });
    const section = (await this.db.section.findFirst({ where: { id: sectionId }, select: { id: true, classId: true } })) as { id: string; classId: string } | null;
    if (!section) throw fail(404, { code: 'SECTION_NOT_FOUND', message: 'This section does not exist in your school.' });
    const [classSubjects, rules, subjects, enrollments] = await Promise.all([
      this.db.classSubject.findMany({ where: { classId: section.classId }, select: { subjectId: true } }) as Promise<{ subjectId: string }[]>,
      this.db.subjectPrerequisite.findMany({ select: { subjectId: true, requiresId: true } }) as Promise<{ subjectId: string; requiresId: string }[]>,
      this.db.subject.findMany({ select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
      this.db.enrollment.findMany({ where: { academicYearId: year.id, sectionId, status: 'active' }, select: { studentId: true } }) as Promise<{ studentId: string }[]>,
    ]);
    const name = new Map(subjects.map((s) => [s.id, s.name]));
    const taught = new Set(classSubjects.map((c) => c.subjectId));
    const needed = rules.filter((r) => taught.has(r.subjectId));
    if (needed.length === 0 || enrollments.length === 0) return { year: { id: year.id, name: year.name }, rules: 0, students: [] };
    const ids = enrollments.map((e) => e.studentId);
    const [students, history] = await Promise.all([
      this.db.student.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, matricule: true } }) as Promise<
        { id: string; firstName: string; lastName: string; matricule: string }[]
      >,
      this.yearsOf(ids),
    ]);
    const start = formatDay(new Date(year.startDate));
    const out = [];
    for (const s of students) {
      const passed = passedSubjects(history.get(s.id) ?? [], start);
      const missing = needed.filter((r) => !passed.has(r.requiresId)).map((r) => ({ subject: name.get(r.subjectId) ?? '', requires: name.get(r.requiresId) ?? '' }));
      if (missing.length) out.push({ student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule }, missing });
    }
    out.sort((a, b) => a.student.fullName.localeCompare(b.student.fullName));
    return { year: { id: year.id, name: year.name }, rules: needed.length, students: out };
  }

  // ------------------------------------------------------------- helpers

  /** Each student's transcript years, oldest first: one per year with an enrollment (the active one, else the latest). */
  private async yearsOf(studentIds: string[]): Promise<Map<string, (TranscriptYear & { startDate: string })[]>> {
    const out = new Map<string, (TranscriptYear & { startDate: string })[]>();
    if (studentIds.length === 0) return out;
    const [enrollments, years, labels, profile] = await Promise.all([
      this.db.enrollment.findMany({ where: { studentId: { in: studentIds } }, select: { studentId: true, academicYearId: true, sectionId: true, status: true, enrolledOn: true } }) as Promise<
        { studentId: string; academicYearId: string; sectionId: string; status: string; enrolledOn: Date }[]
      >,
      this.db.academicYear.findMany({ select: { id: true, name: true, startDate: true } }) as Promise<{ id: string; name: string; startDate: Date }[]>,
      this.sectionLabels(),
      this.results.profile(),
    ]);
    const cache = new Map<string, Awaited<ReturnType<ResultsService['publishedTerms']>>>();
    const sortedYears = [...years].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
    for (const studentId of studentIds) {
      const mine: (TranscriptYear & { startDate: string })[] = [];
      for (const y of sortedYears) {
        const rows = enrollments.filter((e) => e.studentId === studentId && e.academicYearId === y.id);
        if (rows.length === 0) continue;
        const e = rows.find((r) => r.status === 'active') ?? [...rows].sort((a, b) => new Date(b.enrolledOn).getTime() - new Date(a.enrolledOn).getTime())[0];
        const key = `${y.id}|${e.sectionId}`;
        if (!cache.has(key)) cache.set(key, await this.results.publishedTerms(y.id, e.sectionId));
        const ty = transcriptYear({ id: y.id, name: y.name }, labels.get(e.sectionId) ?? '', cache.get(key)!, studentId, profile);
        if (ty) mine.push({ ...ty, startDate: formatDay(new Date(y.startDate)) });
      }
      out.set(studentId, mine);
    }
    return out;
  }

  private view(r: IssueRow): IssuedTranscriptView {
    return {
      id: r.id,
      number: r.number,
      issuedOn: formatDay(new Date(r.issuedOn)),
      issuedBy: r.issuedByName,
      transcript: r.snapshot as TranscriptView,
      verification: { code: this.code(r), school: currentTenant()?.slug ?? '' },
      voided: r.voidedAt ? { at: new Date(r.voidedAt).toISOString(), by: r.voidedByName ?? '', reason: r.voidReason ?? '' } : null,
    };
  }

  private code(r: IssueRow): string {
    const t = r.snapshot as TranscriptView;
    return verificationCode(this.keys.key('transcript'), [currentTenantId() ?? '', r.number, r.studentId, formatDay(new Date(r.issuedOn)), t.totals.average ?? '', t.totals.cgpa ?? '']);
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
