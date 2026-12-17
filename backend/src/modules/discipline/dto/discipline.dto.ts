import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { KINDS, SEVERITIES } from '../discipline-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A new conduct record; the rules check the rest (discipline-rules.ts). */
export class RecordDto {
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId: string;

  @IsIn(KINDS, { message: 'kind must be commendation, infraction, sanction, suspension or expulsion.' })
  kind: string;

  @IsString()
  @MaxLength(80)
  category: string;

  @IsOptional()
  @IsIn(SEVERITIES, { message: 'severity must be minor, major or serious.' })
  severity?: string | null;

  @IsOptional()
  @IsInt({ message: 'points must be a whole number.' })
  @Min(0)
  @Max(20)
  points?: number | null;

  @IsString()
  @MaxLength(2000)
  description: string;

  @Matches(DAY, { message: 'occurredOn must be a date (YYYY-MM-DD).' })
  occurredOn: string;

  @IsOptional()
  @Matches(DAY, { message: 'startsOn must be a date (YYYY-MM-DD).' })
  startsOn?: string | null;

  @IsOptional()
  @Matches(DAY, { message: 'endsOn must be a date (YYYY-MM-DD).' })
  endsOn?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'infractionId must be an id.' })
  infractionId?: string | null;

  @IsOptional()
  @IsBoolean()
  staffOnly?: boolean;
}

export class VoidDto {
  @IsString()
  @MaxLength(500)
  reason: string;
}

export class ListQueryDto {
  @IsOptional()
  @IsIn(KINDS)
  kind?: string;

  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;

  /** include voided records */
  @IsOptional()
  @IsIn(['true', 'false'])
  voided?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}
