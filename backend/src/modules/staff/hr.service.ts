import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf } from '../academic/academic-rules';
import type { ContractDto, DepartmentDto } from './dto/hr.dto';
import { checkContract, checkDepartmentName, CONTRACT_LABEL, endingContracts, type ContractType } from './hr-rules';
import type { Problem } from './staff-rules';
import { StaffService } from './staff.service';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

type DepartmentRow = { id: string; name: string; headStaffId: string | null };

/**
 * Departments and employment contracts (module "staff", SRS FR-HR-01).
 * A department has a unique name and an optional head; each staff member has
 * a department and a contract (type, start, end). Contracts ending soon, or
 * already ended for people still active, are listed so the school acts in
 * time.
 */
@Injectable()
export class HrService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly staff: StaffService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  async departments() {
    this.requireSchool();
    const [rows, staff] = await Promise.all([
      this.db.department.findMany({ select: { id: true, name: true, headStaffId: true } }) as Promise<DepartmentRow[]>,
      this.db.staffMember.findMany({ select: { id: true, firstName: true, lastName: true, departmentId: true, status: true } }) as Promise<
        { id: string; firstName: string; lastName: string; departmentId: string | null; status: string }[]
      >,
    ]);
    const name = new Map(staff.map((s) => [s.id, `${s.firstName} ${s.lastName}`]));
    return rows
      .map((d) => ({
        id: d.id,
        name: d.name,
        head: d.headStaffId ? { id: d.headStaffId, name: name.get(d.headStaffId) ?? '' } : null,
        members: staff.filter((s) => s.departmentId === d.id && s.status === 'active').length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createDepartment(actor: AuthContext, dto: DepartmentDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const name = await this.uniqueName(dto.name, null);
    const headStaffId = await this.activeStaff(dto.headStaffId ?? null);
    const row = (await this.db.department.create({ data: { tenantId, name, headStaffId }, select: { id: true } })) as { id: string };
    await this.log(actor, 'staff.department.created', row.id, { name }, ip);
    // The head belongs to the department they lead.
    if (headStaffId) await this.db.staffMember.update({ where: { id: headStaffId }, data: { departmentId: row.id } });
    return this.departments();
  }

  async updateDepartment(actor: AuthContext, id: string, dto: DepartmentDto, ip: string | null) {
    this.requireSchool();
    await this.findDepartment(id);
    const name = await this.uniqueName(dto.name, id);
    const headStaffId = await this.activeStaff(dto.headStaffId ?? null);
    await this.db.department.update({ where: { id }, data: { name, headStaffId } });
    if (headStaffId) await this.db.staffMember.update({ where: { id: headStaffId }, data: { departmentId: id } });
    await this.log(actor, 'staff.department.updated', id, { name, headStaffId }, ip);
    return this.departments();
  }

  /** Only an empty department can go. */
  async deleteDepartment(actor: AuthContext, id: string, ip: string | null) {
    this.requireSchool();
    const d = await this.findDepartment(id);
    const members = await this.db.staffMember.count({ where: { departmentId: id } });
    if (members > 0) throw fail(409, { code: 'DEPARTMENT_NOT_EMPTY', message: `${d.name} still has ${members} staff member(s): move them first.` });
    await this.db.department.deleteMany({ where: { id } });
    await this.log(actor, 'staff.department.deleted', id, { name: d.name }, ip);
    return this.departments();
  }

  /** A staff member's department and contract. */
  async setContract(actor: AuthContext, staffId: string, dto: ContractDto, ip: string | null) {
    this.requireSchool();
    const before = await this.staff.get(staffId);
    const end = dto.contractEnd ?? null;
    const problem = checkContract({ type: dto.contractType, start: dto.contractStart, end });
    if (problem) throw fail(400, problem);
    const start = parseDay(dto.contractStart);
    const endDate = end ? parseDay(end) : null;
    if (!start || (end && !endDate)) throw fail(400, { code: 'INVALID_DAY', message: 'The contract dates are not real dates.' });
    const departmentId = dto.departmentId ?? null;
    if (departmentId) await this.findDepartment(departmentId);
    await this.db.staffMember.update({ where: { id: staffId }, data: { departmentId, contractType: dto.contractType, contractStart: start, contractEnd: endDate } });
    await this.log(actor, 'staff.contract.updated', staffId, {
      staff: before.fullName,
      before: before.contract,
      after: { type: dto.contractType, start: dto.contractStart, end },
      departmentId,
    }, ip);
    return this.staff.get(staffId);
  }

  /** Contracts of active staff ending within `within` days (default 60), or already ended. */
  async ending(within = 60) {
    this.requireSchool();
    const rows = (await this.db.staffMember.findMany({
      where: { status: 'active', contractEnd: { not: null } },
      select: { id: true, staffNumber: true, firstName: true, lastName: true, position: true, status: true, contractType: true, contractEnd: true, departmentId: true },
    })) as { id: string; staffNumber: string; firstName: string; lastName: string; position: string; status: string; contractType: string | null; contractEnd: Date | null; departmentId: string | null }[];
    const departments = new Map(((await this.db.department.findMany({ select: { id: true, name: true } })) as { id: string; name: string }[]).map((d) => [d.id, d.name]));
    const today = formatDay(todayOf());
    return {
      today,
      within,
      contracts: endingContracts(
        rows.map((r) => ({ ...r, contractEnd: r.contractEnd ? formatDay(new Date(r.contractEnd)) : null })),
        today,
        within,
      ).map((r) => ({
        staff: { id: r.id, staffNumber: r.staffNumber, fullName: `${r.lastName} ${r.firstName}`, position: r.position },
        department: r.departmentId ? (departments.get(r.departmentId) ?? null) : null,
        contractType: r.contractType,
        contractLabel: r.contractType ? (CONTRACT_LABEL[r.contractType as ContractType] ?? r.contractType) : null,
        contractEnd: r.contractEnd!,
        daysLeft: r.daysLeft,
      })),
    };
  }

  // ------------------------------------------------------------ helpers

  private async uniqueName(raw: string, exceptId: string | null): Promise<string> {
    const checked = checkDepartmentName(raw);
    if (!checked.ok) throw fail(400, checked.problem);
    const rows = (await this.db.department.findMany({ select: { id: true, name: true } })) as { id: string; name: string }[];
    if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === checked.value.toLowerCase())) {
      throw fail(409, { code: 'DEPARTMENT_EXISTS', message: `There is already a department called ${checked.value}.` });
    }
    return checked.value;
  }

  private async activeStaff(id: string | null): Promise<string | null> {
    if (!id) return null;
    const s = await this.db.staffMember.findFirst({ where: { id, status: 'active' }, select: { id: true } });
    if (!s) throw fail(404, { code: 'STAFF_NOT_FOUND', message: 'The head of department must be an active staff member.' });
    return id;
  }

  private async findDepartment(id: string): Promise<DepartmentRow> {
    const d = (await this.db.department.findFirst({ where: { id }, select: { id: true, name: true, headStaffId: true } })) as DepartmentRow | null;
    if (!d) throw fail(404, { code: 'DEPARTMENT_NOT_FOUND', message: 'This department does not exist in your school.' });
    return d;
  }

  private async log(actor: AuthContext, action: string, id: string, detail: Prisma.InputJsonObject, ip: string | null) {
    await this.audit.record({ action, tenantId: currentTenantId(), actorUserId: actor.userId, entity: action.includes('contract') ? 'staff_member' : 'department', entityId: id, detail, ipAddress: ip });
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
