import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { FinanceModule } from '../finance/finance.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MobileMoneyCallbackController, MobileMoneyController } from './mobile-money.controller';
import { MobileMoneyService } from './mobile-money.service';

/** Mobile Money payments of school fees (SRS FR-FN-03), part of module "finance". */
@Module({
  imports: [AuthModule, FinanceModule, NotificationsModule],
  controllers: [MobileMoneyController, MobileMoneyCallbackController],
  providers: [MobileMoneyService],
  exports: [MobileMoneyService],
})
export class MobileMoneyModule {}
