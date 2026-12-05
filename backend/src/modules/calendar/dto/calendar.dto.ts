import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AUDIENCES, EVENT_CATEGORIES } from '../calendar-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CalendarQueryDto {
  /** Leave out for today. */
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date (YYYY-MM-DD).' })
  from?: string;

  /** Leave out for 30 days after from. */
  @IsOptional()
  @Matches(DAY, { message: 'to must be a date (YYYY-MM-DD).' })
  to?: string;
}

export class EventDto {
  @IsString()
  @MaxLength(200)
  title: string;

  @IsIn([...EVENT_CATEGORIES], { message: `category must be one of: ${EVENT_CATEGORIES.join(', ')}.` })
  category: string;

  @IsIn([...AUDIENCES], { message: `audience must be one of: ${AUDIENCES.join(', ')}.` })
  audience: string;

  @Matches(DAY, { message: 'startDate must be a date (YYYY-MM-DD).' })
  startDate: string;

  /** Leave out for a one-day event. */
  @IsOptional()
  @Matches(DAY, { message: 'endDate must be a date (YYYY-MM-DD).' })
  endDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  startTime?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  endTime?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}
