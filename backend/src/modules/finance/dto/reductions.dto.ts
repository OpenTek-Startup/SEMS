import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { REDUCTION_KINDS, REDUCTION_MODES, type ReductionKind, type ReductionMode } from '../reductions-rules';
import { MAX_AMOUNT } from '../finance-rules';

export class ReductionsQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string;

  /** include revoked awards */
  @IsOptional()
  @IsIn(['true', 'false'])
  all?: string;
}

export class GrantReductionDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsIn(REDUCTION_KINDS, { message: 'kind must be scholarship, bursary, staff_child or other.' })
  kind: ReductionKind;

  @IsString()
  @MaxLength(80)
  label: string;

  @IsIn(REDUCTION_MODES, { message: 'mode must be percent or fixed.' })
  mode: ReductionMode;

  @IsInt({ message: 'The value must be a whole number.' })
  @Min(1)
  @Max(MAX_AMOUNT)
  value: number;

  /** null or left out: every fee of the student */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID('all', { message: 'feeItemId must be an id.' })
  feeItemId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class RevokeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason: string;
}

export class SiblingPolicyDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsInt()
  @Min(0)
  @Max(100)
  secondPercent: number;

  @IsInt()
  @Min(0)
  @Max(100)
  thirdPercent: number;

  /** empty: every fee item */
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true, message: 'feeItemIds must be ids.' })
  feeItemIds: string[];
}

export class IssueInvoiceDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  /** one student… */
  @ValidateIf((o: IssueInvoiceDto) => !o.sectionId)
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string;

  /** …or every student of a class */
  @ValidateIf((o: IssueInvoiceDto) => !o.studentId)
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;

  /** for a class: also students who owe nothing (default: only those who owe) */
  @IsOptional()
  @IsBoolean()
  includePaid?: boolean;
}

export class InvoicesQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;
}
