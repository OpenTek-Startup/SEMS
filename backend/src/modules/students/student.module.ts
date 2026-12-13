import { StudentDocumentsController } from './student-documents.controller';
import { StudentDocumentsService } from './student-documents.service';
import { SchoolSettingsController } from './school-settings.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { StudentFileController } from './student-file.controller';
import { StudentFileService } from './student-file.service';
import { StudentController } from './student.controller';
import { StudentAccountsService } from './student-accounts.service';
import { StudentService } from './student.service';

/** Students module (Phase 2): student records, their first contact (guardian), emergency contacts and health record. */
@Module({
  imports: [AuthModule],
  controllers: [StudentController, StudentFileController, SchoolSettingsController, StudentDocumentsController],
  providers: [StudentService, StudentAccountsService, StudentFileService, StudentDocumentsService],
  exports: [StudentService, StudentAccountsService],
})
export class StudentModule {}
