import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { BackgroundDto, ContactsDto, HealthDto } from './dto/student-file.dto';
import { HEALTH_EDIT, StudentFileService } from './student-file.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/students/:id/... — the rest of a student's file (module "student", SRS FR-ST-01).
 *   GET /students/:id/file         background, emergency contacts, health ("hidden" without student.health.view)  (student.record.view)
 *   PUT /students/:id/background   { nationality, homeAddress, previousSchool }  (student.record.edit)
 *   PUT /students/:id/contacts     { contacts: [{ name, relationship?, phone }] } in calling order, at most 3  (student.record.edit)
 *   PUT /students/:id/health       { bloodGroup, allergies, conditions, medications, doctorName, doctorPhone, notes }  (student.health.edit)
 */
@RequireModule('student')
@Controller('students')
export class StudentFileController {
  constructor(private readonly files: StudentFileService) {}

  @Get(':id/file')
  @RequirePermission('student.record.view')
  file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.files.file(auth, id, ip(req));
  }

  @Put(':id/background')
  @RequirePermission('student.record.edit')
  background(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BackgroundDto, @Req() req: Request) {
    return this.files.setBackground(auth, id, dto, ip(req));
  }

  @Put(':id/contacts')
  @RequirePermission('student.record.edit')
  contacts(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContactsDto, @Req() req: Request) {
    return this.files.setContacts(auth, id, dto.contacts, ip(req));
  }

  @Put(':id/health')
  @RequirePermission(HEALTH_EDIT)
  health(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HealthDto, @Req() req: Request) {
    return this.files.setHealth(auth, id, dto, ip(req));
  }
}
