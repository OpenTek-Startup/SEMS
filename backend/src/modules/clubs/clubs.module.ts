import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { ClubsController } from './clubs.controller';
import { ClubsService } from './clubs.service';

/** Clubs, teams and societies (FR-ST-04). */
@Module({
  imports: [AuthModule],
  controllers: [ClubsController],
  providers: [ClubsService],
  exports: [ClubsService],
})
export class ClubsModule {}
