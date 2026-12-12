import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf } from '../academic/academic-rules';
import type { Problem } from '../staff/staff-rules';
import { assignRole, checkClub, checkJoin, ROLE_LABEL, type ClubKind, type ClubRole } from './clubs-rules';
import type { ClubDto } from './dto/clubs.dto';

export const CLUBS_MANAGE = 'clubs.manage';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

const NOT_FOUND: Problem = { code: 'CLUB_NOT_FOUND', message: 'This club does not exist in your school.' };

type ClubRow = { id: string; name: string; kind: string; description: string | null; meets: string | null; capacity: number | null; patronId: string | null; active: boolean };
type MemberRow = { id: string; clubId: string; studentId: string; role: string; joinedOn: Date; leftOn: Date | null; leftReason: string | null };

const CLUB_SELECT = { id: true, name: true, kind: true, description: true, meets: true, capacity: true, patronId: true, active: true } as const;
const MEMBER_SELECT = { id: true, clubId: true, studentId: true, role: true, joinedOn: true, leftOn: true, leftReason: true } as const;

export interface ClubView {
  id: string;
  name: string;
  kind: ClubKind;
  description: string | null;
  meets: string | null;
  capacity: number | null;
  patron: { id: string; name: string } | null;
  active: boolean;
  members: number;
}

/**
 * Clubs, teams and societies (module "clubs", SRS FR-ST-04). clubs.manage
 * runs every club; a club's patron (the staff member in charge) runs the
 * members of their own club. Leaving keeps the membership on record.
 */
@Injectable()
export class ClubsService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  async list(all = false): Promise<ClubView[]> {
    this.requireSchool();
    const clubs = (await this.db.club.findMany({ where: all ? {} : { active: true }, select: CLUB_SELECT })) as ClubRow[];
    const members = clubs.length
      ? ((await this.db.clubMembership.findMany({ where: { clubId: { in: clubs.map((c) => c.id) }, leftOn: null }, select: { clubId: true } })) as { clubId: string }[])
      : [];
    const patrons = await this.staffNames();
    return clubs.map((c) => this.view(c, patrons, members.filter((m) => m.clubId === c.id).length)).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** A club with its members; `canRun` says whether the caller may change them. */
  async get(id: string, actor?: AuthContext) {
    this.requireSchool();
    const club = await this.find(id);
    const rows = (await this.db.clubMembership.findMany({ where: { clubId: id }, select: MEMBER_SELECT })) as MemberRow[];
    const students = await this.students(rows.map((r) => r.studentId));
    const line = (r: MemberRow) => ({
      student: students.get(r.studentId) ?? { id: r.studentId, fullName: '', matricule: '' },
      role: r.role as ClubRole,
      roleLabel: ROLE_LABEL[r.role as ClubRole] ?? r.role,
      joinedOn: formatDay(new Date(r.joinedOn)),
      leftOn: r.leftOn ? formatDay(new Date(r.leftOn)) : null,
      leftReason: r.leftReason,
    });
    const current = rows.filter((r) => !r.leftOn);
    const order = (r: MemberRow) => (r.role === 'member' ? 1 : 0);
    return {
      club: this.view(club, await this.staffNames(), current.length),
      canRun: actor ? await this.runs(actor, club) : false,
      members: current.sort((a, b) => order(a) - order(b) || (students.get(a.studentId)?.fullName ?? '').localeCompare(students.get(b.studentId)?.fullName ?? '')).map(line),
      former: rows.filter((r) => r.leftOn).sort((a, b) => new Date(b.leftOn!).getTime() - new Date(a.leftOn!).getTime()).map(line),
    };
  }

  async create(actor: AuthContext, dto: ClubDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const checked = checkClub(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    await this.assertUniqueName(checked.value.name, null);
    const patronId = await this.patron(dto.patronId ?? null);
    const row = (await this.db.club.create({ data: { tenantId, ...checked.value, patronId }, select: CLUB_SELECT })) as ClubRow;
    await this.log(actor, 'clubs.club.created', row.id, { name: row.name, kind: row.kind }, ip);
    return this.get(row.id, actor);
  }

  async update(actor: AuthContext, id: string, dto: ClubDto, ip: string | null) {
    this.requireSchool();
    const club = await this.find(id);
    const checked = checkClub(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    await this.assertUniqueName(checked.value.name, id);
    const members = await this.db.clubMembership.count({ where: { clubId: id, leftOn: null } });
    if (checked.value.capacity !== null && checked.value.capacity < members) {
      throw fail(409, { code: 'CLUB_FULL', message: `${club.name} already has ${members} members: the capacity cannot be lower.` });
    }
    const patronId = await this.patron(dto.patronId ?? null);
    await this.db.club.update({ where: { id }, data: { ...checked.value, patronId } });
    await this.log(actor, 'clubs.club.updated', id, { name: checked.value.name }, ip);
    return this.get(id, actor);
  }

  /** Closes (or reopens) a club; members are kept on record. */
  async setActive(actor: AuthContext, id: string, active: boolean, ip: string | null) {
    this.requireSchool();
    const club = await this.find(id);
    await this.db.club.update({ where: { id }, data: { active } });
    await this.log(actor, active ? 'clubs.club.reopened' : 'clubs.club.closed', id, { name: club.name }, ip);
    return this.get(id, actor);
  }

  async join(actor: AuthContext, id: string, studentIds: string[], joinedOn: string | undefined, ip: string | null) {
    const tenantId = this.requireSchool();
    const club = await this.find(id);
    await this.assertRuns(actor, club);
    if (!club.active) throw fail(409, { code: 'CLUB_CLOSED', message: `${club.name} is closed.` });
    const ids = [...new Set(studentIds)];
    const found = (await this.db.student.findMany({ where: { id: { in: ids }, status: 'active' }, select: { id: true } })) as { id: string }[];
    if (found.length !== ids.length) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'Some of these students do not exist or have left the school.' });
    const current = (await this.db.clubMembership.findMany({ where: { clubId: id, leftOn: null }, select: { studentId: true } })) as { studentId: string }[];
    const fresh = ids.filter((s) => !current.some((c) => c.studentId === s));
    const full = checkJoin(club.capacity, current.length, fresh.length, club.name);
    if (full) throw fail(409, full);
    const day = joinedOn ? parseDay(joinedOn) : todayOf();
    if (!day) throw fail(400, { code: 'INVALID_DAY', message: 'joinedOn is not a real date.' });
    if (fresh.length) await this.db.clubMembership.createMany({ data: fresh.map((studentId) => ({ tenantId, clubId: id, studentId, role: 'member', joinedOn: day })) });
    await this.log(actor, 'clubs.members.joined', id, { club: club.name, count: fresh.length }, ip);
    return this.get(id, actor);
  }

  async setRole(actor: AuthContext, id: string, studentId: string, role: string, ip: string | null) {
    this.requireSchool();
    const club = await this.find(id);
    await this.assertRuns(actor, club);
    const members = (await this.db.clubMembership.findMany({ where: { clubId: id, leftOn: null }, select: MEMBER_SELECT })) as MemberRow[];
    const mine = members.find((m) => m.studentId === studentId);
    if (!mine) throw fail(404, { code: 'NOT_A_MEMBER', message: `This student is not a member of ${club.name}.` });
    const r = assignRole(role, members, studentId);
    if (!r.ok) throw fail(400, r.problem);
    if (r.replaced) {
      const old = members.find((m) => m.studentId === r.replaced)!;
      await this.db.clubMembership.update({ where: { id: old.id }, data: { role: 'member' } });
    }
    await this.db.clubMembership.update({ where: { id: mine.id }, data: { role: r.role } });
    await this.log(actor, 'clubs.members.role', id, { club: club.name, studentId, role: r.role, replaced: r.replaced }, ip);
    return this.get(id, actor);
  }

  async leave(actor: AuthContext, id: string, studentId: string, reason: string | undefined, ip: string | null) {
    this.requireSchool();
    const club = await this.find(id);
    await this.assertRuns(actor, club);
    const row = (await this.db.clubMembership.findFirst({ where: { clubId: id, studentId, leftOn: null }, select: { id: true } })) as { id: string } | null;
    if (!row) throw fail(404, { code: 'NOT_A_MEMBER', message: `This student is not a member of ${club.name}.` });
    await this.db.clubMembership.update({ where: { id: row.id }, data: { leftOn: todayOf(), leftReason: reason?.trim() || null, role: 'member' } });
    await this.log(actor, 'clubs.members.left', id, { club: club.name, studentId }, ip);
    return this.get(id, actor);
  }

  /** Every club a student belongs or belonged to (student record, parent portal). */
  async ofStudent(studentId: string) {
    this.requireSchool();
    const rows = (await this.db.clubMembership.findMany({ where: { studentId }, select: MEMBER_SELECT })) as MemberRow[];
    if (rows.length === 0) return [];
    const clubs = (await this.db.club.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.clubId))] } }, select: CLUB_SELECT })) as ClubRow[];
    return rows
      .map((r) => {
        const c = clubs.find((x) => x.id === r.clubId);
        return {
          club: { id: r.clubId, name: c?.name ?? '', kind: (c?.kind ?? 'club') as ClubKind },
          role: r.role as ClubRole,
          roleLabel: ROLE_LABEL[r.role as ClubRole] ?? r.role,
          joinedOn: formatDay(new Date(r.joinedOn)),
          leftOn: r.leftOn ? formatDay(new Date(r.leftOn)) : null,
        };
      })
      .sort((a, b) => Number(a.leftOn !== null) - Number(b.leftOn !== null) || a.club.name.localeCompare(b.club.name));
  }

  // ------------------------------------------------------------ helpers

  /** clubs.manage, or the club's patron. */
  private async runs(actor: AuthContext, club: ClubRow): Promise<boolean> {
    if ((await this.auth.permissionsOf(actor.userId)).has(CLUBS_MANAGE)) return true;
    if (!club.patronId) return false;
    const staff = (await this.db.staffMember.findFirst({ where: { userId: actor.userId }, select: { id: true } })) as { id: string } | null;
    return staff?.id === club.patronId;
  }

  private async assertRuns(actor: AuthContext, club: ClubRow) {
    if (await this.runs(actor, club)) return;
    throw fail(403, { code: 'NOT_YOUR_CLUB', message: `Only the patron of ${club.name} (or the administrator) can change its members.` });
  }

  private async patron(id: string | null): Promise<string | null> {
    if (!id) return null;
    const s = await this.db.staffMember.findFirst({ where: { id, status: 'active' }, select: { id: true } });
    if (!s) throw fail(404, { code: 'STAFF_NOT_FOUND', message: 'The patron must be an active staff member of your school.' });
    return id;
  }

  private async assertUniqueName(name: string, exceptId: string | null) {
    const rows = (await this.db.club.findMany({ select: { id: true, name: true } })) as { id: string; name: string }[];
    if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase())) {
      throw fail(409, { code: 'CLUB_EXISTS', message: `There is already a club called ${name}.` });
    }
  }

  private async find(id: string): Promise<ClubRow> {
    const c = (await this.db.club.findFirst({ where: { id }, select: CLUB_SELECT })) as ClubRow | null;
    if (!c) throw fail(404, NOT_FOUND);
    return c;
  }

  private view(c: ClubRow, patrons: Map<string, string>, members: number): ClubView {
    return {
      id: c.id,
      name: c.name,
      kind: c.kind as ClubKind,
      description: c.description,
      meets: c.meets,
      capacity: c.capacity,
      patron: c.patronId ? { id: c.patronId, name: patrons.get(c.patronId) ?? '' } : null,
      active: c.active,
      members,
    };
  }

  private async staffNames(): Promise<Map<string, string>> {
    const rows = (await this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true } })) as { id: string; firstName: string; lastName: string }[];
    return new Map(rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`]));
  }

  private async students(ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? ((await this.db.student.findMany({ where: { id: { in: unique } }, select: { id: true, firstName: true, lastName: true, matricule: true } })) as {
          id: string;
          firstName: string;
          lastName: string;
          matricule: string;
        }[])
      : [];
    return new Map(rows.map((s) => [s.id, { id: s.id, fullName: `${s.lastName} ${s.firstName}`, matricule: s.matricule }]));
  }

  private async log(actor: AuthContext, action: string, id: string, detail: Prisma.InputJsonObject, ip: string | null) {
    await this.audit.record({ action, tenantId: currentTenantId(), actorUserId: actor.userId, entity: 'club', entityId: id, detail, ipAddress: ip });
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
