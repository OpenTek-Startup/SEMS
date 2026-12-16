import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { BillingScheduler } from './billing.scheduler';
import { BillingService } from './billing.service';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { SchoolBillingController } from './school-billing.controller';
import { SupportService } from './support.service';
import { TenantExportService } from './tenant-export.service';

/** Super Admin console routes (the registry itself lives in core/modules), and the school's view of its subscription. */
@Module({
  imports: [AuthModule],
  controllers: [PlatformController, SchoolBillingController],
  providers: [PlatformService, SupportService, BillingService, BillingScheduler, TenantExportService],
})
export class PlatformModule {}
