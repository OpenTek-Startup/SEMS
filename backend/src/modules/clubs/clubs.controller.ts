import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CLUBS_MANAGE, ClubsService } from './clubs.service';
import { ClubDto, ClubsQueryDto, JoinDto, LeaveDto, RoleDto } from './dto/clubs.dto';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/clubs — clubs, teams and societies (module "clubs", SRS FR-ST-04).
 *   GET  /clubs?all=                          clubs with their number of members  (clubs.view)
 *   GET  /clubs/student/:studentId            a student's clubs, past ones too  (clubs.view)
 *   GET  /clubs/:id                           members and former members  (clubs.view)
 *   POST /clubs                               { name, kind, description?, meets?, capacity?, patronId? }  (clubs.manage)
 *   PATCH /clubs/:id                          same body  (clubs.manage)
 *   POST /clubs/:id/close, /clubs/:id/reopen  (clubs.manage)
 *   POST /clubs/:id/members { studentIds, joinedOn? }          (clubs.manage, or the club's patron)
 *   PUT  /clubs/:id/members/:studentId/role { role }           (clubs.manage, or the patron)
 *   POST /clubs/:id/members/:studentId/leave { reason? }       (clubs.manage, or the patron)
 */
@RequireModule('clubs')
@Controller('clubs')
export class ClubsController {
  constructor(private readonly clubs: ClubsService) {}

  @Get()
  @RequirePermission('clubs.view')
  list(@Query() q: ClubsQueryDto) {
    return this.clubs.list(q.all === 'true');
  }

  @Get('student/:studentId')
  @RequirePermission('clubs.view')
  ofStudent(@Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.clubs.ofStudent(studentId);
  }

  @Get(':id')
  @RequirePermission('clubs.view')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.clubs.get(id, auth);
  }

  @Post()
  @RequirePermission(CLUBS_MANAGE)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: ClubDto, @Req() req: Request) {
    return this.clubs.create(auth, dto, ip(req));
  }

  @Patch(':id')
  @RequirePermission(CLUBS_MANAGE)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ClubDto, @Req() req: Request) {
    return this.clubs.update(auth, id, dto, ip(req));
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(CLUBS_MANAGE)
  close(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.clubs.setActive(auth, id, false, ip(req));
  }

  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(CLUBS_MANAGE)
  reopen(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.clubs.setActive(auth, id, true, ip(req));
  }

  @Post(':id/members')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('clubs.view')
  join(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: JoinDto, @Req() req: Request) {
    return this.clubs.join(auth, id, dto.studentIds, dto.joinedOn, ip(req));
  }

  @Put(':id/members/:studentId/role')
  @RequirePermission('clubs.view')
  role(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body() dto: RoleDto, @Req() req: Request) {
    return this.clubs.setRole(auth, id, studentId, dto.role, ip(req));
  }

  @Post(':id/members/:studentId/leave')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('clubs.view')
  leave(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body() dto: LeaveDto, @Req() req: Request) {
    return this.clubs.leave(auth, id, studentId, dto.reason, ip(req));
  }
}
