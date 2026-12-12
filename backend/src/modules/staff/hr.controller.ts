import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { ContractDto, DepartmentDto, EndingQueryDto } from './dto/hr.dto';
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
}
