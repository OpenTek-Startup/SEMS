import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, Public, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AccountDto, CardOutcomeDto, RequestsQueryDto, StartPaymentDto } from './dto/mobile-money.dto';
import { MobileMoneyService, MOMO_MANAGE } from './mobile-money.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/mobile-money — school fees by Mobile Money (module "finance", SRS FR-FN-03).
 *   GET  /mobile-money/account            the school's provider, without its keys   (finance.mobile_money.manage)
 *   PUT  /mobile-money/account            provider, sandbox/production, on/off, portal, keys   (same)
 *   POST /mobile-money/account/test       signs in with the saved keys   (same)
 *   GET  /mobile-money/options?studentId  what the payment form needs   (bursar, parent of the student, the student)
 *   GET  /mobile-money/operator?phone     the operator a number probably belongs to
 *   POST /mobile-money/requests           { studentId, amount, phone?, operator }: the payer's phone asks to approve (mtn, orange), or a card page opens (card)
 *   POST /mobile-money/requests/:id/card  { outcome }: the simulated card page's answer (simulator only; no card number)
 *   GET  /mobile-money/requests/:id       where it stands (looked at again with the provider)
 *   GET  /mobile-money/requests           the bursar's list with totals   (finance.report.view)
 *   POST /mobile-money/requests/check     asks the provider about every request that may still move   (finance.report.view)
 */
@RequireModule('finance')
@Controller('mobile-money')
export class MobileMoneyController {
  constructor(private readonly momo: MobileMoneyService) {}

  @Get('account')
  @RequirePermission(MOMO_MANAGE)
  account() {
    return this.momo.account();
  }

  @Put('account')
  @RequirePermission(MOMO_MANAGE)
  setAccount(@CurrentAuth() auth: AuthContext, @Body() dto: AccountDto, @Req() req: Request) {
    return this.momo.setAccount(auth, dto, ip(req));
  }

  @Post('account/test')
  @HttpCode(200)
  @RequirePermission(MOMO_MANAGE)
  test() {
    return this.momo.testAccount();
  }

  @Get('options')
  options(@CurrentAuth() auth: AuthContext, @Query('studentId', ParseUUIDPipe) studentId: string) {
    return this.momo.options(auth, studentId);
  }

  @Get('operator')
  operator(@Query('phone') phone = '') {
    return this.momo.operatorOf(phone.slice(0, 25));
  }

  /** A student's own payments, for their parent, the student or the desk. */
  @Get('students/:studentId/requests')
  forStudent(@CurrentAuth() auth: AuthContext, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.momo.forStudent(auth, studentId);
  }

  @Get('requests')
  @RequirePermission('finance.report.view')
  list(@Query() q: RequestsQueryDto) {
    return this.momo.list(q);
  }

  @Post('requests/check')
  @HttpCode(200)
  @RequirePermission('finance.report.view')
  checkAll() {
    return this.momo.checkAll();
  }

  @Post('requests')
  start(@CurrentAuth() auth: AuthContext, @Body() dto: StartPaymentDto, @Req() req: Request) {
    return this.momo.start(auth, dto, ip(req));
  }

  @Post('requests/:id/card')
  @HttpCode(200)
  card(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CardOutcomeDto, @Req() req: Request) {
    return this.momo.simulateCard(auth, id, dto, ip(req));
  }

  @Get('requests/:id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.momo.get(auth, id);
  }
}

/**
 * /api/public/mobile-money/callback/:school/:reference — where the provider
 * calls back (POST or PUT). The body is not read: the request is looked up
 * with the provider. The school is in the address because the provider sends
 * no school header.
 */
@Controller('public/mobile-money')
export class MobileMoneyCallbackController {
  constructor(private readonly momo: MobileMoneyService) {}

  @Public()
  @Post('callback/:school/:reference')
  @HttpCode(200)
  post(@Param('school') school: string, @Param('reference') reference: string) {
    return this.momo.callback(school, reference);
  }

  @Public()
  @Put('callback/:school/:reference')
  put(@Param('school') school: string, @Param('reference') reference: string) {
    return this.momo.callback(school, reference);
  }
}
