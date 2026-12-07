import { Module } from '@nestjs/common';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';
import { ReceiptCheckController } from './receipt-check.controller';

@Module({
  controllers: [FinanceController, ReceiptCheckController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
