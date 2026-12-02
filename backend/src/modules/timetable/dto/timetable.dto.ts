import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class YearQueryDto {
  /** Leave out for the current year. */
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class SectionTimetableQueryDto extends YearQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;
}

export class TeacherTimetableQueryDto extends YearQueryDto {
  /** Leave out for your own timetable. */
  @IsOptional()
  @IsUUID('all', { message: 'staffMemberId must be an id.' })
  staffMemberId?: string;
}

export class PeriodDto {
  @IsInt()
  @Min(1)
  @Max(14)
  number: number;

  @IsString()
  @MaxLength(5)
  start: string;

  @IsString()
  @MaxLength(5)
  end: string;

  @IsIn(['lesson', 'break'], { message: 'kind must be lesson or break.' })
  kind: 'lesson' | 'break';

  @IsOptional()
  @IsString()
  @MaxLength(30)
  label?: string | null;
}

export class PeriodsDto extends YearQueryDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(14)
  @ValidateNested({ each: true })
  @Type(() => PeriodDto)
  periods: PeriodDto[];
}

export class SlotDto extends YearQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  /** 1 = Monday ... 6 = Saturday */
  @IsInt()
  @Min(1)
  @Max(6)
  day: number;

  @IsInt()
  @Min(1)
  @Max(14)
  period: number;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  room?: string | null;
}

export class ClearSlotQueryDto extends YearQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  day: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(14)
  period: number;
}
