import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { TeachingModule } from '../teaching/teaching.module';
import { HomeworkController } from './homework.controller';
import { HomeworkService } from './homework.service';

@Module({
  imports: [AuthModule, TeachingModule],
  controllers: [HomeworkController],
  providers: [HomeworkService],
})
export class HomeworkModule {}
