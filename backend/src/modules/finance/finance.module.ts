import { Module } from '@nestjs/common';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';
import { NetFeesService } from './net-fees.service';
import { ReceiptCheckController } from './receipt-check.controller';
import { ReductionsController } from './reductions.controller';
import { ReductionsService } from './reductions.service';

@Module({
  controllers: [FinanceController, ReductionsController, ReceiptCheckController],
  providers: [FinanceService, NetFeesService, ReductionsService],
  exports: [FinanceService, NetFeesService],
})
export class FinanceModule {}
