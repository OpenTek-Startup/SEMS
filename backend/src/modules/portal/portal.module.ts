import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { FinanceModule } from '../finance/finance.module';
import { ResultsModule } from '../results/results.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

/** Guardians of students and the parent portal (FR-ID-04, FR-CM-05). */
@Module({
  imports: [ResultsModule, AttendanceModule, FinanceModule],
  controllers: [PortalController],
  providers: [PortalService],
})
export class PortalModule {}
