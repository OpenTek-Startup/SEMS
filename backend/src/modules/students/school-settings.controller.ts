import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { MatriculeTemplateDto } from './dto/matricule.dto';
import { StudentService } from './student.service';

/**
 * /api/school/matricule-template — how new matricules are made (FR-ID-03).
 *   GET  the template and the next matricule it gives   (student.record.view)
 *   PUT  { template } e.g. NBC/{YYYY}/####               (core.settings.manage)
 */
@RequireModule('student')
@Controller('school')
export class SchoolSettingsController {
  constructor(private readonly students: StudentService) {}

  @Get('matricule-template')
  @RequirePermission('student.record.view')
  get() {
    return this.students.matriculeSettings();
  }

  @Put('matricule-template')
  @RequirePermission('core.settings.manage')
  set(@CurrentAuth() auth: AuthContext, @Body() dto: MatriculeTemplateDto, @Req() req: Request) {
    return this.students.setMatriculeTemplate(auth, dto.template, req.ip ?? null);
  }
}
