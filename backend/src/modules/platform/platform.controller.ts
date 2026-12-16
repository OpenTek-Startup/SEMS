import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, SuperAdminOnly } from '../../core/auth/decorators';
import { ModuleRegistryService } from '../../core/modules/module-registry.service';
import { CreateSchoolDto, SetModuleActiveDto, SetSchoolStatusDto } from './dto/platform.dto';
import { BillingSettingsDto, InvoicesQueryDto, SettleInvoiceDto, VoidInvoiceDto } from './dto/billing.dto';
import { CreditMovementDto, SchoolUsersQueryDto, SetPlanDto, StartSupportDto } from './dto/support.dto';
import { BillingService } from './billing.service';
import { PlatformService } from './platform.service';
import { SupportService } from './support.service';
import { sendPackage, TenantExportService } from './tenant-export.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/platform — the Super Admin console (no school in the request).
 *   GET   /platform/modules                       catalogue with dependencies
 *   GET   /platform/schools                       every school with its active modules
 *   POST  /platform/schools                       create a school and its first administrator
 *   PATCH /platform/schools/:id/status            { status } suspend or reactivate a school
 *   PUT   /platform/schools/:id/modules/:code     { active } switch a module on/off
 *   GET   /platform/plans                         the plans and their student quotas (FR-PL-02)
 *   GET   /platform/usage                         every school's plan, quota and students this year
 *   PUT   /platform/schools/:id/plan              { plan, studentQuota? }
 *   GET   /platform/schools/:id/users?search=     people the Super Admin may enter as (FR-PL-03)
 *   POST  /platform/schools/:id/support           { userId, reason, minutes, allowChanges? } -> one-time ticket
 *   GET   /platform/support                       the latest support sessions
 *   POST  /platform/support/:id/end               end one now
 *   GET   /platform/billing                       every school's billing and what it owes (FR-PL-02)
 *   POST  /platform/billing/run                   invoice the periods that have started
 *   PUT   /platform/schools/:id/billing           { cycle, price? }
 *   GET   /platform/invoices?status=              open | overdue | paid | void | all
 *   POST  /platform/invoices/:id/pay              { reference, paidOn? }
 *   POST  /platform/invoices/:id/void             { reason }
 */
@SuperAdminOnly()
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly registry: ModuleRegistryService,
    private readonly platform: PlatformService,
    private readonly support: SupportService,
    private readonly billing: BillingService,
    private readonly exporter: TenantExportService,
  ) {}

  /** A school's data package (backup, move, end of contract), without secrets or confidential data. */
  @Get('schools/:id/export')
  async exportSchool(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) tenantId: string, @Req() req: Request, @Res() res: Response) {
    sendPackage(res, await this.exporter.build(tenantId, auth, 'platform', ip(req)));
  }

  /** Billing cycles (FR-PL-02). */
  @Get('billing')
  billingOverview() {
    return this.billing.overview(new Date());
  }

  @Post('billing/run')
  @HttpCode(HttpStatus.OK)
  runBilling(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.billing.runBy(auth, ip(req), new Date());
  }

  @Put('schools/:id/billing')
  setBilling(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) tenantId: string, @Body() dto: BillingSettingsDto, @Req() req: Request) {
    return this.billing.setSettings(auth, tenantId, dto, ip(req), new Date());
  }

  @Get('invoices')
  invoices(@Query() query: InvoicesQueryDto) {
    return this.billing.invoices(new Date(), query.status ?? 'all');
  }

  @Post('invoices/:id/pay')
  @HttpCode(HttpStatus.OK)
  pay(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SettleInvoiceDto, @Req() req: Request) {
    return this.billing.settle(auth, id, dto, ip(req), new Date());
  }

  @Post('invoices/:id/void')
  @HttpCode(HttpStatus.OK)
  voidInvoice(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidInvoiceDto, @Req() req: Request) {
    return this.billing.void(auth, id, dto, ip(req), new Date());
  }

  @Get('plans')
  plans() {
    return this.support.plans();
  }

  @Get('usage')
  usage() {
    return this.support.usage();
  }

  @Put('schools/:id/plan')
  setPlan(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) tenantId: string, @Body() dto: SetPlanDto, @Req() req: Request) {
    return this.support.setPlan(auth, tenantId, dto, ip(req));
  }

  /** Message credits (FR-PL-04): every school's balance; a top-up or adjustment. */
  @Get('credits')
  credits() {
    return this.support.credits();
  }

  @Post('schools/:id/credits')
  addCredits(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) tenantId: string, @Body() dto: CreditMovementDto, @Req() req: Request) {
    return this.support.addCredits(auth, tenantId, dto, ip(req));
  }

  @Get('schools/:id/users')
  users(@Param('id', ParseUUIDPipe) tenantId: string, @Query() q: SchoolUsersQueryDto) {
    return this.support.users(tenantId, q.search);
  }

  @Post('schools/:id/support')
  startSupport(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) tenantId: string, @Body() dto: StartSupportDto, @Req() req: Request) {
    return this.support.start(auth, tenantId, dto, ip(req));
  }

  @Get('support')
  supportSessions() {
    return this.support.list();
  }

  @Post('support/:id/end')
  @HttpCode(HttpStatus.OK)
  endSupport(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.support.end(auth, id, ip(req));
  }

  @Get('modules')
  modules() {
    return this.registry.catalogue();
  }

  @Get('schools')
  schools() {
    return this.registry.schools();
  }

  @Post('schools')
  createSchool(@CurrentAuth() auth: AuthContext, @Body() dto: CreateSchoolDto, @Req() req: Request) {
    return this.platform.createSchool(auth, dto, ip(req));
  }

  @Patch('schools/:id/status')
  setStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Body() dto: SetSchoolStatusDto,
    @Req() req: Request,
  ) {
    return this.platform.setStatus(auth, tenantId, dto.status, ip(req));
  }

  @Put('schools/:id/modules/:code')
  setModule(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('code') code: string,
    @Body() dto: SetModuleActiveDto,
    @Req() req: Request,
  ) {
    return this.registry.setActive(auth.userId, tenantId, code, dto.active, ip(req));
  }
}
