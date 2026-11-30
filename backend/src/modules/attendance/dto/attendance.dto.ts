import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { ATTENDANCE_STATUSES, type AttendanceStatus } from '../attendance-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = { message: 'day must be a date such as 2026-11-27.' };

export class RegisterQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;
}

export class RegisterLineDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsIn(ATTENDANCE_STATUSES, { message: 'status must be present, absent, late or excused.' })
  status: AttendanceStatus;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

export class SaveRegisterDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;

  /** Only the students who are not present need a line; the others are present. */
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => RegisterLineDto)
  lines: RegisterLineDto[];
}

export class DayQueryDto {
  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;
}

export class StudentAttendanceQueryDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  from?: string;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  to?: string;
}

export class AlertsQueryDto {
  /** Leave out for the start of the current term (or 30 days ago). */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  from?: string;

  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  to?: string;
}
