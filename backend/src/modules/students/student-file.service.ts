import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { DataKeys } from '../../core/security/data-keys.service';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import type { Problem } from '../staff/staff-rules';
import type { BackgroundDto, ContactDto, HealthDto } from './dto/student-file.dto';
import { openHealth, sealHealth } from './health-crypto';
import { changedFields, checkBackground, checkContacts, checkHealth, type Background, type EmergencyContact, type HealthRecord } from './student-file-rules';

export const HEALTH_VIEW = 'student.health.view';
export const HEALTH_EDIT = 'student.health.edit';

function fail(status: 400 | 404, problem: Problem): HttpException {
  return status === 404 ? new NotFoundException(problem) : new BadRequestException(problem);
}

export interface StudentFileView {
  student: { id: string; fullName: string; matricule: string };
  background: Background;
  contacts: EmergencyContact[];
  /** null: no health record yet; "hidden": the caller may not read it */
  health: (HealthRecord & { updatedBy: string; updatedAt: string }) | null | 'hidden';
}

const HEALTH_SELECT = {
  bloodGroup: true,
  allergies: true,
  conditions: true,
  medications: true,
  doctorName: true,
  doctorPhone: true,
  notes: true,
  updatedByName: true,
  updatedAt: true,
} as const;

type HealthRow = HealthRecord & { updatedByName: string; updatedAt: Date };

/**
 * The rest of a student's file (SRS FR-ST-01): background, emergency
 * contacts (anyone who may see the student) and the health record (only with
 * student.health.view; changed with student.health.edit). Every opening of a
 * health record and every change is in the audit log, without the medical
 * details themselves. The health record is stored sealed with a key derived
 * from DATA_KEY (NFR 7.8.2, see health-crypto.ts).
 */
@Injectable()
export class StudentFileService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly keys: DataKeys,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  async file(actor: AuthContext, studentId: string, ip: string | null): Promise<StudentFileView> {
    const tenantId = this.requireSchool();
    const s = await this.student(studentId);
    const contacts = (await this.db.emergencyContact.findMany({ where: { studentId }, select: { name: true, relationship: true, phone: true, priority: true } })) as EmergencyContact[];
    let health: StudentFileView['health'] = 'hidden';
    if ((await this.auth.permissionsOf(actor.userId)).has(HEALTH_VIEW)) {
      const stored = (await this.db.studentHealth.findFirst({ where: { studentId }, select: HEALTH_SELECT })) as HealthRow | null;
      const row = stored ? openHealth(this.keys.key('health'), stored) : null;
      health = row ? { ...pickHealth(row), updatedBy: row.updatedByName, updatedAt: new Date(row.updatedAt).toISOString() } : null;
      if (row) {
        await this.audit.record({ action: 'student.health.viewed', tenantId, actorUserId: actor.userId, entity: 'student', entityId: studentId, ipAddress: ip });
      }
    }
    return {
      student: { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule },
      background: { nationality: s.nationality ?? null, homeAddress: s.homeAddress ?? null, previousSchool: s.previousSchool ?? null },
      contacts: contacts.sort((a, b) => a.priority - b.priority),
      health,
    };
  }

  async setBackground(actor: AuthContext, studentId: string, dto: BackgroundDto, ip: string | null): Promise<StudentFileView> {
    const tenantId = this.requireSchool();
    await this.student(studentId);
    const checked = checkBackground(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    await this.db.student.update({ where: { id: studentId }, data: checked.value });
    await this.audit.record({ action: 'student.background.updated', tenantId, actorUserId: actor.userId, entity: 'student', entityId: studentId, detail: { nationality: checked.value.nationality, homeAddress: checked.value.homeAddress, previousSchool: checked.value.previousSchool }, ipAddress: ip });
    return this.file(actor, studentId, ip);
  }

  async setContacts(actor: AuthContext, studentId: string, input: ContactDto[], ip: string | null): Promise<StudentFileView> {
    const tenantId = this.requireSchool();
    await this.student(studentId);
    const checked = checkContacts(input);
    if (!checked.ok) throw fail(400, checked.problem);
    await this.db.emergencyContact.deleteMany({ where: { studentId } });
    if (checked.value.length) await this.db.emergencyContact.createMany({ data: checked.value.map((c) => ({ tenantId, studentId, ...c })) });
    await this.audit.record({
      action: 'student.contacts.updated',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { contacts: checked.value.map((c) => c.name) },
      ipAddress: ip,
    });
    return this.file(actor, studentId, ip);
  }

  async setHealth(actor: AuthContext, studentId: string, dto: HealthDto, ip: string | null): Promise<StudentFileView> {
    const tenantId = this.requireSchool();
    await this.student(studentId);
    const checked = checkHealth(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const by = user ? `${user.firstName} ${user.lastName}` : 'Unknown';
    const stored = (await this.db.studentHealth.findFirst({ where: { studentId }, select: { id: true, ...HEALTH_SELECT } })) as (HealthRow & { id: string }) | null;
    const before = stored ? openHealth(this.keys.key('health'), stored) : null;
    const sealed = sealHealth(this.keys.key('health'), checked.value);
    if (before) await this.db.studentHealth.update({ where: { id: before.id }, data: { ...sealed, updatedByName: by } });
    else await this.db.studentHealth.create({ data: { tenantId, studentId, ...sealed, updatedByName: by } });
    // Which fields changed, never what they say.
    await this.audit.record({
      action: 'student.health.updated',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { fields: changedFields(before ? pickHealth(before) : null, checked.value) },
      ipAddress: ip,
    });
    return this.file(actor, studentId, ip);
  }

  private async student(id: string) {
    const s = (await this.db.student.findFirst({
      where: { id },
      select: { id: true, firstName: true, lastName: true, matricule: true, nationality: true, homeAddress: true, previousSchool: true },
    })) as { id: string; firstName: string; lastName: string; matricule: string; nationality: string | null; homeAddress: string | null; previousSchool: string | null } | null;
    if (!s) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    return s;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

function pickHealth(r: HealthRecord): HealthRecord {
  return {
    bloodGroup: r.bloodGroup ?? null,
    allergies: r.allergies ?? null,
    conditions: r.conditions ?? null,
    medications: r.medications ?? null,
    doctorName: r.doctorName ?? null,
    doctorPhone: r.doctorPhone ?? null,
    notes: r.notes ?? null,
  };
}
