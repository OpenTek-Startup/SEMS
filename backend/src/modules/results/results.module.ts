import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { ResultsController } from './results.controller';
import { ResultsService } from './results.service';

/** Results (Phase 3): term averages, ranks, class statistics and report card data. */
@Module({
  imports: [EnrollmentModule, AttendanceModule],
  controllers: [ResultsController],
  providers: [ResultsService],
  exports: [ResultsService],
})
export class ResultsModule {}
