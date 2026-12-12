import { Module } from '@nestjs/common';
import { EnrollmentController } from './enrollment.controller';
import { EnrollmentService } from './enrollment.service';
import { StudentModule } from '../students/student.module';

/** Enrollment (Phase 2): students in sections per year, transfers and withdrawals. */
@Module({
  imports: [StudentModule],
  controllers: [EnrollmentController],
  providers: [EnrollmentService],
  exports: [EnrollmentService],
})
export class EnrollmentModule {}
