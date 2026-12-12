import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { TeachingModule } from '../teaching/teaching.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { LessonsService } from './lessons.service';

/** Attendance (Phase 3): daily registers per section, lesson registers per timetable period, absences per student. */
@Module({
  imports: [AuthModule, TeachingModule, EnrollmentModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, LessonsService],
  exports: [AttendanceService],
})
export class AttendanceModule {}
