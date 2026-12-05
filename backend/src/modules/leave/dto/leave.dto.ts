import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { LEAVE_TYPES } from '../leave-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateLeaveDto {
  @IsIn([...LEAVE_TYPES], { message: `type must be one of: ${LEAVE_TYPES.join(', ')}.` })
  type: string;

  @Matches(DAY, { message: 'startDate must be a date (YYYY-MM-DD).' })
  startDate: string;

  @Matches(DAY, { message: 'endDate must be a date (YYYY-MM-DD).' })
  endDate: string;

  @IsString()
  @MaxLength(500)
  reason: string;
}

export class ListLeaveQueryDto {
  @IsOptional()
  @IsIn(['pending', 'recommended', 'approved', 'rejected', 'cancelled', 'open'], {
    message: 'status must be pending, recommended, approved, rejected, cancelled or open.',
  })
  status?: string;

  @IsOptional()
  @IsUUID('all', { message: 'staffMemberId must be an id.' })
  staffMemberId?: string;
}

export class LeaveActionDto {
  @IsIn(['recommend', 'approve', 'reject', 'cancel'], { message: 'action must be recommend, approve, reject or cancel.' })
  action: 'recommend' | 'approve' | 'reject' | 'cancel';

  /** Required to reject; optional otherwise. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PolicyLineDto {
  @IsIn([...LEAVE_TYPES], { message: `type must be one of: ${LEAVE_TYPES.join(', ')}.` })
  type: string;

  /** null: no yearly limit */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(366)
  days: number | null;
}

export class PolicyDto {
  @IsArray()
  @ArrayMaxSize(LEAVE_TYPES.length)
  @ValidateNested({ each: true })
  @Type(() => PolicyLineDto)
  lines: PolicyLineDto[];
}

export class CoverDto {
  @Matches(DAY, { message: 'date must be a date (YYYY-MM-DD).' })
  date: string;

  @IsUUID('all', { message: 'slotId must be an id.' })
  slotId: string;

  /** null: remove the substitute */
  @IsOptional()
  @IsUUID('all', { message: 'substituteStaffMemberId must be an id.' })
  substituteStaffMemberId: string | null;
}
