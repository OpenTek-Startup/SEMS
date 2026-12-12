import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AttendanceService } from './attendance.service';
import { AlertsQueryDto, DayQueryDto, RegisterQueryDto, SaveRegisterDto, StudentAttendanceQueryDto } from './dto/attendance.dto';
import { LessonQueryDto, LessonsQueryDto, SaveLessonDto, StudentLessonsQueryDto } from './dto/lessons.dto';
import { LessonsService } from './lessons.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/attendance — daily registers (module "attendance").
 *   GET /attendance/register?sectionId=&day=     the register of a section for a day (today by default)  (attendance.register.take)
 *   PUT /attendance/register  { sectionId, day?, lines }   take or correct it; students not listed are present  (attendance.register.take)
 *   GET /attendance/day?day=                     every section on a day: taken or not, counts  (attendance.report.view)
 *   GET /attendance/student?studentId=&from=&to= a student's absences and late arrivals  (attendance.report.view)
 *   GET /attendance/alerts?from=&to=             students with chronic absences (current term by default)  (attendance.report.view)
 * Lesson registers (period level, FR-AC-07):
 *   GET /attendance/lessons?day=                 my lessons of the day (every lesson with edit_late), taken or not  (attendance.register.take)
 *   GET /attendance/lesson?sectionId=&period=&day=   one lesson's register, with each student's day status  (attendance.register.take)
 *   PUT /attendance/lesson { sectionId, period, day?, lines }   take or correct it  (attendance.register.take)
 *   GET /attendance/lessons/student?studentId=&from=&to=   lessons by subject, lessons skipped  (attendance.report.view)
 * Teachers see and take the registers of the classes they teach; holders of
 * attendance.register.edit_late see all of them and can correct past days.
 */
@Controller('attendance')
@RequireModule('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly lessonRegisters: LessonsService,
  ) {}

  @Get('lessons')
  @RequirePermission('attendance.register.take')
  lessons(@CurrentAuth() auth: AuthContext, @Query() q: LessonsQueryDto) {
    return this.lessonRegisters.lessons(auth, q.day);
  }

  @Get('lessons/student')
  @RequirePermission('attendance.report.view')
  studentLessons(@Query() q: StudentLessonsQueryDto) {
    return this.lessonRegisters.student(q.studentId, q.from, q.to);
  }

  @Get('lesson')
  @RequirePermission('attendance.register.take')
  lesson(@CurrentAuth() auth: AuthContext, @Query() q: LessonQueryDto) {
    return this.lessonRegisters.register(auth, q.sectionId, q.period, q.day);
  }

  @Put('lesson')
  @RequirePermission('attendance.register.take')
  saveLesson(@CurrentAuth() auth: AuthContext, @Body() dto: SaveLessonDto, @Req() req: Request) {
    return this.lessonRegisters.save(auth, dto, ip(req));
  }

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
