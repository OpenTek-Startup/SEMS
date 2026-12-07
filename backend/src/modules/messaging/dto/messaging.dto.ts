import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { MAX_BODY } from '../messaging-rules';

export class StartThreadDto {
  @IsUUID('all', { message: 'recipientUserId must be an id.' })
  recipientUserId: string;

  @IsString()
  @MaxLength(120)
  subject: string;

  @IsString()
  @MaxLength(MAX_BODY + 200)
  body: string;

  @IsOptional()
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string;
}

export class SendMessageDto {
  @IsString()
  @MaxLength(MAX_BODY + 200)
  body: string;
}
