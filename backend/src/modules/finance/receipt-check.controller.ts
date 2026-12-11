import { Controller, Get, Query } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { Public } from '../../core/auth/decorators';
import { FinanceService } from './finance.service';

export class ReceiptCheckQueryDto {
  @IsString()
  @MaxLength(40)
  number: string;

  @IsString()
  @MaxLength(20)
  code: string;
}

/**
 * /api/public/receipts — anyone holding a receipt (a parent, an auditor, a
 * bank) can check it without signing in (FR-FN-02, tamper-proof receipts).
 *   GET /public/receipts/check?number=&code=   { valid, amount, paidOn, student, status } or { valid: false }
 * The school comes from the address (subdomain), like every other request.
 */
@Controller('public/receipts')
export class ReceiptCheckController {
  constructor(private readonly finance: FinanceService) {}

  @Public()
  @Get('check')
  check(@Query() q: ReceiptCheckQueryDto) {
    return this.finance.checkReceipt(q.number, q.code);
  }
}
