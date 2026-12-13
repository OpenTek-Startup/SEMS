import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { MAX_QUOTA, PLAN_CODES, SUPPORT_MAX_MINUTES, SUPPORT_MIN_MINUTES, type PlanCode } from '../platform-rules';

export class StartSupportDto {
  /** the school user to see YESE as */
  @IsUUID('all', { message: 'userId must be an id.' })
  userId: string;

  @IsString()
  @MaxLength(300)
  reason: string;

  @IsInt()
  @Min(SUPPORT_MIN_MINUTES)
  @Max(SUPPORT_MAX_MINUTES)
  minutes: number;

  /** false (default): the session can only look */
  @IsOptional()
  @IsBoolean()
  allowChanges?: boolean;
}

export class SchoolUsersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class SetPlanDto {
  @IsIn(PLAN_CODES, { message: 'Choose a plan: trial, starter, standard, premium or custom.' })
  plan: PlanCode;

  /** custom plan only; null = no limit */
  @IsOptional()
  @ValidateIf((_o: SetPlanDto, v: unknown) => v !== null)
  @IsInt()
  @Min(1)
  @Max(MAX_QUOTA)
  studentQuota?: number | null;
}

/** A message credit movement recorded by the Super Admin (FR-PL-04). */
export class CreditMovementDto {
  @IsIn(['top_up', 'adjustment'], { message: 'kind must be top_up or adjustment.' })
  kind: string;

  @IsInt({ message: 'The amount is a whole number of credits.' })
  amount: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}
