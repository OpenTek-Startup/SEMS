import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService) {
    // Pooled Neon URL (DATABASE_URL); validated at startup by env.validation.ts
    const adapter = new PrismaPg({
      connectionString: config.getOrThrow<string>('database.url'),
      // A connection the server dropped (Neon asleep, network cut) must fail
      // within seconds instead of leaving a request waiting forever.
      keepAlive: true,
      connectionTimeoutMillis: 20_000,
      idleTimeoutMillis: 10_000,
    });

    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
