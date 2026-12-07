import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { AUDIENCES } from '../notifications-rules';

export class BroadcastDto {
  @IsIn(['emergency', 'general'], { message: 'category must be emergency or general.' })
  category: 'emergency' | 'general';

  @IsIn([...AUDIENCES], { message: `audience must be one of: ${AUDIENCES.join(', ')}.` })
  audience: string;

  @IsString()
  @MaxLength(120)
  title: string;

  @IsString()
  @MaxLength(1000)
  body: string;
}

export class AbsenceAlertsDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'day must be a date (YYYY-MM-DD).' })
  day: string;
}
