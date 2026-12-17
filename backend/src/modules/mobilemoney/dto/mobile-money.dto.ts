import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { CARD_OUTCOMES, OPERATORS, PROVIDERS, STATUSES } from '../mobile-money-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class StartPaymentDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsInt({ message: 'The amount must be a whole number of francs.' })
  amount: number;

  /** the payer's mobile number; not used for a card */
  @IsOptional()
  @IsString()
  @MaxLength(25)
  phone?: string;

  @IsIn(OPERATORS, { message: 'operator must be mtn, orange or card.' })
  operator: string;
}

/** The payer's answer on the simulated card page (no card number is ever sent). */
export class CardOutcomeDto {
  @IsIn(CARD_OUTCOMES, { message: 'outcome must be approved, declined or cancelled.' })
  outcome: 'approved' | 'declined' | 'cancelled';
}

export class AccountDto {
  @IsIn(PROVIDERS, { message: 'provider must be simulator or mtn_momo.' })
  provider: string;

  @IsIn(['sandbox', 'production'], { message: 'environment must be sandbox or production.' })
  environment: string;

  @IsBoolean()
  enabled: boolean;

  @IsBoolean()
  portal: boolean;

  /** MTN keys: send all three to set or replace them; leave out to keep those saved. */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  apiUser?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  apiKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  subscriptionKey?: string;
}

export class RequestsQueryDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @IsOptional()
  @Matches(DAY, { message: 'from must be a date such as 2026-12-01.' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date such as 2026-12-31.' })
  to?: string;

  @IsOptional()
  @IsUUID('all')
  studentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limit?: number;
}
