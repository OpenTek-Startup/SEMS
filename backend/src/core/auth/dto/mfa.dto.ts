import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MfaLoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  mfaToken: string;

  /** the 6-digit code of the app, or a recovery code (XXXXX-XXXXX) */
  @IsString()
  @IsNotEmpty({ message: 'Enter the code from your authenticator app.' })
  @MaxLength(20)
  code: string;
}

export class MfaCodeDto {
  @IsString()
  @IsNotEmpty({ message: 'Enter the code from your authenticator app.' })
  @MaxLength(20)
  code: string;
}

export class MfaDisableDto extends MfaCodeDto {
  @IsString()
  @IsNotEmpty({ message: 'Enter your password.' })
  @MaxLength(128)
  password: string;
}

export class MfaPolicyDto {
  @IsBoolean()
  required: boolean;
}

/** The one-time ticket of a Super Admin support session (FR-PL-03). */
export class SupportTicketDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  ticket: string;
}
