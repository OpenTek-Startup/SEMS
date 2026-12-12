import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { YearQueryDto } from './dto/finance.dto';
import { GrantReductionDto, InvoicesQueryDto, IssueInvoiceDto, ReductionsQueryDto, RevokeDto, SiblingPolicyDto } from './dto/reductions.dto';
import { ReductionsService } from './reductions.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/finance — awards, sibling discount and invoices (module "finance", SRS FR-FN-01).
 *   GET  /finance/reductions?yearId=&studentId=&all=     awards in force (all=true: revoked ones too)  (finance.report.view)
 *   POST /finance/reductions { studentId, kind, label, mode, value, feeItemId?, reason? }   grant  (finance.reduction.manage)
 *   POST /finance/reductions/:id/revoke { reason }        revoke; never deleted  (finance.reduction.manage)
 *   GET  /finance/siblings?yearId=                        the sibling rule and every family  (finance.report.view)
 *   PUT  /finance/siblings { secondPercent, thirdPercent, feeItemIds }   set the rule  (finance.reduction.manage)
 *   POST /finance/invoices { studentId | sectionId, includePaid? }   issue  (finance.invoice.issue)
 *   GET  /finance/invoices?yearId=&studentId=&sectionId=  list  (finance.report.view)
 *   GET  /finance/invoices/:id                            the printable invoice  (finance.report.view)
 *   POST /finance/invoices/:id/void { reason }            void; never deleted  (finance.invoice.issue)
 */
@Controller('finance')
@RequireModule('finance')
export class ReductionsController {
  constructor(private readonly reductions: ReductionsService) {}

  @Get('reductions')
  @RequirePermission('finance.report.view')
  list(@Query() q: ReductionsQueryDto) {
    return this.reductions.list(q);
  }

  @Post('reductions')
  @RequirePermission('finance.reduction.manage')
  grant(@CurrentAuth() auth: AuthContext, @Body() dto: GrantReductionDto, @Req() req: Request) {
    return this.reductions.grant(auth, dto, ip(req));
  }

  @Post('reductions/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('finance.reduction.manage')
  revoke(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeDto, @Req() req: Request) {
    return this.reductions.revoke(auth, id, dto.reason, ip(req));
  }

  @Get('siblings')
  @RequirePermission('finance.report.view')
  siblings(@Query() q: YearQueryDto) {
    return this.reductions.siblings(q.yearId);
  }

  @Put('siblings')
  @RequirePermission('finance.reduction.manage')
  setSiblings(@CurrentAuth() auth: AuthContext, @Body() dto: SiblingPolicyDto, @Req() req: Request) {
    return this.reductions.setSiblingPolicy(auth, dto, ip(req));
  }

  @Post('invoices')
  @RequirePermission('finance.invoice.issue')
  issue(@CurrentAuth() auth: AuthContext, @Body() dto: IssueInvoiceDto, @Req() req: Request) {
    return this.reductions.issue(auth, dto, ip(req));
  }

  @Get('invoices')
  @RequirePermission('finance.report.view')
  invoices(@Query() q: InvoicesQueryDto) {
    return this.reductions.invoices(q);
  }

  @Get('invoices/:id')
  @RequirePermission('finance.report.view')
  invoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.reductions.invoice(id);
  }

  @Post('invoices/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('finance.invoice.issue')
  voidInvoice(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeDto, @Req() req: Request) {
    return this.reductions.voidInvoice(auth, id, dto.reason, ip(req));
  }
}
