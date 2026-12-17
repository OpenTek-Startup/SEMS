import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DisciplineController } from './discipline.controller';
import { DisciplineService } from './discipline.service';

/** Discipline tracking (FR-AC-08): commendations, infractions, sanctions, suspensions, expulsions. */
@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [DisciplineController],
  providers: [DisciplineService],
  exports: [DisciplineService],
})
export class DisciplineModule {}
