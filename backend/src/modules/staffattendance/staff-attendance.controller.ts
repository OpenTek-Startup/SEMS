import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { DayDto, DayQueryDto, PolicyDto, RangeQueryDto } from './dto/staff-attendance.dto';
import { StaffAttendanceService } from './staff-attendance.service';

const ip = (req: Request) => req.ip ?? null;
const RECORD = 'staffattendance.record.manage';
const REPORT = 'staffattendance.report.view';
const POLICY = 'staffattendance.policy.manage';

/**
 * /api/staff-attendance — staff check-in and check-out (module "staffattendance", SRS FR-HR-04).
 *   GET  /staff-attendance/policy             the working day (start, grace, end, time zone)
 *   PUT  /staff-attendance/policy             change it                       (staffattendance.policy.manage)
 *   GET  /staff-attendance/me                 today and your last 30 days     (any staff member)
 *   POST /staff-attendance/check-in           check in now                    (any staff member)
 *   POST /staff-attendance/check-out          check out now                   (any staff member)
 *   GET  /staff-attendance/day?date=          the register of a day           (staffattendance.record.manage)
 *   PUT  /staff-attendance/day                save the register of a day      (staffattendance.record.manage)
 *   GET  /staff-attendance/report?from=&to=   metrics per staff member        (staffattendance.report.view)
 */
@Controller('staff-attendance')
@RequireModule('staffattendance')
export class StaffAttendanceController {
  constructor(private readonly attendance: StaffAttendanceService) {}

  @Get('policy')
  policy() {
    return this.attendance.policy();
  }

  @Put('policy')
  @RequirePermission(POLICY)
  savePolicy(@CurrentAuth() auth: AuthContext, @Body() dto: PolicyDto, @Req() req: Request) {
    return this.attendance.savePolicy(auth, dto, ip(req));
  }

  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.attendance.me(auth);
  }

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  checkIn(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.attendance.checkIn(auth, ip(req));
  }

  @Post('check-out')
  @HttpCode(HttpStatus.OK)
  checkOut(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.attendance.checkOut(auth, ip(req));
  }

  @Get('day')
  @RequirePermission(RECORD)
  day(@Query() query: DayQueryDto) {
    return this.attendance.day(query.date);
  }

  @Put('day')
  @RequirePermission(RECORD)
  saveDay(@CurrentAuth() auth: AuthContext, @Body() dto: DayDto, @Req() req: Request) {
    return this.attendance.saveDay(auth, dto.date, dto.lines, ip(req));
  }

  @Get('report')
  @RequirePermission(REPORT)
  report(@Query() query: RangeQueryDto) {
    return this.attendance.report(query.from, query.to);
  }
}
