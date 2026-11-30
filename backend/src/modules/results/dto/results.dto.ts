import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ResultsQueryDto {
  @IsUUID('all', { message: 'termId must be an id.' })
  termId: string;

  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  /** "true": also count submitted and validated assessments (a preview before locking). */
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'provisional must be true or false.' })
  provisional?: 'true' | 'false';
}

export class TermQueryDto {
  @IsUUID('all', { message: 'termId must be an id.' })
  termId: string;
}

export class PublishDto {
  @IsUUID('all', { message: 'termId must be an id.' })
  termId: string;

  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;
}

export class UnpublishDto extends PublishDto {
  @IsString()
  @MaxLength(300)
  reason: string;
}

export class AnnualQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  /** Leave out for the current academic year. */
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

export class StudentResultsQueryDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  /** Leave out for the current academic year. */
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}

/**
 * A school's grading settings. Anything left out keeps the tier's default;
 * an empty object goes back to the default. The service checks the values
 * (results/grading.ts) and answers GRADING_INVALID in plain words.
 */
export class GradingDto {
  @IsOptional()
  @IsNumber({}, { message: 'scale must be a number.' })
  scale?: number;

  @IsOptional()
  @IsNumber({}, { message: 'passMark must be a number.' })
  passMark?: number;

  @IsOptional()
  @IsIn(['coefficient', 'equal', 'credits'], { message: 'weighting must be coefficient, equal or credits.' })
  weighting?: 'coefficient' | 'equal' | 'credits';

  @IsOptional()
  @IsBoolean({ message: 'ranking must be true or false.' })
  ranking?: boolean;

  /** [{ min, remark, letter?, points? }], highest first; checked by the service */
  @IsOptional()
  @IsArray({ message: 'bands must be a list.' })
  @ArrayMaxSize(15, { message: 'Give at most 15 grade bands.' })
  bands?: unknown[];
}
