import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { RolesService } from './roles.service';
import { RolesController, UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule],
  controllers: [UsersController, RolesController],
  providers: [UsersService, RolesService],
})
export class UsersModule {}
