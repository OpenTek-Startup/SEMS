import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CONTRACT_TYPES } from '../hr-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class DepartmentDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @ValidateIf((_o: DepartmentDto, v: unknown) => v !== null)
  @IsUUID('all', { message: 'headStaffId must be an id.' })
  headStaffId?: string | null;
}

export class ContractDto {
  /** null: no department */
  @IsOptional()
  @ValidateIf((_o: ContractDto, v: unknown) => v !== null)
  @IsUUID('all', { message: 'departmentId must be an id.' })
  departmentId?: string | null;

  @IsIn(CONTRACT_TYPES, { message: 'contractType must be permanent, fixed_term, part_time, temporary or volunteer.' })
  contractType: string;

  @Matches(DAY, { message: 'contractStart must be a date such as 2026-09-01.' })
  contractStart: string;

  @IsOptional()
  @ValidateIf((_o: ContractDto, v: unknown) => v !== null)
  @Matches(DAY, { message: 'contractEnd must be a date such as 2027-06-30.' })
  contractEnd?: string | null;
}

export class EndingQueryDto {
  /** days ahead; default 60 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  within?: number;
}

export class CertificationDto {
  @IsString()
  @MaxLength(120)
  title: string;

  @IsString()
  @MaxLength(120)
  issuer: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string | null;

  @Matches(DAY, { message: 'issuedOn must be a date such as 2019-07-15.' })
  issuedOn: string;

  @IsOptional()
  @ValidateIf((_o: CertificationDto, v: unknown) => v !== null)
  @Matches(DAY, { message: 'expiresOn must be a date such as 2029-07-15.' })
  expiresOn?: string | null;
}
