import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule } from '../../core/auth/decorators';
import { DisciplineService } from './discipline.service';
import { ListQueryDto, RecordDto, VoidDto } from './dto/discipline.dto';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/discipline — conduct records (module "discipline", SRS FR-AC-08).
 * The service checks who may do what (permissions differ by kind of record,
 * and families see their own children):
 *   GET  /discipline?kind&from&to&voided&limit   the school's records and current suspensions
 *        (discipline.record.view; a teacher who only logs: their own)
 *   GET  /discipline/students/:studentId          a student's record and conduct summary
 *        (staff as above; a linked parent or the student: what is meant for the family)
 *   POST /discipline/records                      { studentId, kind, category, severity?, points?, description, occurredOn, startsOn?, endsOn?, infractionId?, staffOnly? }
 *        commendation, infraction: discipline.incident.log; sanction, suspension, expulsion: discipline.sanction.manage
 *   POST /discipline/records/:id/void             { reason }   (discipline.sanction.manage; one's own on the day)
 */
@RequireModule('discipline')
@Controller('discipline')
export class DisciplineController {
  constructor(private readonly discipline: DisciplineService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query() q: ListQueryDto) {
    return this.discipline.list(auth, q);
  }

  @Get('students/:studentId')
  forStudent(@CurrentAuth() auth: AuthContext, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.discipline.forStudent(auth, studentId);
  }

  @Post('records')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: RecordDto, @Req() req: Request) {
    return this.discipline.create(auth, dto, ip(req));
  }

  @Post('records/:id/void')
  @HttpCode(HttpStatus.OK)
  void(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto, @Req() req: Request) {
    return this.discipline.void(auth, id, dto.reason, ip(req));
  }
}
