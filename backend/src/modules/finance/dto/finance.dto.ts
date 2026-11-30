import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { MAX_AMOUNT, PAYMENT_METHODS, type PaymentMethod } from '../finance-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = { message: 'Give the date as 2026-11-30.' };

export class YearQueryDto {
  /** Leave out for the current year. */
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class BalancesQueryDto extends YearQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;
}

export class StatementQueryDto extends YearQueryDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;
}

export class CollectionsQueryDto {
  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  from?: string;

  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  to?: string;
}

export class CreateFeeDto extends YearQueryDto {
  /** null or left out: every class */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID('all', { message: 'classId must be an id.' })
  classId?: string | null;

  @IsString()
  @MaxLength(80)
  name: string;

  @IsInt({ message: 'The amount must be a whole number of francs.' })
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(DAY, DAY_MESSAGE)
  dueDate?: string | null;
}

export class UpdateFeeDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsInt({ message: 'The amount must be a whole number of francs.' })
  @Min(1)
  @Max(MAX_AMOUNT)
  amount?: number;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(DAY, DAY_MESSAGE)
  dueDate?: string | null;
}

export class PaymentDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsInt({ message: 'The amount must be a whole number of francs.' })
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;

  @IsIn(PAYMENT_METHODS, { message: 'method must be cash, mobile_money, bank_transfer, card or other.' })
  method: PaymentMethod;

  /** Mobile money or bank reference, cheque number… */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;

  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  paidOn?: string;

  /** Leave out for the current year. */
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class VoidDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason: string;
}
