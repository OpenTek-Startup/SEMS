import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { RegisterLineDto } from './attendance.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = { message: 'day must be a date such as 2026-11-27.' };

export class LessonsQueryDto {
  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;
}

export class LessonQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(14)
  period: number;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;
}

export class SaveLessonDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @IsInt()
  @Min(1)
  @Max(14)
  period: number;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  day?: string;

  /** Only the students who are not present need a line. */
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => RegisterLineDto)
  lines: RegisterLineDto[];
}

export class StudentLessonsQueryDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  from?: string;

  @IsOptional()
  @Matches(DAY, DAY_MESSAGE)
  to?: string;
}
