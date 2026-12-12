import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class TranscriptStudentDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;
}

export class TranscriptsQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string;
}

export class VoidTranscriptDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason: string;
}

export class TranscriptCheckDto {
  @IsString()
  @MaxLength(40)
  number: string;

  @IsString()
  @MaxLength(20)
  code: string;
}

export class PrerequisiteQueryDto {
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId: string;

  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;
}
