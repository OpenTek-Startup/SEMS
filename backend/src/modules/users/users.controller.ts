import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequirePermission } from '../../core/auth/decorators';
import { RoleDto } from './dto/role.dto';
import { CreateUserDto, SetUserRolesDto, SetUserStatusDto } from './dto/users.dto';
import { RolesService } from './roles.service';
import { UsersService } from './users.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/users — user administration inside the current school.
 * Each route names the permission it needs; AuthGuard checks it.
 */
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('core.user.view')
  list() {
    return this.users.list();
  }

  @Post()
  @RequirePermission('core.user.manage')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateUserDto, @Req() req: Request) {
    return this.users.create(auth, dto, ip(req));
  }

  @Patch(':id/status')
  @RequirePermission('core.user.manage')
  setStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetUserStatusDto,
    @Req() req: Request,
  ) {
    return this.users.setStatus(auth, id, dto.status, ip(req));
  }

  @Put(':id/roles')
  @RequirePermission('core.role.manage')
  setRoles(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetUserRolesDto,
    @Req() req: Request,
  ) {
    return this.users.setRoles(auth, id, dto.roleIds, ip(req));
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('core.user.manage')
  resetPassword(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.users.resetPassword(auth, id, ip(req));
  }
}

/**
 * /api/roles — the school's roles (SRS FR-ID-01).
 *   GET    /roles               roles with permissions and holders   (core.user.view)
 *   GET    /roles/permissions   what a role can be given, by module  (core.role.manage)
 *   POST   /roles               { name, description?, permissions[] } (core.role.manage)
 *   PUT    /roles/:id           change a custom role                 (core.role.manage)
 *   DELETE /roles/:id           remove a custom role nobody holds    (core.role.manage)
 */
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermission('core.user.view')
  list() {
    return this.roles.list();
  }

  @Get('permissions')
  @RequirePermission('core.role.manage')
  catalogue(@CurrentAuth() auth: AuthContext) {
    return this.roles.catalogue(auth);
  }

  @Post()
  @RequirePermission('core.role.manage')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: RoleDto, @Req() req: Request) {
    return this.roles.create(auth, dto, ip(req));
  }

  @Put(':id')
  @RequirePermission('core.role.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleDto, @Req() req: Request) {
    return this.roles.update(auth, id, dto, ip(req));
  }

  @Delete(':id')
  @RequirePermission('core.role.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.roles.remove(auth, id, ip(req));
  }
}
