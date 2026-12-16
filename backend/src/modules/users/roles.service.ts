import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { ModuleRegistryService } from '../../core/modules/module-registry.service';
import { effectivePermissions } from '../../core/modules/module-rules';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import type { RoleDto } from './dto/role.dto';
import { checkRoleName, checkRolePermissions, permissionChanges, ROLE_DESCRIPTION_MAX, type Problem } from './role-rules';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  if (status === 403) return new ForbiddenException(problem);
  return new BadRequestException(problem);
}

type RoleRow = { id: string; name: string; description: string | null; archetype: string | null; isSystem: boolean; permissions: { permission: { code: string } }[] };

export interface RoleView {
  id: string;
  name: string;
  description: string | null;
  archetype: string | null;
  /** base role: cannot be renamed, changed or removed */
  isSystem: boolean;
  permissions: string[];
  users: number;
}

export interface PermissionGroup {
  module: { code: string; name: string };
  /** yours: the person asking holds it, so can give it (only set when asked by a person) */
  permissions: { code: string; description: string | null; yours?: boolean }[];
}

/**
 * Custom roles (SRS FR-ID-01, permission core.role.manage). A school creates
 * roles from the permissions of its active modules, changes them and removes
 * those nobody holds. Base roles are fixed. Every change is audited with the
 * permissions added and removed.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  /** The roles with their (effective) permissions and how many people hold each. */
  async list(): Promise<RoleView[]> {
    const tenantId = this.requireSchool();
    const active = await this.modules.activeModules(tenantId);
    const [rows, links] = await Promise.all([
      this.db.role.findMany({
        select: { id: true, name: true, description: true, archetype: true, isSystem: true, permissions: { select: { permission: { select: { code: true } } } } },
      }) as Promise<RoleRow[]>,
      this.db.userRole.findMany({ select: { roleId: true } }) as Promise<{ roleId: string }[]>,
    ]);
    const count = new Map<string, number>();
    for (const l of links) count.set(l.roleId, (count.get(l.roleId) ?? 0) + 1);
    return rows
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        archetype: r.archetype,
        isSystem: r.isSystem,
        permissions: effectivePermissions(
          r.permissions.map((p) => p.permission.code),
          active,
        ).sort((a, b) => a.localeCompare(b)),
        users: count.get(r.id) ?? 0,
      }))
      .sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name));
  }

  /** The permissions a role can be given: those of the school's active modules, by module. */
  async catalogue(actor?: AuthContext): Promise<PermissionGroup[]> {
    const tenantId = this.requireSchool();
    const held = actor ? await this.auth.permissionsOf(actor.userId) : null;
    const active = await this.modules.activeModules(tenantId);
    const rows = (await this.db.permission.findMany({
      select: { code: true, description: true, module: { select: { code: true, name: true } } },
    })) as { code: string; description: string | null; module: { code: string; name: string } }[];
    const groups = new Map<string, PermissionGroup>();
    for (const p of rows) {
      if (!active.has(p.module.code)) continue;
      const g = groups.get(p.module.code) ?? { module: p.module, permissions: [] };
      g.permissions.push(held ? { code: p.code, description: p.description, yours: held.has(p.code) } : { code: p.code, description: p.description });
      groups.set(p.module.code, g);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, permissions: g.permissions.sort((a, b) => a.code.localeCompare(b.code)) }))
      .sort((a, b) => a.module.name.localeCompare(b.module.name));
  }

  async create(actor: AuthContext, dto: RoleDto, ip: string | null): Promise<RoleView[]> {
    const tenantId = this.requireSchool();
    const roles = await this.list();
    const name = checkRoleName(dto.name, roles.map((r) => r.name));
    if (!name.ok) throw fail(name.problem.code === 'ROLE_EXISTS' ? 409 : 400, name.problem);
    const codes = await this.checkPermissions(actor, dto.permissions);
    const ids = await this.permissionIds(codes);
    const roleId = await this.db.$transaction(async (tx) => {
      const role = await tx.role.create({ data: { tenantId, name: name.value, description: this.description(dto.description), archetype: null, isSystem: false }, select: { id: true } });
      await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: role.id, permissionId, tenantId })) });
      return role.id;
    });
    await this.audit.record({ action: 'core.role.created', tenantId, actorUserId: actor.userId, entity: 'role', entityId: roleId, detail: { name: name.value, permissions: codes }, ipAddress: ip });
    return this.list();
  }

  async update(actor: AuthContext, id: string, dto: RoleDto, ip: string | null): Promise<RoleView[]> {
    const tenantId = this.requireSchool();
    const roles = await this.list();
    const role = roles.find((r) => r.id === id);
    if (!role) throw fail(404, { code: 'ROLE_NOT_FOUND', message: 'This role does not exist in your school.' });
    if (role.isSystem) throw fail(409, { code: 'BASE_ROLE', message: `${role.name} is a base role: it cannot be changed. Create a custom role instead.` });
    const name = checkRoleName(dto.name, roles.filter((r) => r.id !== id).map((r) => r.name));
    if (!name.ok) throw fail(name.problem.code === 'ROLE_EXISTS' ? 409 : 400, name.problem);
    const codes = await this.checkPermissions(actor, dto.permissions);
    // Permissions of modules switched off stay on the role (they come back with the module).
    const stored = (await this.db.rolePermission.findMany({ where: { roleId: id }, select: { permission: { select: { code: true } } } })) as { permission: { code: string } }[];
    const active = await this.modules.activeModules(tenantId);
    const dormant = stored.map((s) => s.permission.code).filter((c) => !effectivePermissions([c], active).length);
    const ids = await this.permissionIds([...codes, ...dormant]);
    const changes = permissionChanges(role.permissions, codes);
    await this.db.$transaction(async (tx) => {
      await tx.role.update({ where: { id }, data: { name: name.value, description: this.description(dto.description) } });
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId, tenantId })) });
    });
    await this.audit.record({
      action: 'core.role.updated',
      tenantId,
      actorUserId: actor.userId,
      entity: 'role',
      entityId: id,
      detail: { name: name.value, ...(name.value !== role.name ? { renamedFrom: role.name } : {}), added: changes.added, removed: changes.removed },
      ipAddress: ip,
    });
    return this.list();
  }

  /** Only a custom role nobody holds can be removed. */
  async remove(actor: AuthContext, id: string, ip: string | null): Promise<RoleView[]> {
    const tenantId = this.requireSchool();
    const role = (await this.list()).find((r) => r.id === id);
    if (!role) throw fail(404, { code: 'ROLE_NOT_FOUND', message: 'This role does not exist in your school.' });
    if (role.isSystem) throw fail(409, { code: 'BASE_ROLE', message: `${role.name} is a base role: it cannot be removed.` });
    if (role.users > 0) throw fail(409, { code: 'ROLE_IN_USE', message: `${role.users} person(s) hold ${role.name}: give them another role first.` });
    await this.db.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.role.delete({ where: { id } });
    });
    await this.audit.record({ action: 'core.role.deleted', tenantId, actorUserId: actor.userId, entity: 'role', entityId: id, detail: { name: role.name, permissions: role.permissions }, ipAddress: ip });
    return this.list();
  }

  // ------------------------------------------------------------ helpers

  private async checkPermissions(actor: AuthContext, requested: string[]): Promise<string[]> {
    const catalogue = new Set((await this.catalogue()).flatMap((g) => g.permissions.map((p) => p.code)));
    const checked = checkRolePermissions(requested, catalogue, await this.auth.permissionsOf(actor.userId));
    if (!checked.ok) throw fail(checked.problem.code === 'NOT_YOURS_TO_GIVE' ? 403 : 400, checked.problem);
    return checked.value;
  }

  private async permissionIds(codes: string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const rows = (await this.db.permission.findMany({ where: { code: { in: codes } }, select: { id: true } })) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private description(raw: string | null | undefined): string | null {
    const v = (raw ?? '').trim();
    return v ? v.slice(0, ROLE_DESCRIPTION_MAX) : null;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
