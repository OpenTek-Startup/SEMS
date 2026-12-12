import { Module } from '@nestjs/common';
import { HrController } from './hr.controller';
import { HrService } from './hr.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Staff module (Phase 2): staff records, departments and contracts. */
@Module({
  controllers: [StaffController, HrController],
  providers: [StaffService, HrService],
  exports: [StaffService],
})
export class StaffModule {}
