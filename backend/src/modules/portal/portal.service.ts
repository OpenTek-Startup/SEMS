import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { AuditService } from '../../core/audit/audit.service';
import { normalizeEmail } from '../../core/auth/auth-rules';
import type { AuthContext } from '../../core/auth/auth.types';
import { ModuleRegistryService } from '../../core/modules/module-registry.service';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { today as todayOf, toSectionList } from '../academic/academic-rules';
import { attendanceRate } from '../attendance/attendance-rules';
import { AttendanceService } from '../attendance/attendance.service';
import { FinanceService } from '../finance/finance.service';
import type { Balance } from '../finance/finance-rules';
import type { GradingSummary, ReportCardData, StudentResult, TermResults } from '../results/results-rules';
import { ResultsService, type SectionResults } from '../results/results.service';
import type { Problem } from '../staff/staff-rules';
import { generateTemporaryPassword } from '../users/user-rules';
import { TimetableService } from '../timetable/timetable.service';
import type { GuardianDto } from './dto/portal.dto';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

export interface GuardianView {
  userId: string;
  fullName: string;
  email: string;
  relationship: string | null;
  status: string;
  /** never signed in yet */
  pending: boolean;
}

export interface ChildTerm {
  termId: string;
  name: string;
  publishedAt: string;
  sectionId: string;
  average: number | null;
  rank: number | null;
  classified: number;
  classAverage: number | null;
  passed: boolean;
  appreciation: string | null;
  gpa: number | null;
  credits: { attempted: number; earned: number } | null;
  grading: GradingSummary | null;
}

export interface ChildView {
  student: { id: string; fullName: string; matricule: string; gender: string };
  relationship: string | null;
  year: { id: string; name: string } | null;
  section: { id: string; label: string } | null;
  /** published results only, oldest term first (null: the Results module is off) */
  results: ChildTerm[] | null;
  /** this year so far (null: the Attendance module is off) */
  attendance: { present: number; absent: number; late: number; excused: number; days: number; rate: number | null } | null;
  /** this year (null: the Finance module is off) */
  fees:
    | (Balance & {
        /** fees before awards and the sibling discount */
        gross: number;
        reduced: number;
        /** each award or discount and what it takes off this year */
        reductions: { label: string; amount: number }[];
        payments: { receiptNumber: string; amount: number; paidOn: string; method: string }[];
      })
    | null;
}

/**
 * Guardians and the parent portal (SRS FR-ID-04, FR-CM-05).
 *
 * The school links parent accounts to students: a new email gets a Parent
 * account with a temporary password (shown once), an existing parent account
 * is simply linked to one more child. A parent then sees only their linked
 * children, read-only: published results (never marks in progress),
 * attendance and fees, and the published report cards.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
    private readonly results: ResultsService,
    private readonly attendance: AttendanceService,
    private readonly finance: FinanceService,
    private readonly timetable: TimetableService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------- school side (admin)

  async guardians(studentId: string): Promise<GuardianView[]> {
    this.requireSchool();
    await this.findStudent(studentId);
    const links = await this.db.guardianLink.findMany({ where: { studentId }, select: { userId: true, relationship: true } });
    if (links.length === 0) return [];
    const users = await this.db.user.findMany({
      where: { id: { in: links.map((l) => l.userId) } },
      select: { id: true, email: true, firstName: true, lastName: true, status: true, lastLoginAt: true },
    });
    const out: GuardianView[] = [];
    for (const l of links) {
      const u = users.find((x) => x.id === l.userId);
      if (!u) continue;
      out.push({
        userId: u.id,
        fullName: `${u.firstName} ${u.lastName}`,
        email: u.email,
        relationship: l.relationship,
        status: String(u.status),
        pending: !u.lastLoginAt,
      });
    }
    return out.sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  /**
   * Links a guardian account to the student. A new email gets a Parent
   * account and a temporary password (returned once); an existing account
   * of the school is linked as it is (and given the Parent role if needed).
   */
  async addGuardian(
    actor: AuthContext,
    studentId: string,
    dto: GuardianDto,
    ip: string | null,
  ): Promise<{ guardian: GuardianView; created: boolean; temporaryPassword: string | null }> {
    const tenantId = this.requireSchool();
    const student = await this.findStudent(studentId);
    const email = normalizeEmail(dto.email);
    const relationship = dto.relationship?.trim() || null;
    const parentRole = (await this.db.role.findMany({ where: { archetype: 'parent' }, select: { id: true } }))[0];
    if (!parentRole) throw fail(409, { code: 'NO_PARENT_ROLE', message: 'This school has no Parent role. Contact the platform administrator.' });

    const existing = await this.db.user.findFirst({
      where: { email },
      select: { id: true, firstName: true, lastName: true, roles: { select: { role: { select: { id: true, archetype: true } } } } },
    });
    let userId: string;
    let temporaryPassword: string | null = null;
    if (existing) {
      userId = existing.id;
      if (await this.db.guardianLink.findFirst({ where: { userId, studentId }, select: { id: true } })) {
        throw fail(409, { code: 'ALREADY_LINKED', message: `${email} is already linked to ${student.fullName}.` });
      }
      if (!existing.roles.some((r) => r.role.id === parentRole.id)) {
        await this.db.userRole.create({ data: { userId, roleId: parentRole.id, tenantId } });
      }
    } else {
      const firstName = dto.firstName?.trim() ?? '';
      const lastName = dto.lastName?.trim() ?? '';
      if (!firstName || !lastName) {
        throw fail(400, { code: 'NAME_REQUIRED', message: 'Give the first and last name of the guardian, to create their account.' });
      }
      temporaryPassword = generateTemporaryPassword();
      const user = await this.db.user.create({
        data: { tenantId, email, firstName, lastName, passwordHash: await hash(temporaryPassword), mustChangePassword: true },
        select: { id: true },
      });
      userId = user.id;
      await this.db.userRole.create({ data: { userId, roleId: parentRole.id, tenantId } });
    }
    await this.db.guardianLink.create({ data: { tenantId, userId, studentId, relationship } });
    await this.audit.record({
      action: 'student.guardian.linked',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { student: student.fullName, email, relationship, newAccount: !existing },
      ipAddress: ip,
    });
    const guardian = (await this.guardians(studentId)).find((g) => g.userId === userId)!;
    return { guardian, created: !existing, temporaryPassword };
  }

  /** Unlinks a guardian from the student; their account stays (other children, or the school can disable it). */
  async removeGuardian(actor: AuthContext, studentId: string, userId: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const student = await this.findStudent(studentId);
    const link = await this.db.guardianLink.findFirst({ where: { userId, studentId }, select: { id: true } });
    if (!link) throw fail(404, { code: 'LINK_NOT_FOUND', message: 'This guardian is not linked to the student.' });
    await this.db.guardianLink.deleteMany({ where: { userId, studentId } });
    await this.audit.record({
      action: 'student.guardian.unlinked',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { student: student.fullName, userId },
      ipAddress: ip,
    });
    return { removed: true };
  }

  // --------------------------------------------------- parent side

  /** The signed-in guardian's children, with what the school has published about them. */
  async children(actor: AuthContext): Promise<ChildView[]> {
    const tenantId = this.requireSchool();
    const links = await this.db.guardianLink.findMany({ where: { userId: actor.userId }, select: { studentId: true, relationship: true } });
    if (links.length === 0) return [];
    const context = await this.context(tenantId);
    const out: ChildView[] = [];
    for (const link of links) {
      const view = await this.studentView(link.studentId, link.relationship, context);
      if (view) out.push(view);
    }
    return out.sort((a, b) => a.student.fullName.localeCompare(b.student.fullName));
  }

  /**
   * The student portal (FR-CM-05): the signed-in student's own class,
   * timetable, published results, attendance and fees. Only for a login
   * linked to a student record (secondary and university, FR-ID-02).
   */
  async me(actor: AuthContext): Promise<ChildView & { timetable: Awaited<ReturnType<TimetableService['section']>> | null }> {
    const tenantId = this.requireSchool();
    const own = await this.db.student.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    if (!own) throw fail(404, { code: 'NO_STUDENT_RECORD', message: 'Your account is not linked to a student record.' });
    const context = await this.context(tenantId);
    const view = (await this.studentView(own.id, null, context))!;
    let timetable: Awaited<ReturnType<TimetableService['section']>> | null = null;
    if (context.active.has('timetable') && view.section) {
      timetable = await this.timetable.section(view.section.id).catch(() => null);
    }
    return { ...view, timetable };
  }

  /** The signed-in student's own published report card for one term. */
  async myReportCard(actor: AuthContext, termId: string): Promise<ReportCardData> {
    this.requireSchool();
    const own = await this.db.student.findFirst({ where: { userId: actor.userId }, select: { id: true } });
    if (!own) throw fail(404, { code: 'NO_STUDENT_RECORD', message: 'Your account is not linked to a student record.' });
    return this.publishedCard(own.id, termId);
  }

  private async context(tenantId: string) {
    const [active, year, sections] = await Promise.all([
      this.modules.activeModules(tenantId),
      this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true } }),
      this.sectionLabels(),
    ]);
    return { active, year, sections };
  }

  /** What the school has published about one student: class, results, attendance, fees. */
  private async studentView(studentId: string, relationship: string | null, ctx: Awaited<ReturnType<PortalService['context']>>): Promise<ChildView | null> {
    const { active, year, sections } = ctx;
    const s = await this.db.student.findFirst({ where: { id: studentId }, select: { id: true, firstName: true, lastName: true, matricule: true, gender: true } });
    if (!s) return null;
    const enrollment = year
      ? (
          await this.db.enrollment.findMany({
            where: { academicYearId: year.id, studentId: s.id },
            select: { sectionId: true, status: true },
          })
        ).sort((a, b) => (a.status === 'active' ? -1 : 0) - (b.status === 'active' ? -1 : 0))[0]
      : undefined;
    const section = enrollment ? { id: enrollment.sectionId, label: sections.get(enrollment.sectionId) ?? '' } : null;

    let results: ChildTerm[] | null = null;
    if (active.has('results') && year) results = await this.publishedTerms(s.id, year.id);

    let attendance: ChildView['attendance'] = null;
    if (active.has('attendance') && year) {
      const t = (await this.attendance.totalsFor([s.id], new Date(year.startDate), todayOf())).get(s.id);
      const c = t ?? { present: 0, absent: 0, late: 0, excused: 0, days: 0 };
      attendance = { present: c.present, absent: c.absent, late: c.late, excused: c.excused, days: c.days, rate: attendanceRate(c) };
    }

    let fees: ChildView['fees'] = null;
    if (active.has('finance') && year) {
      const st = await this.finance.statement(s.id, year.id);
      fees = {
        due: st.due,
        paid: st.paid,
        balance: st.balance,
        overdue: st.overdue,
        credit: st.credit,
        status: st.status,
        gross: st.gross,
        reduced: st.reduced,
        reductions: reductionSummary(st.lines),
        payments: st.payments
          .filter((p) => !p.voided)
          .map((p) => ({ receiptNumber: p.receiptNumber, amount: p.amount, paidOn: p.paidOn, method: p.method })),
      };
    }

    return {
      student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule, gender: s.gender },
      relationship,
      year: year ? { id: year.id, name: year.name } : null,
      section,
      results,
      attendance,
      fees,
    };
  }

  /** The published report card of one linked child for one term (never a provisional one). */
  async reportCard(actor: AuthContext, studentId: string, termId: string): Promise<ReportCardData> {
    this.requireSchool();
    await this.assertLinked(actor, studentId);
    return this.publishedCard(studentId, termId);
  }

  private async publishedCard(studentId: string, termId: string): Promise<ReportCardData> {
    const publications = await this.db.resultPublication.findMany({ where: { termId }, select: { sectionId: true, snapshot: true } });
    const mine = publications.find((p) => this.lineOf((p.snapshot as unknown as SectionResults).results, studentId));
    if (!mine) throw fail(404, { code: 'NOT_PUBLISHED', message: 'The results of this term are not published yet.' });
    const card = (await this.results.reportCards(termId, mine.sectionId, false)).find((c) => c.result.student.studentId === studentId);
    if (!card || !card.published) throw fail(404, { code: 'NOT_PUBLISHED', message: 'The results of this term are not published yet.' });
    return card;
  }

  // ----------------------------------------------------------- helpers

  private async publishedTerms(studentId: string, yearId: string): Promise<ChildTerm[]> {
    const terms = await this.db.term.findMany({ where: { academicYearId: yearId }, select: { id: true, name: true, startDate: true } });
    if (terms.length === 0) return [];
    const pubs = await this.db.resultPublication.findMany({
      where: { termId: { in: terms.map((t) => t.id) } },
      select: { termId: true, sectionId: true, publishedAt: true, snapshot: true },
    });
    const out: ChildTerm[] = [];
    for (const t of [...terms].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())) {
      for (const p of pubs.filter((x) => x.termId === t.id)) {
        const r = (p.snapshot as unknown as SectionResults).results;
        const line = this.lineOf(r, studentId);
        if (!line) continue;
        out.push({
          termId: t.id,
          name: t.name,
          publishedAt: new Date(p.publishedAt).toISOString(),
          sectionId: p.sectionId,
          average: line.average,
          rank: line.rank,
          classified: r.stats.classified,
          classAverage: r.stats.classAverage,
          passed: line.passed,
          appreciation: line.appreciation,
          gpa: line.gpa ?? null,
          credits: line.credits ?? null,
          grading: r.grading ?? null,
        });
        break;
      }
    }
    return out;
  }

  private lineOf(results: TermResults | undefined, studentId: string): StudentResult | undefined {
    return results?.students.find((s) => s.student.studentId === studentId);
  }

  private async assertLinked(actor: AuthContext, studentId: string): Promise<void> {
    const link = await this.db.guardianLink.findFirst({ where: { userId: actor.userId, studentId }, select: { id: true } });
    // Same answer as a student who does not exist: no hint about other children.
    if (!link) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student is not one of your children.' });
  }

  private async sectionLabels(): Promise<Map<string, string>> {
    const [classes, sections] = await Promise.all([
      this.db.schoolClass.findMany({ select: { id: true, name: true, level: true } }),
      this.db.section.findMany({ select: { id: true, classId: true, name: true, capacity: true } }),
    ]);
    return new Map(toSectionList(classes, sections).map((s) => [s.id, s.label]));
  }

  private async findStudent(id: string): Promise<{ id: string; fullName: string }> {
    const s = await this.db.student.findFirst({ where: { id }, select: { id: true, firstName: true, lastName: true } });
    if (!s) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    return { id: s.id, fullName: `${s.lastName} ${s.firstName}` };
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

/** "Excellence scholarship: 50 000", "Sibling discount (10%): 9 000", added up over the fee lines. */
function reductionSummary(lines: readonly { reductions: readonly { label: string; amount: number }[] }[]): { label: string; amount: number }[] {
  const out = new Map<string, number>();
  for (const l of lines) for (const r of l.reductions) out.set(r.label, (out.get(r.label) ?? 0) + r.amount);
  return [...out.entries()].map(([label, amount]) => ({ label, amount }));
}
