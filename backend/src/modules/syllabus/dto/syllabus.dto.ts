import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PlanQueryDto {
  @IsUUID('all', { message: 'classId must be an id.' })
  classId: string;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class SectionQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class ReportQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  /** Only the topics of this term. */
  @IsOptional()
  @IsUUID('all', { message: 'termId must be an id.' })
  termId?: string;
}

export class TopicDto {
  @IsUUID('all', { message: 'classId must be an id.' })
  classId: string;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'termId must be an id.' })
  termId?: string | null;

  @IsString()
  @MaxLength(300)
  title: string;

  @IsOptional()
  @Matches(DAY, { message: 'plannedDate must be a date (YYYY-MM-DD).' })
  plannedDate?: string | null;
}

export class UpdateTopicDto {
  @IsOptional()
  @IsUUID('all', { message: 'termId must be an id.' })
  termId?: string | null;

  @IsString()
  @MaxLength(300)
  title: string;

  @IsOptional()
  @Matches(DAY, { message: 'plannedDate must be a date (YYYY-MM-DD).' })
  plannedDate?: string | null;
}

export class OrderDto {
  @IsUUID('all', { message: 'classId must be an id.' })
  classId: string;

  @IsUUID('all', { message: 'subjectId must be an id.' })
  subjectId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true, message: 'topicIds must be ids.' })
  topicIds: string[];
}

export class CoverageDto {
  @IsUUID('all', { message: 'topicId must be an id.' })
  topicId: string;

  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @Matches(DAY, { message: 'coveredOn must be a date (YYYY-MM-DD).' })
  coveredOn: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class ClearCoverageQueryDto {
  @IsUUID('all', { message: 'topicId must be an id.' })
  topicId: string;

  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;
}
