import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { DEDUCTION_KINDS, MAX_SALARY } from '../payroll-rules';

export class ScaleDto {
  @IsString()
  @MaxLength(20)
  code: string;

  @IsString()
  @MaxLength(80)
  name: string;

  @IsInt()
  @Min(0)
  @Max(MAX_SALARY)
  basicSalary: number;
}

export class AllowanceDto {
  @IsString()
  @MaxLength(60)
  name: string;

  @IsInt()
  @Min(1)
  @Max(MAX_SALARY)
  amount: number;
}

export class StaffPayDto {
  @IsUUID('all', { message: 'salaryScaleId must be an id.' })
  salaryScaleId: string;

  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => AllowanceDto)
  allowances: AllowanceDto[];
}

export class BracketDto {
  /** upper end of the band; null for the last, open-ended band */
  @IsOptional()
  @IsInt()
  @Min(1)
  upTo: number | null;

  @IsNumber()
  @Min(0)
  @Max(100)
  rate: number;
}

export class DeductionDto {
  @IsString()
  @MaxLength(20)
  code: string;

  @IsString()
  @MaxLength(80)
  name: string;

  @IsIn([...DEDUCTION_KINDS], { message: `kind must be one of: ${DEDUCTION_KINDS.join(', ')}.` })
  kind: string;

  @IsString()
  @MaxLength(20)
  base: string;

  @IsOptional()
  @IsNumber()
  rate?: number | null;

  @IsOptional()
  @IsInt()
  amount?: number | null;

  @IsOptional()
  @IsInt()
  cap?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => BracketDto)
  brackets?: BracketDto[] | null;
}

export class SettingsDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DeductionDto)
  deductions: DeductionDto[];

  @IsBoolean()
  absencesUnpaid: boolean;

  /** four-eyes rule: the person who computed a payroll cannot approve it; left out = unchanged */
  @IsOptional()
  @IsBoolean()
  fourEyes?: boolean;
}

export class RunDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be a month (YYYY-MM).' })
  month: string;
}

export class CancelDto {
  @IsString()
  @MaxLength(300)
  reason: string;
}
