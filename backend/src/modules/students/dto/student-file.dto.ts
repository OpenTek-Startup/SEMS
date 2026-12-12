import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

export class BackgroundDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  nationality?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  homeAddress?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  previousSchool?: string | null;
}

export class ContactDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  relationship?: string | null;

  @IsString()
  @MaxLength(30)
  phone: string;
}

export class ContactsDto {
  /** in calling order; [] removes them all */
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => ContactDto)
  contacts: ContactDto[];
}

export class HealthDto {
  @IsOptional() @IsString() @MaxLength(3) bloodGroup?: string | null;
  @IsOptional() @IsString() @MaxLength(500) allergies?: string | null;
  @IsOptional() @IsString() @MaxLength(500) conditions?: string | null;
  @IsOptional() @IsString() @MaxLength(500) medications?: string | null;
  @IsOptional() @IsString() @MaxLength(80) doctorName?: string | null;
  @IsOptional() @IsString() @MaxLength(30) doctorPhone?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string | null;
}
