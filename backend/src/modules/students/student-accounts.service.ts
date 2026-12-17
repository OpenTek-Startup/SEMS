import { BadRequestException, Injectable } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { generateTemporaryPassword } from '../users/user-rules';
import { needsLogin, studentLogin } from './student-accounts-rules';

/** A login just created: shown once, to print and hand to the student. */
export interface StudentLoginSlip {
  studentId: string;
  fullName: string;
  matricule: string;
  section: string | null;
  email: string;
  temporaryPassword: string;
}

interface StudentRow {
  id: string;
  firstName: string;
  lastName: string;
  matricule: string;
  status: string;
  userId: string | null;
}

/**
 * Student logins (SRS FR-ID-02). At secondary schools and universities a
 * login is created for each student enrolled (none at a primary school). The
 * account holds the school's Student role; its temporary password must be
 * changed at first sign-in. A withdrawn student's login is disabled, and
 * enabled again if they are enrolled again.
 */
@Injectable()
export class StudentAccountsService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  /**
   * Gives each of these students a working login, if the school's tier calls
   * for one: new accounts for those without, a disabled one enabled again.
   * Returns the new logins with their temporary password (never stored in clear).
   */
  async ensureFor(actor: AuthContext, studentIds: readonly string[], sections: ReadonlyMap<string, string>, ip: string | null): Promise<StudentLoginSlip[]> {
    const tenant = currentTenant();
    const tenantId = currentTenantId();
    if (!tenant || !tenantId || !needsLogin(tenant.type) || studentIds.length === 0) return [];
    const role = (await this.db.role.findMany({ where: { archetype: 'student' }, select: { id: true } }))[0];
    if (!role) return [];
    const students = (await this.db.student.findMany({
      where: { id: { in: [...studentIds] } },
      select: { id: true, firstName: true, lastName: true, matricule: true, status: true, userId: true },
    })) as StudentRow[];

    // Accounts that exist: switched on again when they were switched off because the student
    // left (enrolled again after leaving). An account an administrator disabled stays disabled.
    const existing = students.filter((s) => s.userId).map((s) => s.userId!);
    if (existing.length > 0) {
      await this.db.user.updateMany({ where: { id: { in: existing }, status: 'disabled', disabledReason: 'left_school' }, data: { status: 'active', disabledReason: null } });
    }

    const missing = students.filter((s) => !s.userId && s.status === 'active');
    if (missing.length === 0) return [];
    const taken = new Set(((await this.db.user.findMany({ select: { email: true } })) as { email: string }[]).map((u) => u.email));
    const slips: StudentLoginSlip[] = [];
    for (const s of missing) {
      const email = studentLogin(s.matricule, tenant.slug, taken);
      taken.add(email);
      const temporaryPassword = generateTemporaryPassword();
      const user = await this.db.user.create({
        data: { tenantId, email, firstName: s.firstName, lastName: s.lastName, passwordHash: await hash(temporaryPassword), mustChangePassword: true },
        select: { id: true },
      });
      await this.db.userRole.create({ data: { userId: user.id, roleId: role.id, tenantId } });
      await this.db.student.update({ where: { id: s.id }, data: { userId: user.id } });
      slips.push({ studentId: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule, section: sections.get(s.id) ?? null, email, temporaryPassword });
    }
    await this.audit.record({
      action: 'student.logins.created',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: slips.length === 1 ? slips[0].studentId : null,
      detail: { count: slips.length, logins: slips.map((x) => x.email).join(', ') },
      ipAddress: ip,
    });
    return slips.sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || a.fullName.localeCompare(b.fullName));
  }

  /** Logins for every student enrolled this year (or in one section) who has none yet. */
  async createMissing(actor: AuthContext, sectionId: string | undefined, ip: string | null): Promise<{ created: StudentLoginSlip[]; tier: string }> {
    const tenant = currentTenant();
    if (!tenant) throw new BadRequestException({ code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    if (!needsLogin(tenant.type)) {
      throw new BadRequestException({ code: 'NO_STUDENT_LOGINS', message: 'Pupils of a primary school do not have logins; their parents use the parent portal.' });
    }
    const year = await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (!year) return { created: [], tier: tenant.type };
    const rows = (await this.db.enrollment.findMany({
      where: { academicYearId: year.id, status: 'active', ...(sectionId ? { sectionId } : {}) },
      select: { studentId: true, sectionId: true },
    })) as { studentId: string; sectionId: string }[];
    const labels = await this.sectionLabels([...new Set(rows.map((r) => r.sectionId))]);
    const sections = new Map(rows.map((r) => [r.studentId, labels.get(r.sectionId) ?? '']));
    return { created: await this.ensureFor(actor, rows.map((r) => r.studentId), sections, ip), tier: tenant.type };
  }

  /** A student who left: their login stops working (it is kept, for history). */
  async disableFor(studentId: string): Promise<void> {
    const s = (await this.db.student.findFirst({ where: { id: studentId }, select: { userId: true } })) as { userId: string | null } | null;
    // An account already disabled by an administrator keeps that reason.
    if (s?.userId) await this.db.user.updateMany({ where: { id: s.userId, status: 'active' }, data: { status: 'disabled', disabledReason: 'left_school' } });
  }

  async sectionLabels(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const sections = (await this.db.section.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, classId: true } })) as { id: string; name: string; classId: string }[];
    const classes = (await this.db.schoolClass.findMany({ where: { id: { in: [...new Set(sections.map((s) => s.classId))] } }, select: { id: true, name: true } })) as { id: string; name: string }[];
    return new Map(sections.map((s) => [s.id, `${classes.find((c) => c.id === s.classId)?.name ?? ''} ${s.name}`.trim()]));
  }
}
