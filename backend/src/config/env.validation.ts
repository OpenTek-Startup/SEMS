import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

class EnvironmentVariables {
  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @IsString()
  @IsNotEmpty()
  DIRECT_URL: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT?: number;

  @IsOptional()
  @IsEnum(NodeEnv)
  NODE_ENV?: NodeEnv;

  @IsOptional()
  @IsUrl({ require_tld: false })
  FRONTEND_URL?: string;

  // Needed from Phase 1 (auth). Required now so nobody runs without one.
  @IsString()
  @MinLength(32, { message: 'JWT_SECRET must be at least 32 characters' })
  JWT_SECRET: string;

  // Protects second-factor secrets and receipt codes. Optional: without it
  // they derive from JWT_SECRET (see core/security/data-keys.service.ts).
  @IsOptional()
  @IsString()
  @MinLength(32, { message: 'DATA_KEY must be at least 32 characters' })
  DATA_KEY?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+[smhd]?$/, { message: 'JWT_EXPIRES_IN must look like 15m, 900, 1h or 1d' })
  JWT_EXPIRES_IN?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  SESSION_IDLE_MINUTES?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  SESSION_MAX_HOURS?: number;

  // A hosted demo without one sub-domain per school: "allow" lets the
  // X-Tenant header choose the school in production too (sign-in still
  // checks the account belongs to that school).
  @IsOptional()
  @IsIn(['allow', 'deny'])
  TENANT_HEADER?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  MOBILE_MONEY_SIMULATOR?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  BILLING_AUTORUN?: string;

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['https', 'http'] }, { message: 'PUBLIC_API_URL must be the API address, such as https://yese-api.onrender.com/api' })
  PUBLIC_API_URL?: string;

  // Behind a hosting proxy: how many proxies to trust for the client
  // address (sign-in limit, audit log). Leave out when not behind one.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  TRUST_PROXY?: number;
}

/**
 * Called by ConfigModule at startup. Throws one readable error listing
 * every missing or invalid variable, instead of failing later at runtime.
 */
export function validateEnv(config: Record<string, unknown>) {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    const lines = errors.map(
      (e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
    );
    throw new Error(
      `Invalid environment configuration (check backend/.env):\n${lines.join('\n')}`,
    );
  }
  return validated;
}
