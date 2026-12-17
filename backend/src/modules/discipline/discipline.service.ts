import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf } from '../academic/academic-rules';
import { NotificationsService } from '../notifications/notifications.service';
import {
  checkRecord,
  checkVoidReason,
  familySees,
  KIND_LABEL,
  LOGGED_KINDS,
  mayVoid,
  SEVERITY_LABEL,
  summarise,
  type ConductSummary,
  type Kind,
  type Problem,
  type Severity,
} from './discipline-rules';
import type { ListQueryDto, RecordDto } from './dto/discipline.dto';

export const DISCIPLINE_VIEW = 'discipline.record.view';
export const DISCIPLINE_LOG = 'discipline.incident.log';
export const DISCIPLINE_MANAGE = 'discipline.sanction.manage';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

const RECORD_SELECT = {
  id: true,
  studentId: true,
  kind: true,
  category: true,
  severity: true,
  points: true,
  description: true,
  occurredOn: true,
  startsOn: true,
  endsOn: true,
  infractionId: true,
  staffOnly: true,
  recordedByUserId: true,
  recordedByName: true,
  voidedAt: true,
  voidedByName: true,
  voidReason: true,
  createdAt: true,
} satisfies Prisma.DisciplineRecordSelect;

type RecordRow = {
  id: string;
  studentId: string;
  kind: string;
  category: string;
  severity: string | null;
  points: number;
  description: string;
  occurredOn: Date;
  startsOn: Date | null;
  endsOn: Date | null;
  infractionId: string | null;
  staffOnly: boolean;
  recordedByUserId: string;
  recordedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
  createdAt: Date;
};

type StudentLine = { id: string; fullName: string; matricule: string };

export interface RecordView {
  id: string;
  student: StudentLine;
  kind: Kind;
  kindLabel: string;
  category: string;
  severity: Severity | null;
  severityLabel: string | null;
  points: number;
  description: string;
  occurredOn: string;
  startsOn: string | null;
  endsOn: string | null;
  /** the infraction a sanction, suspension or expulsion answers */
  infraction: { id: string; category: string; occurredOn: string } | null;
  staffOnly: boolean;
  recordedBy: string;
  recordedAt: string;
  voided: { at: string; by: string; reason: string } | null;
  /** whether the caller may void it */
  canVoid: boolean;
}

/** The family's view leaves out who recorded it internally and void details. */
export type FamilyRecordView = Omit<RecordView, 'staffOnly' | 'voided' | 'canVoid'>;

/**
 * Discipline tracking (module "discipline", SRS FR-AC-08). Teachers log
 * commendations and infractions (discipline.incident.log); the discipline
 * officer also gives sanctions, suspensions and expulsions and voids records
 * (discipline.sanction.manage); discipline.record.view shows the whole
 * school. Parents and the student see the record in the portal (not
 * infractions marked staff-only, not voided ones) and get a bell notice.
 * Records are never changed or deleted: a mistake is voided with a reason.
 */
@Injectable()
export class DisciplineService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------ reading

  /**
   * A student's conduct record. Staff with discipline.record.view (or the
   * discipline officer) see everything; a teacher who only logs sees the
   * records they logged; the student's family sees what is meant for them.
   */
  async forStudent(actor: AuthContext, studentId: string) {
    this.requireSchool();
    const student = await this.student(studentId);
    const permissions = await this.auth.permissionsOf(actor.userId);
    const manages = permissions.has(DISCIPLINE_MANAGE);
    const views = manages || permissions.has(DISCIPLINE_VIEW);
    const logs = permissions.has(DISCIPLINE_LOG);
    const today = formatDay(todayOf());

    if (!views && !logs) {
      await this.assertFamily(actor, student.id);
      const rows = (await this.rows({ studentId })).filter((r) => familySees({ staffOnly: r.staffOnly, voided: Boolean(r.voidedAt) }));
      return {
        student,
        view: 'family' as const,
        summary: this.summary(rows, today),
        records: (await this.views(rows, actor, false, today)).map(({ staffOnly: _s, voided: _v, canVoid: _c, ...rest }) => rest as FamilyRecordView),
      };
    }
    const rows = await this.rows(views ? { studentId } : { studentId, recordedByUserId: actor.userId });
    return {
      student,
      view: views ? ('school' as const) : ('mine' as const),
      // Counting only one's own records would mislead: a teacher who only logs sees no summary.
      summary: views ? this.summary(rows, today) : null,
      canLog: logs || manages,
      canManage: manages,
      records: await this.views(rows, actor, manages, today),
    };
  }

  /** Every record of the school (newest first) and the students suspended today or soon (discipline.record.view). */
  async list(actor: AuthContext, q: ListQueryDto) {
    this.requireSchool();
    const permissions = await this.auth.permissionsOf(actor.userId);
    const manages = permissions.has(DISCIPLINE_MANAGE);
    if (!manages && !permissions.has(DISCIPLINE_VIEW)) {
      // A teacher who logs: their own records.
      if (!permissions.has(DISCIPLINE_LOG)) throw fail(403, { code: 'PERMISSION_DENIED', message: 'You do not have permission to see discipline records.' });
    }
    const where: Prisma.DisciplineRecordWhereInput = {};
    if (!manages && !permissions.has(DISCIPLINE_VIEW)) where.recordedByUserId = actor.userId;
    if (q.kind) where.kind = q.kind;
    if (q.voided !== 'true') where.voidedAt = null;
    const from = q.from ? parseDay(q.from) : null;
    const to = q.to ? parseDay(q.to) : null;
    if (from || to) where.occurredOn = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    const rows = ((await this.db.disciplineRecord.findMany({ where, select: RECORD_SELECT, orderBy: { occurredOn: 'desc' }, take: Math.min(q.limit ?? 300, 1000) })) as RecordRow[]).sort(
      (a, b) => b.occurredOn.getTime() - a.occurredOn.getTime() || b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const today = formatDay(todayOf());
    const records = await this.views(rows, actor, manages, today);

    // Suspensions under way or to come, whatever the filters.
    const visible = where.recordedByUserId
      ? []
      : ((await this.db.disciplineRecord.findMany({ where: { kind: 'suspension', voidedAt: null, endsOn: { gte: parseDay(today)! } }, select: RECORD_SELECT })) as RecordRow[]);
    const names = await this.students(visible.map((r) => r.studentId));
    return {
      records,
      suspended: visible
        .map((r) => ({
          recordId: r.id,
          student: names.get(r.studentId) ?? { id: r.studentId, fullName: '', matricule: '' },
          startsOn: formatDay(r.startsOn!),
          endsOn: formatDay(r.endsOn!),
          now: formatDay(r.startsOn!) <= today,
        }))
        .sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
      canManage: manages,
      view: where.recordedByUserId ? ('mine' as const) : ('school' as const),
    };
  }

  // ------------------------------------------------------------ recording

  async create(actor: AuthContext, dto: RecordDto, ip: string | null): Promise<RecordView> {
    const tenantId = this.requireSchool();
    const permissions = await this.auth.permissionsOf(actor.userId);
    const manages = permissions.has(DISCIPLINE_MANAGE);
    const today = formatDay(todayOf());
    const checked = checkRecord(dto, today);
    if (!checked.ok) throw fail(400, checked.problem);
    const v = checked.value;
    const logged = LOGGED_KINDS.includes(v.kind);
    if (!manages && !(logged && permissions.has(DISCIPLINE_LOG))) {
      throw fail(403, {
        code: 'PERMISSION_DENIED',
        message: logged ? 'You do not have permission to record commendations or infractions.' : `Only the discipline officer records a ${KIND_LABEL[v.kind].toLowerCase()}.`,
      });
    }
    const student = await this.student(dto.studentId);
    if (v.infractionId) {
      const inf = (await this.db.disciplineRecord.findFirst({ where: { id: v.infractionId }, select: { id: true, studentId: true, kind: true, voidedAt: true } })) as {
        id: string;
        studentId: string;
        kind: string;
        voidedAt: Date | null;
      } | null;
      if (!inf || inf.studentId !== student.id || inf.kind !== 'infraction' || inf.voidedAt) {
        throw fail(400, { code: 'INFRACTION_INVALID', message: `Choose one of ${student.fullName}'s infractions that is still on record.` });
      }
    }
    const user = (await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const year = (await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } })) as { id: string } | null;
    const row = (await this.db.disciplineRecord.create({
      data: {
        tenantId,
        studentId: student.id,
        academicYearId: year?.id ?? null,
        kind: v.kind,
        category: v.category,
        severity: v.severity,
        points: v.points,
        description: v.description,
        occurredOn: parseDay(v.occurredOn)!,
        startsOn: v.startsOn ? parseDay(v.startsOn) : null,
        endsOn: v.endsOn ? parseDay(v.endsOn) : null,
        infractionId: v.infractionId,
        staffOnly: v.staffOnly,
        recordedByUserId: actor.userId,
        recordedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown',
      },
      select: RECORD_SELECT,
    })) as RecordRow;
    await this.audit.record({
      action: `discipline.${v.kind}.recorded`,
      tenantId,
      actorUserId: actor.userId,
      entity: 'discipline_record',
      entityId: row.id,
      detail: { student: student.fullName, category: v.category, severity: v.severity, points: v.points, staffOnly: v.staffOnly, startsOn: v.startsOn, endsOn: v.endsOn },
      ipAddress: ip,
    });
    if (familySees({ staffOnly: v.staffOnly, voided: false })) await this.tellFamily(tenantId, student, row, 'recorded');
    return (await this.views([row], actor, manages, today))[0];
  }

  /** Voids a record with a reason (never deleted). An infraction still answered by a sanction is voided after it. */
  async void(actor: AuthContext, id: string, reason: string | undefined, ip: string | null): Promise<RecordView> {
    const tenantId = this.requireSchool();
    const row = await this.find(id);
    const permissions = await this.auth.permissionsOf(actor.userId);
    const manages = permissions.has(DISCIPLINE_MANAGE);
    const today = formatDay(todayOf());
    if (row.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: 'This record is already voided.' });
    if (!mayVoid({ kind: row.kind, recordedByUserId: row.recordedByUserId, createdOn: formatDay(todayOf(row.createdAt)) }, { userId: actor.userId, manages }, today)) {
      throw fail(403, { code: 'PERMISSION_DENIED', message: 'Only the discipline officer voids this record (you can void your own commendations and infractions on the day you logged them).' });
    }
    const checked = checkVoidReason(reason);
    if (!checked.ok) throw fail(400, checked.problem);
    if (row.kind === 'infraction') {
      const answered = await this.db.disciplineRecord.count({ where: { infractionId: id, voidedAt: null } });
      if (answered > 0) throw fail(409, { code: 'INFRACTION_ANSWERED', message: 'A sanction answers this infraction: void the sanction first.' });
    }
    const user = (await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const moved = await this.db.disciplineRecord.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown', voidReason: checked.value },
    });
    if (moved.count !== 1) throw fail(409, { code: 'ALREADY_VOIDED', message: 'This record is already voided.' });
    const student = await this.student(row.studentId);
    await this.audit.record({
      action: `discipline.${row.kind}.voided`,
      tenantId,
      actorUserId: actor.userId,
      entity: 'discipline_record',
      entityId: id,
      detail: { student: student.fullName, category: row.category, reason: checked.value },
      ipAddress: ip,
    });
    if (familySees({ staffOnly: row.staffOnly, voided: false })) await this.tellFamily(tenantId, student, row, 'withdrawn');
    return (await this.views([await this.find(id)], actor, manages, today))[0];
  }

  // ------------------------------------------------------------ helpers

  /** In the bell of the student's parents and of the student (in-app only: no message credit used). */
  private async tellFamily(tenantId: string, student: StudentLine & { userId: string | null }, row: RecordRow, what: 'recorded' | 'withdrawn') {
    const links = (await this.db.guardianLink.findMany({ where: { studentId: student.id }, select: { userId: true } })) as { userId: string }[];
    const people = [...links.map((l) => l.userId), ...(student.userId ? [student.userId] : [])];
    if (people.length === 0) return;
    const kind = KIND_LABEL[row.kind as Kind] ?? row.kind;
    const when =
      row.kind === 'suspension' && row.startsOn && row.endsOn
        ? `from ${formatDay(row.startsOn)} to ${formatDay(row.endsOn)}`
        : `on ${formatDay(row.occurredOn)}`;
    await this.notifications.notifyPeople(tenantId, people, {
      category: 'discipline',
      title: `${kind}${what === 'withdrawn' ? ' withdrawn' : ''}: ${row.kind === 'suspension' || row.category === kind ? when : row.category}`,
      body:
        what === 'recorded'
          ? `${student.fullName}: ${kind.toLowerCase()} (${row.category}) ${when}. See the conduct record in the portal for details.`
          : `The ${kind.toLowerCase()} recorded for ${student.fullName} (${row.category}, ${when}) was withdrawn by the school.`,
    });
  }

  private summary(rows: RecordRow[], today: string): ConductSummary {
    return summarise(
      rows.map((r) => ({ kind: r.kind, points: r.points, startsOn: r.startsOn ? formatDay(r.startsOn) : null, endsOn: r.endsOn ? formatDay(r.endsOn) : null, voided: Boolean(r.voidedAt) })),
      today,
    );
  }

  private async rows(where: Prisma.DisciplineRecordWhereInput): Promise<RecordRow[]> {
    return ((await this.db.disciplineRecord.findMany({ where, select: RECORD_SELECT, orderBy: { occurredOn: 'desc' } })) as RecordRow[]).sort(
      (a, b) => b.occurredOn.getTime() - a.occurredOn.getTime() || b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  private async views(rows: RecordRow[], actor: AuthContext, manages: boolean, today: string): Promise<RecordView[]> {
    if (rows.length === 0) return [];
    const students = await this.students(rows.map((r) => r.studentId));
    const infIds = [...new Set(rows.map((r) => r.infractionId).filter((x): x is string => Boolean(x)))];
    const infractions = infIds.length
      ? ((await this.db.disciplineRecord.findMany({ where: { id: { in: infIds } }, select: { id: true, category: true, occurredOn: true } })) as { id: string; category: string; occurredOn: Date }[])
      : [];
    const inf = new Map(infractions.map((i) => [i.id, { id: i.id, category: i.category, occurredOn: formatDay(i.occurredOn) }]));
    return rows.map((r) => ({
      id: r.id,
      student: students.get(r.studentId) ?? { id: r.studentId, fullName: '', matricule: '' },
      kind: r.kind as Kind,
      kindLabel: KIND_LABEL[r.kind as Kind] ?? r.kind,
      category: r.category,
      severity: (r.severity as Severity | null) ?? null,
      severityLabel: r.severity ? (SEVERITY_LABEL[r.severity as Severity] ?? r.severity) : null,
      points: r.points,
      description: r.description,
      occurredOn: formatDay(r.occurredOn),
      startsOn: r.startsOn ? formatDay(r.startsOn) : null,
      endsOn: r.endsOn ? formatDay(r.endsOn) : null,
      infraction: r.infractionId ? (inf.get(r.infractionId) ?? null) : null,
      staffOnly: r.staffOnly,
      recordedBy: r.recordedByName,
      recordedAt: r.createdAt.toISOString(),
      voided: r.voidedAt ? { at: r.voidedAt.toISOString(), by: r.voidedByName ?? '', reason: r.voidReason ?? '' } : null,
      canVoid: !r.voidedAt && mayVoid({ kind: r.kind, recordedByUserId: r.recordedByUserId, createdOn: formatDay(todayOf(r.createdAt)) }, { userId: actor.userId, manages }, today),
    }));
  }

  /** A parent linked to the student, or the student: otherwise 403. */
  private async assertFamily(actor: AuthContext, studentId: string) {
    const own = await this.db.student.findFirst({ where: { id: studentId, userId: actor.userId }, select: { id: true } });
    if (own) return;
    const link = await this.db.guardianLink.findFirst({ where: { userId: actor.userId, studentId }, select: { id: true } });
    if (link) return;
    throw fail(403, { code: 'NOT_YOUR_STUDENT', message: 'You can only see the conduct record of your own children.' });
  }

  private async student(id: string): Promise<StudentLine & { userId: string | null }> {
    const s = (await this.db.student.findFirst({ where: { id }, select: { id: true, firstName: true, lastName: true, matricule: true, userId: true } })) as {
      id: string;
      firstName: string;
      lastName: string;
      matricule: string;
      userId: string | null;
    } | null;
    if (!s) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    return { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule, userId: s.userId ?? null };
  }

  private async students(ids: string[]): Promise<Map<string, StudentLine>> {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? ((await this.db.student.findMany({ where: { id: { in: unique } }, select: { id: true, firstName: true, lastName: true, matricule: true } })) as {
          id: string;
          firstName: string;
          lastName: string;
          matricule: string;
        }[])
      : [];
    return new Map(rows.filter((s) => unique.includes(s.id)).map((s) => [s.id, { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule }]));
  }

  private async find(id: string): Promise<RecordRow> {
    const row = (await this.db.disciplineRecord.findFirst({ where: { id }, select: RECORD_SELECT })) as RecordRow | null;
    if (!row) throw fail(404, { code: 'RECORD_NOT_FOUND', message: 'This discipline record does not exist in your school.' });
    return row;
  }

  private requireSchool(): string {
    const id = currentTenantId();
    if (!id) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return id;
  }
}
