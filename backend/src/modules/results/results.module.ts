import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { ResultsController } from './results.controller';
import { ResultsService } from './results.service';
import { TranscriptCheckController, TranscriptsController } from './transcripts.controller';
import { TranscriptsService } from './transcripts.service';

/** Results (Phase 3): term averages, ranks, class statistics, report card data, transcripts and prerequisites. */
@Module({
  imports: [EnrollmentModule, AttendanceModule],
  controllers: [ResultsController, TranscriptsController, TranscriptCheckController],
  providers: [ResultsService, TranscriptsService],
  exports: [ResultsService],
})
export class ResultsModule {}
