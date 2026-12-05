import { Body, Controller, Delete, Get, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { ClearSlotQueryDto, PeriodsDto, SectionTimetableQueryDto, SlotDto, TeacherTimetableQueryDto, YearQueryDto } from './dto/timetable.dto';
import { TimetableService } from './timetable.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/timetable — the weekly timetable (module "timetable", SRS FR-AC-03).
 *   GET    /timetable/periods?yearId=                    the bell times of the year  (academic.structure.view)
 *   PUT    /timetable/periods { yearId?, periods[] }     replace them  (timetable.schedule.manage)
 *   GET    /timetable/section?sectionId=&yearId=         one class's week  (academic.structure.view)
 *   GET    /timetable/teacher?staffMemberId=&yearId=     a teacher's week; your own without staffMemberId  (academic.structure.view)
 *   PUT    /timetable/slots { sectionId, day, period, subjectId, room? }   put a lesson in a cell  (timetable.schedule.manage)
 *   DELETE /timetable/slots?sectionId=&day=&period=      empty the cell  (timetable.schedule.manage)
 */
@Controller('timetable')
@RequireModule('timetable')
export class TimetableController {
  constructor(private readonly timetable: TimetableService) {}

  @Get('periods')
  @RequirePermission('academic.structure.view')
  periods(@Query() query: YearQueryDto) {
    return this.timetable.periods(query.yearId);
  }

  @Put('periods')
  @RequirePermission('timetable.schedule.manage')
  savePeriods(@CurrentAuth() auth: AuthContext, @Body() dto: PeriodsDto, @Req() req: Request) {
    return this.timetable.savePeriods(auth, dto.yearId, dto.periods, ip(req));
  }

  @Get('section')
  @RequirePermission('academic.structure.view')
  section(@Query() query: SectionTimetableQueryDto) {
    return this.timetable.section(query.sectionId, query.yearId);
  }

  @Get('teacher')
  @RequirePermission('academic.structure.view')
  teacher(@CurrentAuth() auth: AuthContext, @Query() query: TeacherTimetableQueryDto) {
    return this.timetable.teacher(auth, query.staffMemberId, query.yearId);
  }

  @Put('slots')
  @RequirePermission('timetable.schedule.manage')
  setSlot(@CurrentAuth() auth: AuthContext, @Body() dto: SlotDto, @Req() req: Request) {
    return this.timetable.setSlot(auth, dto, ip(req));
  }

  @Delete('slots')
  @RequirePermission('timetable.schedule.manage')
  clearSlot(@CurrentAuth() auth: AuthContext, @Query() query: ClearSlotQueryDto, @Req() req: Request) {
    return this.timetable.clearSlot(auth, query.sectionId, query.day, query.period, query.yearId, ip(req));
  }
}
