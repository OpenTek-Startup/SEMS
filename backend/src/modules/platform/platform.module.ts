import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { SupportService } from './support.service';

/** Super Admin console routes (the registry itself lives in core/modules). */
@Module({
  controllers: [PlatformController],
  providers: [PlatformService, SupportService],
})
export class PlatformModule {}
