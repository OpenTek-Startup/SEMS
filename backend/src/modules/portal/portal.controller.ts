import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { GuardianDto, ReportCardQueryDto } from './dto/portal.dto';
import { PortalService } from './portal.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * Guardians of a student (school side) and the parent portal.
 *   GET    /students/:id/guardians                       linked guardian accounts  (student.record.view)
 *   POST   /students/:id/guardians { email, firstName?, lastName?, relationship? }
 *          link a guardian; a new email gets a Parent account and a temporary password, shown once  (student.guardian.manage)
 *   DELETE /students/:id/guardians/:userId               unlink  (student.guardian.manage)
 *   GET    /portal/children                              the signed-in guardian's children: published results, attendance, fees  (student.portal.view)
 *   GET    /portal/report-card?studentId=&termId=        a child's published report card  (student.portal.view)
 */
@Controller()
@RequireModule('student')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get('students/:id/guardians')
  @RequirePermission('student.record.view')
  guardians(@Param('id', ParseUUIDPipe) id: string) {
    return this.portal.guardians(id);
  }

  @Post('students/:id/guardians')
  @RequirePermission('student.guardian.manage')
  addGuardian(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GuardianDto, @Req() req: Request) {
    return this.portal.addGuardian(auth, id, dto, ip(req));
  }

  @Delete('students/:id/guardians/:userId')
  @RequirePermission('student.guardian.manage')
  removeGuardian(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: Request,
  ) {
    return this.portal.removeGuardian(auth, id, userId, ip(req));
  }

  @Get('portal/children')
  @RequirePermission('student.portal.view')
  children(@CurrentAuth() auth: AuthContext) {
    return this.portal.children(auth);
  }

  @Get('portal/report-card')
  @RequirePermission('student.portal.view')
  reportCard(@CurrentAuth() auth: AuthContext, @Query() query: ReportCardQueryDto) {
    return this.portal.reportCard(auth, query.studentId, query.termId);
  }
}
