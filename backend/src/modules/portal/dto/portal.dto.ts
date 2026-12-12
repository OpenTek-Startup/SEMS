import { IsEmail, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class GuardianDto {
  @IsEmail({}, { message: 'Give a valid email address.' })
  @MaxLength(160)
  email: string;

  /** Needed only when the email has no account in the school yet. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  /** Mother, Father, Guardian… */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  relationship?: string;
}

export class ReportCardQueryDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsUUID('all', { message: 'termId must be an id.' })
  termId: string;
}

export class MyReportCardQueryDto {
  @IsUUID('all', { message: 'termId must be an id.' })
  termId: string;
}
