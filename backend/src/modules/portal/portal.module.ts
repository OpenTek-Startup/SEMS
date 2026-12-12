import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { FinanceModule } from '../finance/finance.module';
import { ResultsModule } from '../results/results.module';
import { TimetableModule } from '../timetable/timetable.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

/** Guardians of students and the parent portal and the parent and student portals (FR-ID-04, FR-CM-05). */
@Module({
  imports: [ResultsModule, AttendanceModule, FinanceModule, TimetableModule],
  controllers: [PortalController],
  providers: [PortalService],
})
export class PortalModule {}
