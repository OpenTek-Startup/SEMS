import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CLUB_KINDS, CLUB_ROLES } from '../clubs-rules';

export class ClubDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsIn(CLUB_KINDS, { message: 'kind must be club, team, society or other.' })
  kind: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  meets?: string | null;

  @IsOptional()
  @ValidateIf((_o: ClubDto, v: unknown) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  capacity?: number | null;

  /** the staff member in charge */
  @IsOptional()
  @ValidateIf((_o: ClubDto, v: unknown) => v !== null)
  @IsUUID('all', { message: 'patronId must be an id.' })
  patronId?: string | null;
}

export class JoinDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true, message: 'studentIds must be ids.' })
  studentIds: string[];

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'joinedOn must be a date such as 2026-11-27.' })
  joinedOn?: string;
}

export class RoleDto {
  @IsIn(CLUB_ROLES, { message: 'role must be member, captain, vice_captain, president, secretary or treasurer.' })
  role: string;
}

export class LeaveDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class ClubsQueryDto {
  /** include clubs that were closed */
  @IsOptional()
  @IsIn(['true', 'false'])
  all?: string;
}
