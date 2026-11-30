import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import {
  BalancesQueryDto,
  CollectionsQueryDto,
  CreateFeeDto,
  PaymentDto,
  StatementQueryDto,
  UpdateFeeDto,
  VoidDto,
  YearQueryDto,
} from './dto/finance.dto';
import { FinanceService } from './finance.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/finance — school fees and payments (module "finance").
 *   GET    /finance/fees?yearId=                     the fee items of the year  (finance.report.view)
 *   POST   /finance/fees     { classId?, name, amount, dueDate? }   add a fee item  (finance.fees.manage)
 *   PATCH  /finance/fees/:id { name?, amount?, dueDate? }           change it  (finance.fees.manage)
 *   DELETE /finance/fees/:id                         remove it  (finance.fees.manage)
 *   GET    /finance/balances?yearId=&sectionId=      every enrolled student: due, paid, balance  (finance.report.view)
 *   GET    /finance/statement?studentId=&yearId=     one student's fees, payments and balance  (finance.report.view)
 *   POST   /finance/payments { studentId, amount, method, reference?, paidOn? }   record a payment, issue a receipt  (finance.payment.record)
 *   GET    /finance/payments/:id                     the receipt  (finance.report.view)
 *   POST   /finance/payments/:id/void { reason }     void a payment; it is never deleted  (finance.payment.void)
 *   GET    /finance/collections?from=&to=            money received, by method and day (today by default)  (finance.report.view)
 */
@Controller('finance')
@RequireModule('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('fees')
  @RequirePermission('finance.report.view')
  fees(@Query() query: YearQueryDto) {
    return this.finance.fees(query.yearId);
  }

  @Post('fees')
  @RequirePermission('finance.fees.manage')
  createFee(@CurrentAuth() auth: AuthContext, @Body() dto: CreateFeeDto, @Req() req: Request) {
    return this.finance.createFee(auth, dto, ip(req));
  }

  @Patch('fees/:id')
  @RequirePermission('finance.fees.manage')
  updateFee(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFeeDto, @Req() req: Request) {
    return this.finance.updateFee(auth, id, dto, ip(req));
  }

  @Delete('fees/:id')
  @RequirePermission('finance.fees.manage')
  deleteFee(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.finance.deleteFee(auth, id, ip(req));
  }

  @Get('balances')
  @RequirePermission('finance.report.view')
  balances(@Query() query: BalancesQueryDto) {
    return this.finance.balances(query);
  }

  @Get('statement')
  @RequirePermission('finance.report.view')
  statement(@Query() query: StatementQueryDto) {
    return this.finance.statement(query.studentId, query.yearId);
  }

  @Post('payments')
  @RequirePermission('finance.payment.record')
  pay(@CurrentAuth() auth: AuthContext, @Body() dto: PaymentDto, @Req() req: Request) {
    return this.finance.pay(auth, dto, ip(req));
  }

  @Get('payments/:id')
  @RequirePermission('finance.report.view')
  receipt(@Param('id', ParseUUIDPipe) id: string) {
    return this.finance.receipt(id);
  }

  @Post('payments/:id/void')
  @RequirePermission('finance.payment.void')
  voidPayment(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto, @Req() req: Request) {
    return this.finance.voidPayment(auth, id, dto.reason, ip(req));
  }

  @Get('collections')
  @RequirePermission('finance.report.view')
  collections(@Query() query: CollectionsQueryDto) {
    return this.finance.collections(query.from, query.to);
  }
}
