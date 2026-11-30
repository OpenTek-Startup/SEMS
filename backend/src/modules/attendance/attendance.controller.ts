import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AttendanceService } from './attendance.service';
import { AlertsQueryDto, DayQueryDto, RegisterQueryDto, SaveRegisterDto, StudentAttendanceQueryDto } from './dto/attendance.dto';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/attendance — daily registers (module "attendance").
 *   GET /attendance/register?sectionId=&day=     the register of a section for a day (today by default)  (attendance.register.take)
 *   PUT /attendance/register  { sectionId, day?, lines }   take or correct it; students not listed are present  (attendance.register.take)
 *   GET /attendance/day?day=                     every section on a day: taken or not, counts  (attendance.report.view)
 *   GET /attendance/student?studentId=&from=&to= a student's absences and late arrivals  (attendance.report.view)
 *   GET /attendance/alerts?from=&to=             students with chronic absences (current term by default)  (attendance.report.view)
 * Teachers see and take the registers of the classes they teach; holders of
 * attendance.register.edit_late see all of them and can correct past days.
 */
@Controller('attendance')
@RequireModule('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('register')
  @RequirePermission('attendance.register.take')
  register(@CurrentAuth() auth: AuthContext, @Query() query: RegisterQueryDto) {
    return this.attendance.register(auth, query.sectionId, query.day);
  }

  @Put('register')
  @RequirePermission('attendance.register.take')
  save(@CurrentAuth() auth: AuthContext, @Body() dto: SaveRegisterDto, @Req() req: Request) {
    return this.attendance.save(auth, dto, ip(req));
  }

  @Get('day')
  @RequirePermission('attendance.report.view')
  day(@CurrentAuth() auth: AuthContext, @Query() query: DayQueryDto) {
    return this.attendance.day(auth, query.day);
  }

  @Get('student')
  @RequirePermission('attendance.report.view')
  student(@Query() query: StudentAttendanceQueryDto) {
    return this.attendance.student(query.studentId, query.from, query.to);
  }

  @Get('alerts')
  @RequirePermission('attendance.report.view')
  alerts(@CurrentAuth() auth: AuthContext, @Query() query: AlertsQueryDto) {
    return this.attendance.alerts(auth, query.from, query.to);
  }
}
