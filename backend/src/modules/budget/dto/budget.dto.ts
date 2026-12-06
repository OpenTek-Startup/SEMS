import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { EXPENSE_CATEGORIES, MAX_AMOUNT } from '../budget-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class YearQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class ExpensesQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'budgetLineId must be an id.' })
  budgetLineId?: string;

  @IsOptional()
  @Matches(DAY, { message: 'from must be a date (YYYY-MM-DD).' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date (YYYY-MM-DD).' })
  to?: string;
}

export class LineDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsString()
  @MaxLength(100)
  department: string;

  @IsIn([...EXPENSE_CATEGORIES], { message: `category must be one of: ${EXPENSE_CATEGORIES.join(', ')}.` })
  category: string;

  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  amount: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class ExpenseDto {
  @IsUUID('all', { message: 'budgetLineId must be an id.' })
  budgetLineId: string;

  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;

  @Matches(DAY, { message: 'paidOn must be a date (YYYY-MM-DD).' })
  paidOn: string;

  @IsString()
  @MaxLength(120)
  payee: string;

  @IsString()
  @MaxLength(300)
  description: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string | null;

  /** Record it even though it takes the line over budget (needs budget.overdraft.approve). */
  @IsOptional()
  @IsBoolean()
  allowOverdraft?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  overdraftReason?: string | null;
}

export class VoidDto {
  @IsString()
  @MaxLength(300)
  reason: string;
}
