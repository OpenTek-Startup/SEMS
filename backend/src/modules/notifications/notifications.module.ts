import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { NotificationChannels } from './notification-channels';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [FinanceModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationChannels],
  exports: [NotificationsService, NotificationChannels],
})
export class NotificationsModule {}
