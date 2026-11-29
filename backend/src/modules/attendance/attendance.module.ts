import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { TeachingModule } from '../teaching/teaching.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

/** Attendance (Phase 3): daily registers per section, absences per student. */
@Module({
  imports: [AuthModule, TeachingModule, EnrollmentModule],
  controllers: [AttendanceController],
  providers: [AttendanceService],
  exports: [AttendanceService],
})
export class AttendanceModule {}
