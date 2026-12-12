import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class AssignmentDto {
  @IsString()
  @MaxLength(150)
  title: string;

  @IsString()
  @MaxLength(5000)
  instructions: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  bookReference?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  links?: string[];

  /** ISO date and time, e.g. 2026-12-14T08:00:00+01:00 */
  @IsString()
  @MaxLength(40)
  dueAt: string;

  @IsOptional()
  @IsInt()
  maxScore?: number | null;

  @IsOptional()
  @IsBoolean()
  allowLate?: boolean;
}

export class CreateAssignmentDto extends AssignmentDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;
}

export class ListAssignmentsQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId?: string;
}

export class AnswerDto {
  @IsOptional()
  @IsString()
  @MaxLength(5200)
  text?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  link?: string | null;
}

export class GradeDto {
  @IsOptional()
  @IsNumber()
  score?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(2100)
  feedback?: string | null;
}
