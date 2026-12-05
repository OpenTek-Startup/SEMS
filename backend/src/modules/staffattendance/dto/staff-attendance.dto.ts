import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { STAFF_STATUSES } from '../staff-attendance-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PolicyDto {
  @IsString()
  @MaxLength(5)
  startTime: string;

  @IsInt()
  @Min(0)
  @Max(120)
  graceMinutes: number;

  @IsString()
  @MaxLength(5)
  endTime: string;

  @IsString()
  @MaxLength(60)
  timeZone: string;
}

export class DayQueryDto {
  /** Leave out for today (school time). */
  @IsOptional()
  @Matches(DAY, { message: 'date must be a date (YYYY-MM-DD).' })
  date?: string;
}

export class RangeQueryDto {
  @Matches(DAY, { message: 'from must be a date (YYYY-MM-DD).' })
  from: string;

  @Matches(DAY, { message: 'to must be a date (YYYY-MM-DD).' })
  to: string;
}

export class DayLineDto {
  @IsUUID('all', { message: 'staffMemberId must be an id.' })
  staffMemberId: string;

  @IsIn([...STAFF_STATUSES], { message: `status must be one of: ${STAFF_STATUSES.join(', ')}.` })
  status: string;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  checkIn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  checkOut?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class DayDto {
  @Matches(DAY, { message: 'date must be a date (YYYY-MM-DD).' })
  date: string;

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => DayLineDto)
  lines: DayLineDto[];
}
