import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CoverDto, CreateLeaveDto, LeaveActionDto, ListLeaveQueryDto, PolicyDto } from './dto/leave.dto';
import { LEAVE_COVER, LEAVE_POLICY, LeaveService } from './leave.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/leave — staff leave (module "leave", SRS FR-HR-01 and FR-HR-02).
 *   GET  /leave/policy                 working days a year per type of leave  (any staff)
 *   PUT  /leave/policy { lines[] }     set them  (leave.policy.manage)
 *   GET  /leave/mine                   your balances, requests and the lessons you cover
 *   POST /leave { type, startDate, endDate, reason }   ask for leave (your own staff record)
 *   GET  /leave?status=&staffMemberId= every request  (review, approve or cover permission)
 *   GET  /leave/:id                    one request, with balances and what you may do
 *   POST /leave/:id/action { action, note? }   recommend | approve | reject | cancel
 *   GET  /leave/:id/cover              missed lessons, substitutes and free teachers
 *   PUT  /leave/:id/cover { date, slotId, substituteStaffMemberId|null }  (leave.cover.manage)
 *
 * Asking for leave needs no permission: any staff member with a linked
 * account may. Who may review or approve is checked in the service.
 */
@Controller('leave')
@RequireModule('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('policy')
  policy() {
    return this.leave.policy();
  }

  @Put('policy')
  @RequirePermission(LEAVE_POLICY)
  savePolicy(@CurrentAuth() auth: AuthContext, @Body() dto: PolicyDto, @Req() req: Request) {
    return this.leave.savePolicy(auth, dto.lines, ip(req));
  }

  @Get('mine')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.leave.mine(auth);
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateLeaveDto, @Req() req: Request) {
    return this.leave.create(auth, dto, ip(req));
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListLeaveQueryDto) {
    return this.leave.list(auth, query);
  }

  @Get(':id')
  one(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.one(auth, id);
  }

  @Post(':id/action')
  @HttpCode(HttpStatus.OK)
  act(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeaveActionDto, @Req() req: Request) {
    return this.leave.act(auth, id, dto.action, dto.note, ip(req));
  }

  @Get(':id/cover')
  cover(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.cover(auth, id);
  }

  @Put(':id/cover')
  @RequirePermission(LEAVE_COVER)
  setCover(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CoverDto, @Req() req: Request) {
    return this.leave.setCover(auth, id, dto, ip(req));
  }
}
