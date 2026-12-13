import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CertificationDto, ContractDto, DepartmentDto, EndingQueryDto } from './dto/hr.dto';
import { HrService } from './hr.service';

const ip = (req: Request) => req.ip ?? null;
const VIEW = 'staff.record.view';
const EDIT = 'staff.record.edit';

/**
 * /api/hr — departments and contracts (module "staff", SRS FR-HR-01).
 *   GET    /hr/departments               with head and number of active members  (staff.record.view)
 *   POST   /hr/departments { name, headStaffId? }   (staff.record.edit)
 *   PATCH  /hr/departments/:id { name, headStaffId? }   (staff.record.edit)
 *   DELETE /hr/departments/:id           only when empty  (staff.record.edit)
 *   PUT    /hr/staff/:id/contract { departmentId?, contractType, contractStart, contractEnd? }  (staff.record.edit)
 *   GET    /hr/contracts/ending?within=60   contracts ending soon or ended  (staff.record.view)
 *   GET    /hr/staff/:id/certifications     qualifications on the dossier   (staff.record.view)
 *   POST   /hr/staff/:id/certifications { title, issuer, reference?, issuedOn, expiresOn? }  (staff.record.edit)
 *   DELETE /hr/certifications/:id        (staff.record.edit)
 *   GET    /hr/certifications/expiring?within=60   (staff.record.view)
 */
@RequireModule('staff')
@Controller('hr')
export class HrController {
  constructor(private readonly hr: HrService) {}

  @Get('departments')
  @RequirePermission(VIEW)
  departments() {
    return this.hr.departments();
  }

  @Post('departments')
  @RequirePermission(EDIT)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: DepartmentDto, @Req() req: Request) {
    return this.hr.createDepartment(auth, dto, ip(req));
  }

  @Patch('departments/:id')
  @RequirePermission(EDIT)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepartmentDto, @Req() req: Request) {
    return this.hr.updateDepartment(auth, id, dto, ip(req));
  }

  @Delete('departments/:id')
  @RequirePermission(EDIT)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.hr.deleteDepartment(auth, id, ip(req));
  }

  @Put('staff/:id/contract')
  @RequirePermission(EDIT)
  contract(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractDto, @Req() req: Request) {
    return this.hr.setContract(auth, id, dto, ip(req));
  }

  @Get('contracts/ending')
  @RequirePermission(VIEW)
  ending(@Query() q: EndingQueryDto) {
    return this.hr.ending(q.within ?? 60);
  }

  @Get('staff/:id/certifications')
  @RequirePermission(VIEW)
  certifications(@Param('id', ParseUUIDPipe) id: string) {
    return this.hr.certifications(id);
  }

  @Post('staff/:id/certifications')
  @RequirePermission(EDIT)
  addCertification(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CertificationDto, @Req() req: Request) {
    return this.hr.addCertification(auth, id, dto, ip(req));
  }

  @Delete('certifications/:id')
  @RequirePermission(EDIT)
  removeCertification(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.hr.removeCertification(auth, id, ip(req));
  }

  @Get('certifications/expiring')
  @RequirePermission(VIEW)
  expiring(@Query() q: EndingQueryDto) {
    return this.hr.expiringCertifications(q.within ?? 60);
  }
}
