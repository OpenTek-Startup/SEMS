import { Module } from '@nestjs/common';
import { BillingScheduler } from './billing.scheduler';
import { BillingService } from './billing.service';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { SchoolBillingController } from './school-billing.controller';
import { SupportService } from './support.service';

/** Super Admin console routes (the registry itself lives in core/modules), and the school's view of its subscription. */
@Module({
  controllers: [PlatformController, SchoolBillingController],
  providers: [PlatformService, SupportService, BillingService, BillingScheduler],
})
export class PlatformModule {}
