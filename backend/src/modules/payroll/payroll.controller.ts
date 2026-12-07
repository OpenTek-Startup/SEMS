import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CancelDto, RunDto, ScaleDto, SettingsDto, StaffPayDto } from './dto/payroll.dto';
import { PAYROLL_APPROVE, PAYROLL_REPORT, PAYROLL_RUN, PAYROLL_SETUP, PayrollService } from './payroll.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/payroll — payroll and deductions (module "payroll", SRS FR-HR-03).
 *   GET    /payroll/setup                    scales, staff pay, deductions      (payroll.setup.manage)
 *   PUT    /payroll/scales                   create or change a salary scale    (payroll.setup.manage)
 *   DELETE /payroll/scales/:id               remove a scale nobody is on        (payroll.setup.manage)
 *   PUT    /payroll/staff/:staffMemberId     a staff member's scale, allowances (payroll.setup.manage)
 *   PUT    /payroll/settings                 the deductions                     (payroll.setup.manage)
 *   GET    /payroll/runs                     the payrolls                       (payroll.report.view)
 *   POST   /payroll/runs                     compute a month as a draft         (payroll.run.manage)
 *   GET    /payroll/runs/:id                 a payroll and its payslips         (payroll.report.view)
 *   GET    /payroll/runs/:id/register.csv    the payroll register, as CSV       (payroll.report.view)
 *   POST   /payroll/runs/:id/recompute       compute a draft again              (payroll.run.manage)
 *   DELETE /payroll/runs/:id                 discard a draft                    (payroll.run.manage)
 *   POST   /payroll/runs/:id/approve         approve and lock                   (payroll.run.approve)
 *   POST   /payroll/runs/:id/cancel          cancel an approved payroll         (payroll.run.approve)
 *   GET    /payroll/my-payslips              my own payslips                    (any staff member)
 *   GET    /payroll/payslips/:id             one payslip (own, or payroll.report.view)
 */
@Controller('payroll')
@RequireModule('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('setup')
  @RequirePermission(PAYROLL_SETUP)
  setup() {
    return this.payroll.setup();
  }

  @Put('scales')
  @RequirePermission(PAYROLL_SETUP)
  saveScale(@CurrentAuth() auth: AuthContext, @Body() dto: ScaleDto, @Req() req: Request) {
    return this.payroll.saveScale(auth, dto, ip(req));
  }

  @Delete('scales/:id')
  @RequirePermission(PAYROLL_SETUP)
  removeScale(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.payroll.removeScale(auth, id, ip(req));
  }

  @Put('staff/:staffMemberId')
  @RequirePermission(PAYROLL_SETUP)
  saveStaffPay(@CurrentAuth() auth: AuthContext, @Param('staffMemberId', ParseUUIDPipe) staffMemberId: string, @Body() dto: StaffPayDto, @Req() req: Request) {
    return this.payroll.saveStaffPay(auth, staffMemberId, dto, ip(req));
  }

  @Put('settings')
  @RequirePermission(PAYROLL_SETUP)
  saveSettings(@CurrentAuth() auth: AuthContext, @Body() dto: SettingsDto, @Req() req: Request) {
    return this.payroll.saveSettings(auth, dto, ip(req));
  }

  @Get('runs')
  @RequirePermission(PAYROLL_REPORT)
  runs() {
    return this.payroll.runs();
  }

  @Post('runs')
  @RequirePermission(PAYROLL_RUN)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: RunDto, @Req() req: Request) {
    return this.payroll.create(auth, dto.month, ip(req));
  }

  @Get('runs/:id')
  @RequirePermission(PAYROLL_REPORT)
  run(@Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.run(id);
  }

  @Get('runs/:id/register.csv')
  @RequirePermission(PAYROLL_REPORT)
  async register(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.payroll.runCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }

  @Post('runs/:id/recompute')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(PAYROLL_RUN)
  recompute(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.payroll.recompute(auth, id, ip(req));
  }

  @Delete('runs/:id')
  @RequirePermission(PAYROLL_RUN)
  discard(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.payroll.discard(auth, id, ip(req));
  }

  @Post('runs/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(PAYROLL_APPROVE)
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.payroll.approve(auth, id, ip(req));
  }

  @Post('runs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(PAYROLL_APPROVE)
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @Req() req: Request) {
    return this.payroll.cancel(auth, id, dto.reason, ip(req));
  }

  @Get('my-payslips')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.payroll.mine(auth);
  }

  @Get('payslips/:id')
  payslip(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.payslip(auth, id);
  }
}
