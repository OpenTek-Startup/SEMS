import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class RangeQueryDto {
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date (YYYY-MM-DD).' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date (YYYY-MM-DD).' })
  to?: string;
}

export class SheetQueryDto extends RangeQueryDto {
  @IsOptional()
  @IsIn(['day', 'week', 'month'], { message: 'period must be day, week or month.' })
  period?: 'day' | 'week' | 'month';
}

export class AgingQueryDto {
  @IsOptional()
  @IsUUID('all', { message: 'yearId must be an id.' })
  yearId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;
}
